import { useState } from 'react';
import type {
  GuestConfig,
  ManualEditState,
  ManualValidationResult,
  PairConstraint,
  ShaadiSeatingOutput,
  TableAssignment,
  TableConfig,
} from '../types/seating';
import { computeMergedUnits } from '../utils/units';

interface IntelligencePanelProps {
  tables: TableConfig[];
  guests: GuestConfig[];
  mustTogether: PairConstraint[];
  output: ShaadiSeatingOutput | null;
  manualEdit: ManualEditState | null;
  selectedTableId: string;
  manualStatus: ManualValidationResult | null;
  validatingMove: boolean;
  localSavedAt: string | null;
  storageError: string | null;
  onSelectTable: (tableId: string) => void;
  onMoveGuest: (guestId: string, fromTableId: string, toTableId: string) => void;
}

const ZONE_LABELS: Record<string, string> = {
  stage_front: 'Stage Front',
  main_hall: 'Main Hall',
  quiet_corner: 'Quiet Corner',
  exit_near: 'Exit Near',
};

function explainStatus(status: ShaadiSeatingOutput['status'], relaxed: boolean): string {
  if (status === 'OPTIMAL') {
    return relaxed
      ? 'OPTIMAL (Relaxed) — Proven minimum penalty for the relaxed objective; one or more relaxable hard constraints were relaxed.'
      : 'OPTIMAL — Proven global minimum soft penalty with zero hard violations.';
  }
  if (status === 'FEASIBLE') {
    return relaxed
      ? 'FEASIBLE (Relaxed) — Valid relaxed arrangement found within the time budget (optimality not proven).'
      : 'FEASIBLE — Valid arrangement found within the time budget (optimality not proven).';
  }
  if (status === 'INFEASIBLE') {
    return 'INFEASIBLE — No valid arrangement exists under the active non-relaxable constraints.';
  }
  if (status === 'UNKNOWN') {
    return 'UNKNOWN — Time budget reached before finding a solution.';
  }
  return 'INVALID_INPUT — Structural or reference validation failed before solving.';
}

