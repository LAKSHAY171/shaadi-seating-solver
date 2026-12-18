import { useEffect, useState } from 'react';
import { fetchSampleEvent, solveSeating, validateManualAssignment } from './api/client';
import { EventHeader } from './components/EventHeader';
import { GuestsPanel } from './components/GuestsPanel';
import { SeatingPlanView } from './components/SeatingPlanView';
import { TablesConstraintsPanel } from './components/TablesConstraintsPanel';
import { computeMergedUnits } from './utils/units';
import type {
  GuestConfig,
  ManualValidationResult,
  ShaadiSeatingInput,
  ShaadiSeatingOutput,
  SoftWeights,
  TableAssignment,
  TableConfig,
  Zone,
} from './types/seating';

type TabKey = 'guests' | 'tables' | 'plan';

const DEFAULT_WEIGHTS: SoftWeights = {
  family_cohesion: 10,
  vip_stage_proximity: 8,
  elder_preference: 6,
  dietary_grouping: 3,
  keep_together_default: 8,
  avoid_together_default: 12,
  soft_zone_preference_default: 5,
  table_balance: 0,
};

function createBlankEvent(): ShaadiSeatingInput {
  return {
    schema_version: '1.0.0',
    event: {
      event_id: `shaadi-${Date.now()}`,
      name: 'New Wedding Reception',
      max_solve_seconds: 15,
      random_seed: 42,
      num_workers: 1,
      allow_relaxation: true,
    },
    tables: [
      {
        table_id: 'T1',
        name: 'Stage VIP 1',
        capacity: 8,
        zone: 'stage_front',
        wheelchair_accessible: true,
      },
      {
        table_id: 'T2',
        name: 'Main Hall 1',
        capacity: 8,
        zone: 'main_hall',
        wheelchair_accessible: false,
      },
    ],
    guests: [],
    constraints: {
      must_together: [],
      must_separate: [],
      keep_together: [],
      avoid_together: [],
      hard_zone_preferences: [],
      soft_zone_preferences: [],
      soft_weights: { ...DEFAULT_WEIGHTS },
    },
  };
}

