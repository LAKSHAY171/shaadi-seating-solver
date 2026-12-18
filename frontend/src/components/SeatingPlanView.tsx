import type {
  GuestConfig,
  ManualValidationResult,
  ShaadiSeatingOutput,
} from '../types/seating';

interface SeatingPlanViewProps {
  output: ShaadiSeatingOutput | null;
  guests: GuestConfig[];
  manualStatus: ManualValidationResult | null;
  validatingMove: boolean;
  onMoveGuest: (guestId: string, fromTableId: string, toTableId: string) => void;
}

const ZONE_LABELS: Record<string, string> = {
  stage_front: 'Stage Front',
  main_hall: 'Main Hall',
  quiet_corner: 'Quiet Corner',
  exit_near: 'Exit Near',
};

export function SeatingPlanView({
  output,
  guests,
  manualStatus,
  validatingMove,
  onMoveGuest,
}: SeatingPlanViewProps) {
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
  const activeConflicts = manualStatus?.valid ? manualStatus.conflicts : output.conflicts;
  const displayHardViolations =
    manualStatus?.valid && manualStatus.hard_violations !== null
      ? manualStatus.hard_violations
      : output.metrics.hard_violations;
  const displaySoftPenalty =
    manualStatus?.valid && manualStatus.total_soft_penalty !== null
      ? manualStatus.total_soft_penalty
      : output.metrics.total_soft_penalty;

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
          <strong>{displaySoftPenalty ?? '—'}</strong>
          <span className="kpi-sub">
            Baseline: {output.metrics.baseline_total_soft_penalty ?? 'N/A'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Hard Violations</span>
          <strong>{displayHardViolations ?? '—'}</strong>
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

      {(activeConflicts.length > 0 || output.warnings.length > 0) && (
        <section className="card diagnostics-panel">
          <h2>Conflicts &amp; Warnings</h2>
          {activeConflicts.length > 0 && (
            <div className="diag-group">
              <h3>Conflicts ({activeConflicts.length})</h3>
              <ul className="diag-list">
                {activeConflicts.map((c) => (
                  <li key={c.conflict_id} className={`diag-item diag-${c.severity}`}>
                    <div className="diag-top">
                      <span className="badge badge-danger">{c.category}</span>
                      {c.constraint_ids.length > 0 && (
                        <code>{c.constraint_ids.join(', ')}</code>
                      )}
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
                      {w.constraint_ids.length > 0 && (
                        <code>{w.constraint_ids.join(', ')}</code>
                      )}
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
        <section className="tables-grid" aria-label="Tables seating arrangement">
          {output.assignments.map((tbl) => {
            const pct = Math.min(100, Math.round((tbl.seats_used / tbl.capacity) * 100));
            return (
              <article key={tbl.table_id} className="table-card">
                <header className="table-card-header">
                  <div>
                    <h3>{tbl.table_name}</h3>
                    <span className="table-id-sub">
                      {tbl.table_id} · {ZONE_LABELS[tbl.zone] ?? tbl.zone}
                    </span>
                  </div>
                  <div className="table-cap-meta">
                    <span className="cap-pill">
                      {tbl.seats_used}/{tbl.capacity} seats
                    </span>
                  </div>
                </header>

                <div className="cap-bar" aria-hidden="true">
                  <div className="cap-bar-fill" style={{ width: `${pct}%` }} />
                </div>

                <ul className="assigned-guests">
                  {tbl.guest_ids.map((gid) => {
                    const g = guestMap.get(gid);
                    return (
                      <li key={gid} className="assigned-guest-row">
                        <div className="guest-info">
                          <strong>{g?.name ?? gid}</strong>
                          <span className="guest-sub">
                            <code>{gid}</code> · {g?.family_group ?? '—'} · {g?.dietary ?? 'veg'}
                            {g?.vip ? ' · VIP' : ''}
                            {g?.wheelchair_required ? ' · Step-Free' : ''}
                            {g?.party_id ? ` · ${g.party_id}` : ''}
                          </span>
                        </div>
                        <div className="reassign-control">
                          <label htmlFor={`move-${gid}`} className="visually-hidden">
                            Reassign {g?.name ?? gid} to table
                          </label>
                          <select
                            id={`move-${gid}`}
                            value={tbl.table_id}
                            disabled={validatingMove}
                            onChange={(e) => onMoveGuest(gid, tbl.table_id, e.target.value)}
                          >
                            {output.assignments.map((opt) => (
                              <option key={opt.table_id} value={opt.table_id}>
                                {opt.table_id} ({opt.seats_used}/{opt.capacity})
                              </option>
                            ))}
                          </select>
                        </div>
                      </li>
                    );
                  })}
                  {tbl.guest_ids.length === 0 && (
                    <li className="empty-table-note">Empty table (0 seats used)</li>
                  )}
                </ul>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
