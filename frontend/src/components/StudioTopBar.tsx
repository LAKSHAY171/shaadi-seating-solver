import type { ShaadiSeatingInput, ShaadiSeatingOutput } from '../types/seating';
import type { ThemeMode } from '../utils/theme';
import { ThemeToggle } from './ThemeToggle';
import {
  DEFAULT_SERVER_SOLVE_CAP_SECONDS,
  getEffectiveSolveCapNotice,
  getSolverStatusSummary,
} from '../utils/solverDisplay';

export type StudioDrawer = 'none' | 'guests' | 'tables';

interface StudioTopBarProps {
  input: ShaadiSeatingInput;
  output: ShaadiSeatingOutput | null;
  serverSolveCap?: number;
  isManuallyEdited?: boolean;
  isDemoMode: boolean;
  demoLabel: string | null;
  activeDrawer: StudioDrawer;
  voiceOpen?: boolean;
  onToggleVoice?: () => void;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  solving: boolean;
  busy?: boolean;
  onToggleDrawer: (drawer: StudioDrawer) => void;
  onUpdateEvent: (patch: Partial<ShaadiSeatingInput['event']>) => void;
  onLoadDemo: (guests: number) => void;
  onExitToEntry: () => void;
  onSolve: () => void;
}

export function StudioTopBar({
  input,
  output,
  serverSolveCap = DEFAULT_SERVER_SOLVE_CAP_SECONDS,
  isManuallyEdited = false,
  isDemoMode,
  demoLabel,
  activeDrawer,
  voiceOpen = false,
  onToggleVoice,
  theme = 'light',
  onToggleTheme,
  solving,
  busy = false,
  onToggleDrawer,
  onUpdateEvent,
  onLoadDemo,
  onExitToEntry,
  onSolve,
}: StudioTopBarProps) {
  return (
    <header className="studio-topbar">
      <div className="topbar-row">
        <div className="topbar-identity">
          <button
            type="button"
            className="brand-home-btn"
            onClick={onExitToEntry}
            title="Return to Event Entry Screen"
          >
            Shaadi Seating Studio
          </button>
          {isDemoMode && (
            <span className="demo-mode-pill" title="Viewing a synthetic demo scenario">
              Demo Mode{demoLabel ? `: ${demoLabel}` : ''}
            </span>
          )}
          {isManuallyEdited ? (
            <span
              className="status-pill status-feasible"
              title="Manually edited after solving; not solver-optimal"
            >
              Manually Edited · Not Solver-Optimal
            </span>
          ) : (
            output && (
              <span
                className={`status-pill status-${output.status.toLowerCase()}`}
                title={getSolverStatusSummary(output.status, output.relaxation_applied)}
              >
                {output.status === 'FEASIBLE' ? 'FEASIBLE · Time-Capped' : output.status}
              </span>
            )
          )}
        </div>

        <div className="topbar-nav">
          <button
            type="button"
            className={`nav-pill ${activeDrawer === 'guests' ? 'active' : ''}`}
            aria-expanded={activeDrawer === 'guests'}
            onClick={() => onToggleDrawer(activeDrawer === 'guests' ? 'none' : 'guests')}
          >
            Guests &amp; CSV ({input.guests.length})
          </button>
          <button
            type="button"
            className={`nav-pill ${activeDrawer === 'tables' ? 'active' : ''}`}
            aria-expanded={activeDrawer === 'tables'}
            onClick={() => onToggleDrawer(activeDrawer === 'tables' ? 'none' : 'tables')}
          >
            Tables &amp; Rules ({input.tables.length})
          </button>
          {onToggleVoice && (
            <button
              type="button"
              className={`nav-pill ${voiceOpen ? 'active' : ''}`}
              aria-expanded={voiceOpen}
              onClick={onToggleVoice}
            >
              AI Concierge
            </button>
          )}
          {onToggleTheme && <ThemeToggle theme={theme} onToggle={onToggleTheme} />}

          <label htmlFor="demo-scenario-select" className="visually-hidden">
            Load demo scenario
          </label>
          <select
            id="demo-scenario-select"
            className="demo-select"
            value=""
            disabled={solving || busy}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (n > 0) onLoadDemo(n);
            }}
          >
            <option value="" disabled>
              Demo Scenarios…
            </option>
            <option value="10">10-Guest Reference</option>
            <option value="50">50-Guest Wedding</option>
            <option value="100">100-Guest Wedding</option>
            <option value="400">400-Guest Venue (46 Tables)</option>
          </select>
        </div>
      </div>

      <div className="topbar-controls">
        <div className="field-inline field-event-name">
          <label htmlFor="event-name">Event Name</label>
          <input
            id="event-name"
            name="event_name"
            type="text"
            value={input.event.name}
            required
            onChange={(e) => onUpdateEvent({ name: e.target.value })}
          />
        </div>

        <div className="field-inline field-compact">
          <label htmlFor="max-solve-seconds">Budget (s)</label>
          <input
            id="max-solve-seconds"
            name="max_solve_seconds"
            type="number"
            min={1}
            max={25}
            title={`Solve time budget in seconds (server enforces a ${serverSolveCap}s cap in production)`}
            value={input.event.max_solve_seconds ?? 15}
            onChange={(e) =>
              onUpdateEvent({
                max_solve_seconds: Math.min(25, Math.max(1, Number(e.target.value) || 15)),
              })
            }
          />
          {getEffectiveSolveCapNotice(input.event.max_solve_seconds, serverSolveCap) && (
            <small
              className="cap-hint"
              title={`Production server caps solve runtime at ${serverSolveCap}s to stay within API Gateway/Lambda timeouts.`}
            >
              {getEffectiveSolveCapNotice(input.event.max_solve_seconds, serverSolveCap)}
            </small>
          )}
        </div>

        <div className="field-checkbox">
          <input
            id="allow-relaxation"
            name="allow_relaxation"
            type="checkbox"
            checked={input.event.allow_relaxation ?? true}
            onChange={(e) => onUpdateEvent({ allow_relaxation: e.target.checked })}
          />
          <label htmlFor="allow-relaxation">Smart relaxation</label>
        </div>

        <button
          type="button"
          className="btn-primary solve-cta"
          onClick={onSolve}
          disabled={solving || busy || input.guests.length === 0 || input.tables.length === 0}
        >
          {solving ? 'Optimizing…' : output ? 'Re-Solve Plan' : 'Generate Seating Plan'}
        </button>
      </div>
    </header>
  );
}
