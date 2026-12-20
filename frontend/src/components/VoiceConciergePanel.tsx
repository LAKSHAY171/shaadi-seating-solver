import Vapi from '@vapi-ai/web';
import { useEffect, useRef, useState } from 'react';
import type { ShaadiSeatingInput, ShaadiSeatingOutput } from '../types/seating';
import type { PackageSelection } from '../utils/vapiPackages';
import { executeVapiToolCall, type VapiToolContext } from '../utils/vapiTools';

interface VoiceConciergePanelProps {
  input: ShaadiSeatingInput;
  output: ShaadiSeatingOutput | null;
  packageSelection: PackageSelection | null;
  organiserConfirmed: boolean;
  solving: boolean;
  onSetPackageSelection: (pkg: PackageSelection | null) => void;
  onSetOrganiserConfirmed: (confirmed: boolean) => void;
  onUpdateInput: (updater: (prev: ShaadiSeatingInput) => ShaadiSeatingInput) => void;
  onRunSolve: () => Promise<ShaadiSeatingOutput | null>;
  onOpenCsvUpload: () => void;
  onClose: () => void;
}

interface TranscriptEntry {
  id: string;
  role: 'assistant' | 'user' | 'tool';
  text: string;
}

type CallStatus = 'idle' | 'connecting' | 'live' | 'speaking' | 'error';

const envObj = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const VAPI_PUBLIC_KEY = envObj.VITE_VAPI_PUBLIC_KEY?.trim() ?? '';
const VAPI_ASSISTANT_ID = envObj.VITE_VAPI_ASSISTANT_ID?.trim() ?? '';