export function App() {
  const [input, setInput] = useState<ShaadiSeatingInput>(createBlankEvent);
  const [output, setOutput] = useState<ShaadiSeatingOutput | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('guests');
  const [solving, setSolving] = useState(false);
  const [validatingMove, setValidatingMove] = useState(false);
  const [manualStatus, setManualStatus] = useState<ManualValidationResult | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const loadSample = async (count: number) => {
    setApiError(null);
    try {
      const sample = await fetchSampleEvent(count);
      setInput({
        ...sample,
        constraints: {
          must_together: sample.constraints.must_together ?? [],
          must_separate: sample.constraints.must_separate ?? [],
          keep_together: sample.constraints.keep_together ?? [],
          avoid_together: sample.constraints.avoid_together ?? [],
          hard_zone_preferences: sample.constraints.hard_zone_preferences ?? [],
          soft_zone_preferences: sample.constraints.soft_zone_preferences ?? [],
          soft_weights: { ...DEFAULT_WEIGHTS, ...(sample.constraints.soft_weights ?? {}) },
        },
      });
      setOutput(null);
      setManualStatus(null);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to load sample.');
    }
  };

  useEffect(() => {
    void loadSample(10);
  }, []);

  const handleSolve = async () => {
    setSolving(true);
    setApiError(null);
    setManualStatus(null);
    try {
      const res = await solveSeating(input);
      setOutput(res);
      setActiveTab('plan');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Solve request failed.');
    } finally {
      setSolving(false);
    }
  };

  const handleMoveGuestOrUnit = async (guestId: string, fromTableId: string, toTableId: string) => {
    if (!output || fromTableId === toTableId) return;
    const unitMap = computeMergedUnits(input.guests, input.constraints.must_together);
    const unitInfo = unitMap.get(guestId);
    const moveIds = new Set(unitInfo ? unitInfo.guestIds : [guestId]);

    const seatsById = new Map(input.guests.map((g) => [g.guest_id, g.seats_required ?? 1]));
    const movedGuests = [...moveIds];
    const movedSeats = movedGuests.reduce((s, id) => s + (seatsById.get(id) ?? 1), 0);

    const nextAssignments: TableAssignment[] = output.assignments.map((tbl) => {
      if (tbl.table_id === fromTableId) {
        return {
          ...tbl,
          guest_ids: tbl.guest_ids.filter((id) => !moveIds.has(id)),
          seats_used: Math.max(0, tbl.seats_used - movedSeats),
        };
      }
      if (tbl.table_id === toTableId) {
        return {
          ...tbl,
          guest_ids: [...tbl.guest_ids, ...movedGuests.filter((id) => !tbl.guest_ids.includes(id))],
          seats_used: tbl.seats_used + movedSeats,
        };
      }
      return tbl;
    });

    setValidatingMove(true);
    setApiError(null);
    try {
      const validation = await validateManualAssignment(input, nextAssignments);
      setManualStatus(validation);
      if (validation.valid) {
        setOutput({
          ...output,
          assignments: nextAssignments,
          conflicts: validation.conflicts,
          metrics: {
            ...output.metrics,
            assigned_guests: validation.assigned_guests ?? output.metrics.assigned_guests,
            tables_used: validation.tables_used ?? output.metrics.tables_used,
            hard_violations: validation.hard_violations,
            total_soft_penalty: validation.total_soft_penalty,
          },
        });
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Validation request failed.');
    } finally {
      setValidatingMove(false);
    }
  };

  return (
    <div className="app-shell">
      <EventHeader
        input={input}
        solving={solving}
        onUpdateEvent={(patch) => setInput((prev) => ({ ...prev, event: { ...prev.event, ...patch } }))}
        onLoadSample={(n) => void loadSample(n)}
        onCreateNewEvent={() => {
          setInput(createBlankEvent());
          setOutput(null);
          setManualStatus(null);
          setActiveTab('guests');
        }}
        onSolve={() => void handleSolve()}
      />

      {apiError && (
        <div className="error-box global-error" role="alert">
          {apiError}
        </div>
      )}

      <nav className="tabs-bar" role="tablist" aria-label="Workspace sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'guests'}
          className="tab-btn"
          onClick={() => setActiveTab('guests')}
        >
          1. Guests &amp; CSV ({input.guests.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tables'}
          className="tab-btn"
          onClick={() => setActiveTab('tables')}
        >
          2. Tables &amp; Constraints ({input.tables.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'plan'}
          className="tab-btn"
          onClick={() => setActiveTab('plan')}
        >
          3. Seating Plan {output ? `(${output.status})` : ''}
        </button>
      </nav>

      <main className="main-content">
        {activeTab === 'guests' && (
          <GuestsPanel
            guests={input.guests}
            tables={input.tables}
            onAddGuest={(g: GuestConfig) =>
              setInput((prev) => ({ ...prev, guests: [...prev.guests, g] }))
            }
            onRemoveGuest={(gid) => {
              setInput((prev) => ({
                ...prev,
                guests: prev.guests.filter((g) => g.guest_id !== gid),
                constraints: {
                  ...prev.constraints,
                  must_together: prev.constraints.must_together.filter(
                    (c) => c.guest_a !== gid && c.guest_b !== gid,
                  ),
                  must_separate: prev.constraints.must_separate.filter(
                    (c) => c.guest_a !== gid && c.guest_b !== gid,
                  ),
                  keep_together: prev.constraints.keep_together.filter(
                    (c) => c.guest_a !== gid && c.guest_b !== gid,
                  ),
                  avoid_together: prev.constraints.avoid_together.filter(
                    (c) => c.guest_a !== gid && c.guest_b !== gid,
                  ),
                  hard_zone_preferences: prev.constraints.hard_zone_preferences.filter(
                    (c) => c.guest_id !== gid,
                  ),
                  soft_zone_preferences: prev.constraints.soft_zone_preferences.filter(
                    (c) => c.guest_id !== gid,
                  ),
                },
              }));
              setOutput(null);
              setManualStatus(null);
            }}
            onImportGuests={(imported, replace) =>
              setInput((prev) => {
                if (replace) return { ...prev, guests: imported };
                const existing = new Set(prev.guests.map((g) => g.guest_id));
                const merged = [...prev.guests, ...imported.filter((g) => !existing.has(g.guest_id))];
                return { ...prev, guests: merged };
              })
            }
          />
        )}

        {activeTab === 'tables' && (
          <TablesConstraintsPanel
            tables={input.tables}
            guests={input.guests}
            constraints={input.constraints}
            onAddTable={(t: TableConfig) =>
              setInput((prev) => ({ ...prev, tables: [...prev.tables, t] }))
            }
            onRemoveTable={(tid) => {
              setInput((prev) => ({
                ...prev,
                tables: prev.tables.filter((t) => t.table_id !== tid),
                guests: prev.guests.map((g) =>
                  g.pinned_table_id === tid ? { ...g, pinned_table_id: null } : g,
                ),
              }));
              setOutput(null);
              setManualStatus(null);
            }}
            onToggleTableAccessible={(tid) =>
              setInput((prev) => ({
                ...prev,
                tables: prev.tables.map((t) =>
                  t.table_id === tid ? { ...t, wheelchair_accessible: !t.wheelchair_accessible } : t,
                ),
              }))
            }
            onAddPairConstraint={(type, guestA, guestB, weight) =>
              setInput((prev) => ({
                ...prev,
                constraints: {
                  ...prev.constraints,
                  [type]: [
                    ...prev.constraints[type],
                    {
                      constraint_id: `${type}_${Date.now()}`,
                      guest_a: guestA,
                      guest_b: guestB,
                      ...(weight !== undefined ? { weight } : {}),
                    },
                  ],
                },
              }))
            }
            onRemovePairConstraint={(type, cid) =>
              setInput((prev) => ({
                ...prev,
                constraints: {
                  ...prev.constraints,
                  [type]: prev.constraints[type].filter((c) => c.constraint_id !== cid),
                },
              }))
            }
            onAddZoneConstraint={(kind, guestId, zones: Zone[], relaxable) =>
              setInput((prev) => ({
                ...prev,
                constraints: {
                  ...prev.constraints,
                  [kind]: [
                    ...prev.constraints[kind],
                    {
                      constraint_id: `${kind}_${Date.now()}`,
                      guest_id: guestId,
                      preferred_zones: zones,
                      ...(kind === 'hard_zone_preferences' ? { relaxable } : {}),
                    },
                  ],
                },
              }))
            }
            onRemoveZoneConstraint={(kind, cid) =>
              setInput((prev) => ({
                ...prev,
                constraints: {
                  ...prev.constraints,
                  [kind]: prev.constraints[kind].filter((c) => c.constraint_id !== cid),
                },
              }))
            }
            onUpdateWeights={(patch) =>
              setInput((prev) => ({
                ...prev,
                constraints: {
                  ...prev.constraints,
                  soft_weights: { ...prev.constraints.soft_weights, ...patch },
                },
              }))
            }
          />
        )}

        {activeTab === 'plan' && (
          <SeatingPlanView
            output={output}
            guests={input.guests}
            tables={input.tables}
            mustTogether={input.constraints.must_together}
            manualStatus={manualStatus}
            validatingMove={validatingMove}
            onMoveGuest={(gid, fromT, toT) => void handleMoveGuestOrUnit(gid, fromT, toT)}
          />
        )}
      </main>
    </div>
  );
}

export default App;
