import type { ShaadiSeatingInput } from '../types/seating';

interface EventHeaderProps {
  input: ShaadiSeatingInput;
  solving: boolean;
  onUpdateEvent: (patch: Partial<ShaadiSeatingInput['event']>) => void;
  onLoadSample: (guests: number) => void;
  onCreateNewEvent: () => void;
  onSolve: () => void;
}

export function EventHeader({
  input,
  solving,
  onUpdateEvent,
  onLoadSample,
  onCreateNewEvent,
  onSolve,
}: EventHeaderProps) {
  return (
    <header className="app-header">
      <div className="brand-row">
        <div className="brand-title">
          <span className="eyebrow">AWS Winter Hacks 2026</span>
          <h1>Shaadi Seating Solver</h1>
        </div>
        <div className="preset-actions">
          <button type="button" className="btn-secondary btn-sm" onClick={onCreateNewEvent}>
            + New Event
          </button>
          <span className="preset-label">Presets:</span>
          {[10, 50, 100, 400].map((n) => (
            <button
              key={n}
              type="button"
              className="btn-ghost"
              onClick={() => onLoadSample(n)}
              disabled={solving}
            >
              {n} Guests
            </button>
          ))}
        </div>
      </div>

      <div className="event-bar">
        <div className="field-inline field-event-name">
          <label htmlFor="event-name">Wedding Event Name</label>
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
            value={input.event.max_solve_seconds ?? 15}
            onChange={(e) =>
              onUpdateEvent({
                max_solve_seconds: Math.min(25, Math.max(1, Number(e.target.value) || 15)),
              })
            }
          />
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
          disabled={solving || input.guests.length === 0 || input.tables.length === 0}
        >
          {solving ? 'Optimizing…' : 'Generate Seating Plan'}
        </button>
      </div>
    </header>
  );
}
