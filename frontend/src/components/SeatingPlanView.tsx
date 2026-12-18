import { useEffect, useState } from 'react';
import type {
  GuestConfig,
  ManualValidationResult,
  PairConstraint,
  ShaadiSeatingOutput,
  TableConfig,
  Zone,
} from '../types/seating';
import { computeMergedUnits } from '../utils/units';

interface SeatingPlanViewProps {
  output: ShaadiSeatingOutput | null;
  guests: GuestConfig[];
  tables: TableConfig[];
  mustTogether: PairConstraint[];
  manualStatus: ManualValidationResult | null;
  validatingMove: boolean;
  onMoveGuest: (guestId: string, fromTableId: string, toTableId: string) => void;
}

const ZONE_ORDER: { zone: Zone; label: string; subtitle: string }[] = [
  { zone: 'stage_front', label: 'Stage Front', subtitle: 'Closest to Mandap & VIP Seating' },
  { zone: 'main_hall', label: 'Main Hall', subtitle: 'Central Reception Floor' },
  { zone: 'quiet_corner', label: 'Quiet Corner', subtitle: 'Calm Seating for Elders & Families' },
  { zone: 'exit_near', label: 'Exit Near', subtitle: 'Easy Access & Entryway' },
];

export function SeatingPlanView({
  output,
  guests,
  tables,
  mustTogether,
  manualStatus,
  validatingMove,
  onMoveGuest,
}: SeatingPlanViewProps) {
  const [selectedTableId, setSelectedTableId] = useState<string>('');

  useEffect(() => {
    if (output && output.assignments.length > 0) {
      if (!selectedTableId || !output.assignments.some((a) => a.table_id === selectedTableId)) {
        setSelectedTableId(output.assignments[0].table_id);
      }
    }
  }, [output, selectedTableId]);

  if (!output) {
    return (
      <section className="card empty-plan">
        <h2>No Seating Plan Generated Yet</h2>
        <p>
          Configure your wedding guests, tables, and constraints, then click{' '}
          <strong>Generate Seating Plan</strong> to run the CP-SAT optimizer.
        </p>
      </section>
    );
  }

  const guestMap = new Map(guests.map((g) => [g.guest_id, g]));
  const tableConfigMap = new Map(tables.map((t) => [t.table_id, t]));
  const unitMap = computeMergedUnits(guests, mustTogether);

  const selectedAssignment =
    output.assignments.find((a) => a.table_id === selectedTableId) ?? output.assignments[0] ?? null;

  return (
    <div className="seating-view">
      <section className="kpi-grid" aria-label="Solver metrics summary">
        <div className="kpi-card">
          <span className="kpi-label">Solver Status</span>
          <strong className={`status-pill status-${output.status.toLowerCase()}`}>
            {output.status}
          </strong>
          {output.relaxation_applied && (
            <span className="kpi-sub">Relaxed optimal (hard constraints relaxed)</span>
          )}
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Soft Penalty</span>
          <strong>{output.metrics.total_soft_penalty ?? '—'}</strong>
          <span className="kpi-sub">
            Baseline: {output.metrics.baseline_total_soft_penalty ?? 'N/A'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Hard Violations</span>
          <strong>{output.metrics.hard_violations ?? '—'}</strong>
          <span className="kpi-sub">
            Baseline: {output.metrics.baseline_hard_violations ?? 'N/A'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Assigned / Time</span>
          <strong>
            {output.metrics.assigned_guests}/{output.metrics.total_guests}
          </strong>
          <span className="kpi-sub">
            {output.solve_time_ms.toFixed(1)} ms · {output.metrics.tables_used} tables used
          </span>
        </div>
      </section>

      <div aria-live="polite" className="live-banner-slot">
        {validatingMove && <p className="info-banner">Validating manual reassignment…</p>}
        {manualStatus && !manualStatus.valid && (
          <div className="error-box" role="alert">
            <strong>Manual reassignment rejected:</strong> {manualStatus.error}
          </div>
        )}
        {manualStatus && manualStatus.valid && (
          <div className="success-box">
            <strong>Manual edit validated:</strong> 0 non-relaxable violations · Soft penalty:{' '}
            {manualStatus.total_soft_penalty} · Relaxed conflicts: {manualStatus.hard_violations}
          </div>
        )}
      </div>

      {(output.conflicts.length > 0 || output.warnings.length > 0) && (
        <section className="card diagnostics-panel">
          <h2>Conflicts &amp; Warnings</h2>
          {output.conflicts.length > 0 && (
            <div className="diag-group">
              <h3>Conflicts ({output.conflicts.length})</h3>
              <ul className="diag-list">
                {output.conflicts.map((c) => (
                  <li key={c.conflict_id} className={`diag-item diag-${c.severity}`}>
                    <div className="diag-top">
                      <span className="badge badge-danger">{c.category}</span>
                      {c.constraint_ids.length > 0 && <code>{c.constraint_ids.join(', ')}</code>}
                    </div>
                    <p>{c.description}</p>
                    {c.suggested_relaxation && (
                      <p className="diag-suggestion">
                        <strong>Suggestion:</strong> {c.suggested_relaxation}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {output.warnings.length > 0 && (
            <div className="diag-group">
              <h3>Warnings ({output.warnings.length})</h3>
              <ul className="diag-list">
                {output.warnings.map((w, idx) => (
                  <li key={`${w.code}-${idx}`} className="diag-item diag-warning">
                    <div className="diag-top">
                      <span className="badge badge-gold">{w.code}</span>
                      {w.constraint_ids.length > 0 && <code>{w.constraint_ids.join(', ')}</code>}
                    </div>
                    <p>{w.message}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {output.assignments.length > 0 && (
        <div className="floorplan-layout">
          <section className="card venue-canvas" aria-label="Interactive venue floor plan">
            <div className="stage-banner" role="img" aria-label="Mandap and Wedding Stage at top of hall">
              <span className="stage-eyebrow">Mandap &amp; Ceremonial Stage</span>
              <span className="stage-sub">Select any round table below to inspect guests or move parties</span>
            </div>

            <div className="zone-bands">
              {ZONE_ORDER.map(({ zone, label, subtitle }) => {
                const zoneTables = output.assignments.filter((a) => a.zone === zone);
                if (zoneTables.length === 0) return null;
                return (
                  <div key={zone} className="zone-band">
                    <div className="zone-band-header">
                      <h3>{label}</h3>
                      <span>{subtitle}</span>
                    </div>
                    <div className={`round-tables-row ${output.assignments.length > 16 ? 'dense' : ''}`}>
                      {zoneTables.map((tbl) => {
                        const cfg = tableConfigMap.get(tbl.table_id);
                        const isSelected = selectedAssignment?.table_id === tbl.table_id;
                        const isFull = tbl.seats_used >= tbl.capacity;
                        return (
                          <button
                            key={tbl.table_id}
                            type="button"
                            className={`round-table-node ${isSelected ? 'selected' : ''} ${
                              isFull ? 'full' : ''
                            }`}
                            aria-pressed={isSelected}
                            onClick={() => setSelectedTableId(tbl.table_id)}
                          >
                            <span className="rt-id">{tbl.table_id}</span>
                            <strong className="rt-cap">
                              {tbl.seats_used}/{tbl.capacity}
                            </strong>
                            <span className="rt-name" title={tbl.table_name}>
                              {tbl.table_name}
                            </span>
                            {cfg?.wheelchair_accessible && (
                              <span className="rt-acc-badge" title="Step-Free / Wheelchair Accessible">
                                ♿ Step-Free
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {selectedAssignment && (
            <aside className="card table-inspector" aria-label="Selected table inspector">
              <header className="inspector-header">
                <div>
                  <span className="eyebrow">
                    {ZONE_ORDER.find((z) => z.zone === selectedAssignment.zone)?.label ??
                      selectedAssignment.zone}
                  </span>
                  <h2>{selectedAssignment.table_name}</h2>
                  <p className="muted-meta">
                    {selectedAssignment.table_id} · {selectedAssignment.seats_used} /{' '}
                    {selectedAssignment.capacity} seats used
                    {tableConfigMap.get(selectedAssignment.table_id)?.wheelchair_accessible
                      ? ' · ♿ Step-Free'
                      : ''}
                  </p>
                </div>
              </header>

              <div className="cap-bar" aria-hidden="true">
                <div
                  className="cap-bar-fill"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((selectedAssignment.seats_used / selectedAssignment.capacity) * 100),
                    )}%`,
                  }}
                />
              </div>

              <ul className="assigned-guests">
                {selectedAssignment.guest_ids.map((gid) => {
                  const g = guestMap.get(gid);
                  const unit = unitMap.get(gid);
                  const isMultiUnit = unit && unit.guestIds.length > 1;
                  return (
                    <li key={gid} className="assigned-guest-row">
                      <div className="guest-info">
                        <strong>{g?.name ?? gid}</strong>
                        <span className="guest-sub">
                          <code>{gid}</code> · {g?.family_group ?? '—'} · {g?.dietary ?? 'veg'}
                          {g?.vip ? ' · VIP' : ''}
                          {g?.wheelchair_required ? ' · ♿ Step-Free' : ''}
                          {isMultiUnit ? ` · Unit: ${unit.label} (${unit.guestIds.length} guests)` : ''}
                        </span>
                      </div>
                      <div className="reassign-control">
                        <label htmlFor={`move-${gid}`} className="visually-hidden">
                          {isMultiUnit
                            ? `Move merged unit ${unit.label} to table`
                            : `Reassign ${g?.name ?? gid} to table`}
                        </label>
                        <select
                          id={`move-${gid}`}
                          value={selectedAssignment.table_id}
                          disabled={validatingMove}
                          onChange={(e) =>
                            onMoveGuest(gid, selectedAssignment.table_id, e.target.value)
                          }
                        >
                          {output.assignments.map((opt) => (
                            <option key={opt.table_id} value={opt.table_id}>
                              {opt.table_id} ({opt.seats_used}/{opt.capacity})
                              {isMultiUnit && opt.table_id !== selectedAssignment.table_id
                                ? ' — Move Unit'
                                : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </li>
                  );
                })}
                {selectedAssignment.guest_ids.length === 0 && (
                  <li className="empty-table-note">Empty table (0 seats used)</li>
                )}
              </ul>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