export function VoiceConciergePanel({
  input,
  output,
  packageSelection,
  organiserConfirmed,
  solving,
  onSetPackageSelection,
  onSetOrganiserConfirmed,
  onUpdateInput,
  onRunSolve,
  onOpenCsvUpload,
  onClose,
}: VoiceConciergePanelProps) {
  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);

  const vapiRef = useRef<Vapi | null>(null);
  const toolCtxRef = useRef<VapiToolContext>({
    getInput: () => input,
    getPackageSelection: () => packageSelection,
    isOrganiserConfirmed: () => organiserConfirmed,
    setPackageSelection: onSetPackageSelection,
    updateInput: onUpdateInput,
    runSolve: onRunSolve,
  });

  toolCtxRef.current = {
    getInput: () => input,
    getPackageSelection: () => packageSelection,
    isOrganiserConfirmed: () => organiserConfirmed,
    setPackageSelection: onSetPackageSelection,
    updateInput: onUpdateInput,
    runSolve: onRunSolve,
  };

  useEffect(() => {
    return () => {
      if (vapiRef.current) {
        try {
          vapiRef.current.stop();
        } catch {
          // Ignore cleanup errors on interrupted call
        }
        vapiRef.current = null;
      }
    };
  }, []);

  const appendLog = (role: TranscriptEntry['role'], text: string) => {
    setTranscripts((prev) => [
      ...prev.slice(-7),
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, role, text },
    ]);
  };

  const startCall = async () => {
    if (!VAPI_PUBLIC_KEY || !VAPI_ASSISTANT_ID) {
      setVoiceError(
        'Vapi browser credentials are not configured. Set VITE_VAPI_PUBLIC_KEY and VITE_VAPI_ASSISTANT_ID in frontend/.env.',
      );
      setCallStatus('error');
      return;
    }

    setVoiceError(null);
    setCallStatus('connecting');

    try {
      const vapi = new Vapi(VAPI_PUBLIC_KEY);
      vapiRef.current = vapi;

      vapi.on('call-start', () => {
        setCallStatus('live');
        appendLog('tool', 'Connected to Shaadi AI Concierge.');
      });

      vapi.on('call-end', () => {
        setCallStatus('idle');
        vapiRef.current = null;
      });

      vapi.on('speech-start', () => {
        setCallStatus('speaking');
      });

      vapi.on('speech-end', () => {
        setCallStatus('live');
      });

      vapi.on('error', (err: unknown) => {
        const msg =
          err && typeof err === 'object' && 'message' in err
            ? String((err as { message: unknown }).message)
            : 'Voice session interrupted.';
        setVoiceError(msg);
        setCallStatus('error');
      });

      vapi.on('message', (msg: any) => {
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'transcript' && msg.transcriptType === 'final' && msg.transcript) {
          const role = msg.role === 'user' ? 'user' : 'assistant';
          appendLog(role, String(msg.transcript));
          return;
        }

        if (msg.type === 'tool-calls' && Array.isArray(msg.toolCallList)) {
          void (async () => {
            const list = msg.toolCallList as Array<{
              id: string;
              function?: { name?: string; arguments?: unknown };
            }>;
            for (let idx = 0; idx < list.length; idx += 1) {
              const tc = list[idx];
              const toolName = tc.function?.name ?? '';
              console.debug('[Vapi] incoming tool-call', {
                id: tc.id,
                name: toolName,
                arguments: tc.function?.arguments,
              });
              appendLog('tool', `Running tool: ${toolName}`);

              let result: Record<string, unknown>;
              try {
                result = await executeVapiToolCall(
                  toolName,
                  tc.function?.arguments,
                  toolCtxRef.current,
                );
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : 'Tool execution failed.';
                console.error('[Vapi] tool execution error', { id: tc.id, name: toolName, error: err });
                setVoiceError(errMsg);
                result = { ok: false, error: errMsg };
              }

              console.debug('[Vapi] tool result', { id: tc.id, name: toolName, result });

              const outbound = {
                type: 'add-message' as const,
                message: {
                  role: 'system' as const,
                  content: `Client tool '${toolName}' (id: ${tc.id}) completed with result: ${JSON.stringify(result)}`,
                },
                triggerResponseEnabled: idx === list.length - 1,
              };
              console.debug('[Vapi] outgoing add-message', outbound);

              try {
                vapi.send(outbound);
              } catch (sendErr) {
                const sendMsg =
                  sendErr instanceof Error ? sendErr.message : 'Failed to send tool result to Vapi.';
                console.error('[Vapi] vapi.send error', sendErr);
                setVoiceError(sendMsg);
              }
            }
          })();
        }
      });

      await vapi.start(VAPI_ASSISTANT_ID);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to start Vapi voice session.');
      setCallStatus('error');
      vapiRef.current = null;
    }
  };

  const stopCall = () => {
    try {
      vapiRef.current?.stop();
    } finally {
      vapiRef.current = null;
      setCallStatus('idle');
    }
  };

  const totalSeatsRequired = input.guests.reduce((sum, g) => sum + (g.seats_required ?? 1), 0);
  const totalTableCapacity = input.tables.reduce((sum, t) => sum + t.capacity, 0);
  const isCallActive = callStatus === 'connecting' || callStatus === 'live' || callStatus === 'speaking';

  return (
    <section className="voice-concierge card" aria-label="Shaadi AI Concierge voice assistant">
      <div className="voice-header">
        <div>
          <span className="eyebrow">Shaadi AI Concierge</span>
          <h3>Voice Organiser &amp; Package Assistant</h3>
        </div>
        <div className="voice-actions">
          <span className={`status-pill status-${callStatus === 'error' ? 'infeasible' : callStatus === 'idle' ? 'feasible' : 'optimal'}`}>
            {callStatus === 'idle'
              ? 'Ready'
              : callStatus === 'connecting'
                ? 'Connecting…'
                : callStatus === 'speaking'
                  ? 'Concierge Speaking'
                  : callStatus === 'live'
                    ? 'Listening'
                    : 'Disconnected'}
          </span>
          {isCallActive ? (
            <button type="button" className="btn-secondary" onClick={stopCall}>
              End Voice Call
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={() => void startCall()}>
              Start Voice Call
            </button>
          )}
          <button type="button" className="btn-ghost-sm" onClick={onClose} aria-label="Close AI Concierge">
            Hide
          </button>
        </div>
      </div>

      {voiceError && (
        <div className="inline-alert inline-alert-error" role="alert">
          {voiceError}
        </div>
      )}

      <div className="voice-summary-grid">
        <div className="voice-stat">
          <span>Commercial Package</span>
          <strong>
            {packageSelection
              ? `${packageSelection.package_name}`
              : 'Not selected yet'}
          </strong>
          <small>
            {packageSelection
              ? `Actual guests: ${packageSelection.actual_guest_count} / Package capacity: ${packageSelection.package_capacity}`
              : '1–100 (A) · 101–200 (B) · 201–400 (C)'}
          </small>
        </div>

        <div className="voice-stat">
          <span>Guest CSV Status</span>
          <strong>
            {input.guests.length > 0 ? `${input.guests.length} real guests uploaded` : 'CSV not uploaded'}
          </strong>
          <small>
            {input.guests.length > 0
              ? `${totalSeatsRequired} seats needed · ${input.guests.filter((g) => g.wheelchair_required).length} wheelchair`
              : 'Upload your CSV before solving'}
          </small>
        </div>

        <div className="voice-stat">
          <span>Venue Tables</span>
          <strong>
            {input.tables.length} tables ({totalTableCapacity} seats)
          </strong>
          <small>
            {input.tables.filter((t) => t.wheelchair_accessible).length} accessible ·{' '}
            {output ? `Last run: ${output.status}` : 'Not solved yet'}
          </small>
        </div>
      </div>

      <div className="voice-gates">
        <button type="button" className="btn-secondary" onClick={onOpenCsvUpload}>
          {input.guests.length > 0 ? 'Manage / Re-upload CSV' : 'Upload Guest CSV'}
        </button>

        <label className="voice-confirm-label">
          <input
            type="checkbox"
            checked={organiserConfirmed}
            disabled={input.guests.length === 0 || input.tables.length === 0}
            onChange={(e) => onSetOrganiserConfirmed(e.target.checked)}
          />
          <span>
            I confirm the package, tables, uploaded CSV guests, and constraints are ready to solve
          </span>
        </label>

        <button
          type="button"
          className="btn-primary"
          disabled={solving || !organiserConfirmed || input.guests.length === 0 || input.tables.length === 0}
          onClick={() => void onRunSolve()}
        >
          {solving ? 'Optimizing…' : 'Confirm & Solve'}
        </button>
      </div>

      {transcripts.length > 0 && (
        <div className="voice-transcript" aria-live="polite">
          {transcripts.map((t) => (
            <div key={t.id} className={`voice-line voice-line-${t.role}`}>
              <strong>{t.role === 'user' ? 'You' : t.role === 'assistant' ? 'Concierge' : 'System'}:</strong>{' '}
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
