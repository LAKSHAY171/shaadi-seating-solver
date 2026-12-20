import { useState } from 'react';
import { shouldConfirmEntryDraftReplacement } from '../utils/storage';
import type { ThemeMode } from '../utils/theme';
import { ThemeToggle } from './ThemeToggle';

interface EntryScreenProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  savedDraft: { name: string; isDemoMode: boolean } | null;
  draftNotice: string | null;
  storageError: string | null;
  onResumeDraft: () => void;
  onDiscardDraft: () => void;
  onCreateEvent: () => void;
  onImportCsv: () => void;
  onExploreDemo: (guests: number) => void;
  loading: boolean;
}

type PendingEntryAction =
  | { kind: 'create' }
  | { kind: 'csv' }
  | { kind: 'demo'; guests: number };

export function EntryScreen({
  theme,
  onToggleTheme,
  savedDraft,
  draftNotice,
  storageError,
  onResumeDraft,
  onDiscardDraft,
  onCreateEvent,
  onImportCsv,
  onExploreDemo,
  loading,
}: EntryScreenProps) {
  const [pendingAction, setPendingAction] = useState<PendingEntryAction | null>(null);

  const handleStartAction = (action: PendingEntryAction) => {
    if (shouldConfirmEntryDraftReplacement(savedDraft, action.kind)) {
      setPendingAction(action);
      return;
    }
    if (action.kind === 'csv') onImportCsv();
    else if (action.kind === 'create') onCreateEvent();
    else onExploreDemo(action.guests);
  };

  const confirmReplaceDraft = () => {
    const action = pendingAction;
    setPendingAction(null);
    if (!action) return;
    if (action.kind === 'csv') onImportCsv();
    else if (action.kind === 'create') onCreateEvent();
    else onExploreDemo(action.guests);
  };

  return (
    <main className="entry-shell">
      <div className="entry-topbar">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>
      <div className="entry-hero">
        <p className="eyebrow">WeMakeDevs AWS Winter Hacks 2026</p>
        <h1>Shaadi Seating Studio</h1>
        <p className="entry-subtitle">
          Precision Indian wedding seating optimisation powered by OR-Tools CP-SAT. Design your
          venue, balance family politics and accessibility, and inspect every table live.
        </p>
      </div>

      {storageError && (
        <div className="error-box" role="alert">
          Draft storage error: {storageError}
        </div>
      )}

      {draftNotice && !storageError && (
        <div className="info-box" role="status">
          {draftNotice}
        </div>
      )}

      {savedDraft && (
        <section className="resume-draft-banner" aria-label="Saved local draft">
          <div>
            <span className="entry-badge">
              {savedDraft.isDemoMode ? 'Browser-Local Demo Draft' : 'Browser-Local Draft Available'}
            </span>
            <p>
              Continue editing <strong>{savedDraft.name}</strong> from your local browser storage.
            </p>
          </div>
          <div className="resume-actions">
            <button type="button" className="btn-primary" onClick={onResumeDraft}>
              Resume Draft
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setPendingAction(null);
                onDiscardDraft();
              }}
            >
              Discard Draft
            </button>
          </div>
        </section>
      )}

      {savedDraft && pendingAction && (
        <section
          className="resume-draft-banner"
          role="alertdialog"
          aria-label="Replace saved draft confirmation"
        >
          <div>
            <span className="entry-badge badge-demo">Confirm Draft Replacement</span>
            <p>
              You have a saved browser-local draft for <strong>{savedDraft.name}</strong>.{' '}
              {pendingAction.kind === 'csv'
                ? 'Importing a new Guest CSV'
                : pendingAction.kind === 'demo'
                  ? `Launching the ${pendingAction.guests}-Guest Demo`
                  : 'Creating a new Wedding Event'}{' '}
              will replace that saved draft.
            </p>
          </div>
          <div className="resume-actions">
            <button type="button" className="btn-primary" onClick={confirmReplaceDraft}>
              Replace Draft &amp; Continue
            </button>
            <button type="button" className="btn-ghost" onClick={() => setPendingAction(null)}>
              Keep Saved Draft
            </button>
          </div>
        </section>
      )}

      <div className="entry-cards">
        <article className="entry-card">
          <span className="entry-badge">Start Fresh</span>
          <h2>Create a Wedding Event</h2>
          <p>
            Set up your own wedding hall, configure tables and zones, and add guests and family
            constraints from scratch.
          </p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => handleStartAction({ kind: 'create' })}
            disabled={loading}
          >
            Create Wedding Event
          </button>
        </article>

        <article className="entry-card">
          <span className="entry-badge">Bulk Upload</span>
          <h2>Import Guest CSV</h2>
          <p>
            Bring an existing spreadsheet of guests, families, dietary needs, and party groups with
            strict row-level validation.
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => handleStartAction({ kind: 'csv' })}
            disabled={loading}
          >
            Import Guest CSV
          </button>
        </article>

        <article className="entry-card entry-card-demo">
          <span className="entry-badge badge-demo">Demo Mode</span>
          <h2>Explore Interactive Demo</h2>
          <p>
            Load a pre-built wedding scenario to test CP-SAT optimization, relaxation, and manual
            floor-plan edits immediately.
          </p>
          <div className="entry-demo-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={() => handleStartAction({ kind: 'demo', guests: 10 })}
              disabled={loading}
            >
              {loading ? 'Loading…' : 'Launch 10-Guest Demo'}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => handleStartAction({ kind: 'demo', guests: 50 })}
              disabled={loading}
            >
              50 Guests
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => handleStartAction({ kind: 'demo', guests: 400 })}
              disabled={loading}
            >
              400 Guests
            </button>
          </div>
        </article>
      </div>
    </main>
  );
}