export function IntelligencePanel({
  tables,
  guests,
  mustTogether,
  output,
  manualEdit,
  selectedTableId,
  manualStatus,
  validatingMove,
  localSavedAt,
  storageError,
  onSelectTable,
  onMoveGuest,
}: IntelligencePanelProps) {
  const [panelTab, setPanelTab] = useState<'inspector' | 'intelligence'>('inspector');

  const guestMap = new Map(guests.map((g) => [g.guest_id, g]));
  const tableConfigMap = new Map(tables.map((t) => [t.table_id, t]));
  const unitMap = computeMergedUnits(guests, mustTogether);

  const effectiveAssignments: TableAssignment[] =
    manualEdit?.assignments ??
    output?.assignments ??
    tables.map((t) => ({
      table_id: t.table_id,
      table_name: t.name,
      zone: t.zone,
      capacity: t.capacity,
      seats_used: 0,
      guest_ids: [],
    }));

  const activeConflicts = manualEdit?.validation.conflicts ?? output?.conflicts ?? [];
  const selectedAssignment =
    effectiveAssignments.find((a) => a.table_id === selectedTableId) ?? effectiveAssignments[0] ?? null;
  const selectedCfg = selectedAssignment ? tableConfigMap.get(selectedAssignment.table_id) : undefined;

  const conflictCount = activeConflicts.length;
  const warningCount = output?.warnings.length ?? 0;

  return (
    <aside className="intelligence-panel card" aria-label="Inspector and solver intelligence">
      <div className="panel-subtabs" role="tablist" aria-label="Inspector views">
        <button
          type="button"
          role="tab"
          aria-selected={panelTab === 'inspector'}
          className="subtab-btn"
          onClick={() => setPanelTab('inspector')}
        >
          Table Inspector
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panelTab === 'intelligence'}
          className="subtab-btn"
          onClick={() => setPanelTab('intelligence')}
        >
          Solver Intelligence ({conflictCount + warningCount})
        </button>
      </div>

      <div aria-live="polite">
        {validatingMove && <p className="info-banner">Validating manual reassignment…</p>}
        {manualStatus && !manualStatus.valid && (
          <div className="error-box" role="alert">
            <strong>Reassignment rejected:</strong> {manualStatus.error}
          </div>
        )}
        {manualStatus && manualStatus.valid && (
          <div className="success-box">
            <strong>Validated:</strong> 0 non-relaxable violations · Soft penalty:{' '}
            {manualStatus.total_soft_penalty} · Relaxed: {manualStatus.hard_violations}
          </div>
        )}
      </div>

      {panelTab === 'inspector' && (
        <div className="inspector-body">
          {selectedAssignment ? (
            <>
              <div className="inspector-header">
                <span className="eyebrow">
                  {ZONE_LABELS[selectedAssignment.zone] ?? selectedAssignment.zone}
                </span>
                <h2>
                  {selectedAssignment.table_id} — {selectedAssignment.table_name}
                </h2>
                <p className="muted-meta">
                  {selectedAssignment.seats_used} / {selectedAssignment.capacity} seats occupied
                  {selectedCfg?.wheelchair_accessible ? ' · ♿ Step-Free Table' : ''}
                </p>
              </div>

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

              {!output && (
                <p className="muted-meta">
                  Click <strong>Generate Seating Plan</strong> in the top bar to assign guests to
                  tables.
                </p>
              )}

              {output && (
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
                            {isMultiUnit ? ` · Unit: ${unit.label} (${unit.guestIds.length})` : ''}
                          </span>
                        </div>
                        <div className="reassign-control">
                          <label htmlFor={`move-${gid}`} className="visually-hidden">
                            {isMultiUnit
                              ? `Move unit ${unit.label} to table`
                              : `Move ${g?.name ?? gid} to table`}
                          </label>
                          <select
                            id={`move-${gid}`}
                            value={selectedAssignment.table_id}
                            disabled={validatingMove}
                            onChange={(e) =>
                              onMoveGuest(gid, selectedAssignment.table_id, e.target.value)
                            }
                          >
                            {effectiveAssignments.map((opt) => (
                              <option key={opt.table_id} value={opt.table_id}>
                                {opt.table_id} ({opt.seats_used}/{opt.capacity})
                                {isMultiUnit && opt.table_id !== selectedAssignment.table_id
                                  ? ' · Unit'
                                  : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      </li>
                    );
                  })}
                  {selectedAssignment.guest_ids.length === 0 && (
                    <li className="empty-table-note">Empty table (0 seats occupied)</li>
                  )}
                </ul>
              )}
            </>
          ) : (
            <p className="muted-meta">Select a table on the venue blueprint to inspect it.</p>
          )}
        </div>
      )}

      {panelTab === 'intelligence' && (
        <div className="intelligence-body">
          {!output ? (
            <p className="muted-meta">
              No solver run yet. Run <strong>Generate Seating Plan</strong> to view penalty metrics,
              baseline comparisons, and conflict diagnostics.
            </p>
          ) : (
            <>
              <div className="status-explainer">
                {manualEdit ? (
                  <>
                    <span className="status-pill status-feasible">
                      Manually Edited · Not Solver-Optimal
                    </span>
                    <p>
                      You manually reassigned guests after the solver ran. Non-relaxable hard
                      constraints are satisfied, but this layout is <strong>not solver-optimal</strong>{' '}
                      and has no active CP-SAT objective or bound. Original solver run was{' '}
                      <strong>{output.status}</strong> (objective:{' '}
                      {output.objective ?? '—'}, bound:{' '}
                      {output.best_bound !== null ? output.best_bound.toFixed(0) : '—'}).
                    </p>
                  </>
                ) : (
                  <>
                    <span className={`status-pill status-${output.status.toLowerCase()}`}>
                      {output.status}
                    </span>
                    <p>{explainStatus(output.status, output.relaxation_applied)}</p>
                  </>
                )}
              </div>

              <div className="intel-metrics-grid">
                <div className="intel-metric">
                  <span>Soft Penalty</span>
                  <strong>
                    {manualEdit
                      ? (manualEdit.validation.total_soft_penalty ?? '—')
                      : (output.metrics.total_soft_penalty ?? '—')}
                  </strong>
                  <small>
                    {manualEdit
                      ? `Original solver: ${output.metrics.total_soft_penalty ?? '—'}`
                      : `Baseline: ${output.metrics.baseline_total_soft_penalty ?? 'N/A'}`}
                  </small>
                </div>
                <div className="intel-metric">
                  <span>Relaxable Violations</span>
                  <strong>
                    {manualEdit
                      ? (manualEdit.validation.hard_violations ?? '—')
                      : (output.metrics.hard_violations ?? '—')}
                  </strong>
                  <small>
                    {manualEdit
                      ? `Original solver: ${output.metrics.hard_violations ?? '—'}`
                      : `Baseline: ${output.metrics.baseline_hard_violations ?? 'N/A'}`}
                  </small>
                </div>
                <div className="intel-metric">
                  <span>Assigned</span>
                  <strong>
                    {manualEdit
                      ? `${manualEdit.validation.assigned_guests ?? output.metrics.assigned_guests}/${output.metrics.total_guests}`
                      : `${output.metrics.assigned_guests}/${output.metrics.total_guests}`}
                  </strong>
                  <small>
                    {manualEdit
                      ? `${manualEdit.validation.tables_used ?? output.metrics.tables_used} tables used`
                      : `${output.metrics.tables_used} tables used`}
                  </small>
                </div>
                <div className="intel-metric">
                  <span>{manualEdit ? 'Solver Objective' : 'Solve Time'}</span>
                  <strong>
                    {manualEdit ? 'Superseded' : `${output.solve_time_ms.toFixed(1)} ms`}
                  </strong>
                  <small>
                    {manualEdit
                      ? `Original bound: ${output.best_bound !== null ? output.best_bound.toFixed(0) : '—'}`
                      : `Bound: ${output.best_bound !== null ? output.best_bound.toFixed(0) : '—'}`}
                  </small>
                </div>
              </div>

              {activeConflicts.length > 0 && (
                <div className="diag-group">
                  <h3>Conflicts ({activeConflicts.length})</h3>
                  <ul className="diag-list">
                    {activeConflicts.map((c) => {
                      const targetTable = effectiveAssignments.find((a) =>
                        c.involved_guest_ids.some((gid) => a.guest_ids.includes(gid)),
                      );
                      return (
                        <li key={c.conflict_id} className={`diag-item diag-${c.severity}`}>
                          <div className="diag-top">
                            <span className="badge badge-danger">{c.category}</span>
                            {targetTable && (
                              <button
                                type="button"
                                className="btn-ghost-sm"
                                onClick={() => {
                                  onSelectTable(targetTable.table_id);
                                  setPanelTab('inspector');
                                }}
                              >
                                Focus {targetTable.table_id}
                              </button>
                            )}
                          </div>
                          <p>{c.description}</p>
                          {c.suggested_relaxation && (
                            <p className="diag-suggestion">
                              <strong>Suggestion:</strong> {c.suggested_relaxation}
                            </p>
                          )}
                        </li>
                      );
                    })}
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
                        </div>
                        <p>{w.message}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <footer className="storage-footer">
        {storageError ? (
          <span className="error-text">Local autosave failed: {storageError}</span>
        ) : (
          <>
            Browser-local draft storage only (no cloud sync)
            {localSavedAt ? ` · Saved ${new Date(localSavedAt).toLocaleTimeString()}` : ''}
          </>
        )}
      </footer>
    </aside>
  );
}
