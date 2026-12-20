import { useEffect, useRef, useState } from 'react';
import { fetchHealth, fetchSampleEvent, solveSeating, validateManualAssignment } from './api/client';
import { DEFAULT_SERVER_SOLVE_CAP_SECONDS } from './utils/solverDisplay';
import { EntryScreen } from './components/EntryScreen';
import { GuestsPanel } from './components/GuestsPanel';
import { IntelligencePanel } from './components/IntelligencePanel';
import { StudioTopBar, type StudioDrawer } from './components/StudioTopBar';
import { TablesConstraintsPanel } from './components/TablesConstraintsPanel';
import { VenueBlueprint } from './components/VenueBlueprint';
import { VoiceConciergePanel } from './components/VoiceConciergePanel';
import { loadPackageSelection, savePackageSelection, type PackageSelection } from './utils/vapiPackages';
import { applyTheme, loadTheme, saveTheme, THEME_STORAGE_KEY, type ThemeMode } from './utils/theme';
import type {
  GuestConfig,
  ManualEditState,
  ManualValidationResult,
  ShaadiSeatingInput,
  ShaadiSeatingOutput,
  SoftWeights,
  TableConfig,
  Zone,
} from './types/seating';
import { removeTableFromInput } from './utils/eventMutations';
import { DEFAULT_LENS, type LensFilterState } from './utils/lensFilter';
import { buildMovedAssignments, createAsyncOperationCoordinator } from './utils/seatingEdits';
import {
  clearStudioDraft,
  loadStudioDraft,
  saveStudioDraft,
  shouldConfirmStudioDemoSwitch,
} from './utils/storage';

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
      name: 'My Wedding Reception',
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
        name: 'Main Hall Left',
        capacity: 8,
        zone: 'main_hall',
        wheelchair_accessible: false,
      },
      {
        table_id: 'T3',
        name: 'Main Hall Right',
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

function normalizeSample(sample: ShaadiSeatingInput): ShaadiSeatingInput {
  return {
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
  };
}

export function App() {
  const initialDraft = loadStudioDraft();
  const [inStudio, setInStudio] = useState<boolean>(initialDraft !== null);
  const [savedDraftInfo, setSavedDraftInfo] = useState<{ name: string; isDemoMode: boolean } | null>(
    initialDraft
      ? { name: initialDraft.input.event.name, isDemoMode: initialDraft.isDemoMode }
      : null,
  );
  const [pendingDemoSwitch, setPendingDemoSwitch] = useState<number | null>(null);
  const [input, setInput] = useState<ShaadiSeatingInput>(
    initialDraft?.input ?? createBlankEvent(),
  );
  const [output, setOutput] = useState<ShaadiSeatingOutput | null>(initialDraft?.output ?? null);
  const [serverSolveCap, setServerSolveCap] = useState<number>(DEFAULT_SERVER_SOLVE_CAP_SECONDS);
  const [packageSelection, setPackageSelection] = useState<PackageSelection | null>(() =>
    loadPackageSelection(),
  );
  const [organiserConfirmed, setOrganiserConfirmed] = useState<boolean>(false);
  const [voiceOpen, setVoiceOpen] = useState<boolean>(true);
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [manualEdit, setManualEdit] = useState<ManualEditState | null>(
    initialDraft?.manualEdit ?? null,
  );
  const [isDemoMode, setIsDemoMode] = useState<boolean>(initialDraft?.isDemoMode ?? false);
  const [demoLabel, setDemoLabel] = useState<string | null>(initialDraft?.demoLabel ?? null);
  const [localSavedAt, setLocalSavedAt] = useState<string | null>(initialDraft?.savedAt ?? null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);

  const [activeDrawer, setActiveDrawer] = useState<StudioDrawer>('none');
  const [openCsvOnDrawer, setOpenCsvOnDrawer] = useState(false);
  const [selectedTableId, setSelectedTableId] = useState<string>(
    initialDraft?.input.tables[0]?.table_id ?? 'T1',
  );
  const [lens, setLens] = useState<LensFilterState>(DEFAULT_LENS);

  const [loadingDemo, setLoadingDemo] = useState(false);
  const [solving, setSolving] = useState(false);
  const [validatingMove, setValidatingMove] = useState(false);
  const [manualStatus, setManualStatus] = useState<ManualValidationResult | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  // Coordinates mutually exclusive solve/validation runs and discards stale responses
  const opCoordinatorRef = useRef(createAsyncOperationCoordinator());
  const drawerRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);

  const updateInput = (
    updater: ShaadiSeatingInput | ((prev: ShaadiSeatingInput) => ShaadiSeatingInput),
  ) => {
    opCoordinatorRef.current.invalidate();
    setOrganiserConfirmed(false);
    setInput(updater);
  };

  // Debounced localStorage autosave (400ms)
  useEffect(() => {
    if (!inStudio) return;
    const timer = window.setTimeout(() => {
      const res = saveStudioDraft(input, output, isDemoMode, demoLabel, undefined, manualEdit);
      if (res.ok) {
        setLocalSavedAt(res.savedAt);
        setStorageError(null);
        setSavedDraftInfo({ name: input.event.name, isDemoMode });
      } else {
        setStorageError(res.error);
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [inStudio, input, output, manualEdit, isDemoMode, demoLabel]);

  useEffect(() => {
    applyTheme(theme);
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        setTheme(loadTheme());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  useEffect(() => {
    savePackageSelection(packageSelection);
  }, [packageSelection]);

  // Discover effective server solve-time cap from /api/health
  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((h) => {
        if (active && typeof h.max_solve_seconds_cap === 'number' && h.max_solve_seconds_cap > 0) {
          setServerSolveCap(h.max_solve_seconds_cap);
        }
      })
      .catch(() => {
        // Keep default 15s cap if backend is temporarily unreachable on initial mount.
      });
    return () => {
      active = false;
    };
  }, []);

  // Sync native <dialog> slide-over drawer with activeDrawer state
  useEffect(() => {
    const dlg = drawerRef.current;
    if (!dlg) return;
    if (activeDrawer !== 'none') {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [activeDrawer]);

  const handleLoadDemo = async (count: number) => {
    setPendingDemoSwitch(null);
    setLoadingDemo(true);
    setApiError(null);
    setDraftNotice(null);
    try {
      const sample = normalizeSample(await fetchSampleEvent(count));
      updateInput(sample);
      setOutput(null);
      setManualEdit(null);
      setManualStatus(null);
      setIsDemoMode(true);
      setDemoLabel(`${count} Guests`);
      setSelectedTableId(sample.tables[0]?.table_id ?? '');
      setLens(DEFAULT_LENS);
      setActiveDrawer('none');
      setInStudio(true);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to load demo scenario.');
    } finally {
      setLoadingDemo(false);
    }
  };

  const handleCreateEvent = (openGuestsDrawer = true, openCsv = false) => {
    const blank = createBlankEvent();
    updateInput(blank);
    setOutput(null);
    setManualEdit(null);
    setManualStatus(null);
    setDraftNotice(null);
    setIsDemoMode(false);
    setDemoLabel(null);
    setSelectedTableId(blank.tables[0]?.table_id ?? '');
    setLens(DEFAULT_LENS);
    setOpenCsvOnDrawer(openCsv);
    setActiveDrawer(openGuestsDrawer ? 'guests' : 'none');
    setInStudio(true);
  };

  const handleSolve = async (): Promise<ShaadiSeatingOutput | null> => {
    const token = opCoordinatorRef.current.begin('solve');
    if (token === null) return null;
    setSolving(true);
    setApiError(null);
    setManualStatus(null);
    try {
      const res = await solveSeating(input);
      if (!opCoordinatorRef.current.shouldAccept(token)) {
        setApiError('Event changed while solving; stale solver result was discarded.');
        return null;
      }
      setOutput(res);
      setManualEdit(null);
      setActiveDrawer('none');
      if (res.assignments.length > 0) {
        setSelectedTableId((prev) =>
          res.assignments.some((a) => a.table_id === prev) ? prev : res.assignments[0].table_id,
        );
      }
      return res;
    } catch (err) {
      if (opCoordinatorRef.current.shouldAccept(token)) {
        setApiError(err instanceof Error ? err.message : 'Solve request failed.');
      }
      return null;
    } finally {
      opCoordinatorRef.current.finish('solve', token);
      setSolving(false);
    }
  };

  const handleMoveGuestOrUnit = async (guestId: string, fromTableId: string, toTableId: string) => {
    if (!output || fromTableId === toTableId) return;
    const token = opCoordinatorRef.current.begin('validate');
    if (token === null) return;

    const currentOutputView: ShaadiSeatingOutput = manualEdit
      ? { ...output, assignments: manualEdit.assignments }
      : output;
    const moveRes = buildMovedAssignments(currentOutputView, input, guestId, fromTableId, toTableId);
    if (!moveRes.ok) {
      opCoordinatorRef.current.finish('validate', token);
      setManualStatus({
        valid: false,
        error: moveRes.error,
        hard_violations: null,
        total_soft_penalty: null,
        conflicts: [],
      });
      return;
    }

    setValidatingMove(true);
    setApiError(null);
    try {
      const validation = await validateManualAssignment(input, moveRes.nextAssignments);
      if (!opCoordinatorRef.current.shouldAccept(token)) {
        return;
      }
      setManualStatus(validation);
      if (validation.valid) {
        setManualEdit({
          assignments: moveRes.nextAssignments,
          validation,
          editedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      if (opCoordinatorRef.current.shouldAccept(token)) {
        setApiError(err instanceof Error ? err.message : 'Validation request failed.');
      }
    } finally {
      opCoordinatorRef.current.finish('validate', token);
      setValidatingMove(false);
    }
  };

  if (!inStudio) {
    return (
      <div className="app-shell">
        {apiError && (
          <div className="error-box" role="alert">
            {apiError}
          </div>
        )}
        <EntryScreen
          theme={theme}
          onToggleTheme={toggleTheme}
          savedDraft={savedDraftInfo}
          draftNotice={draftNotice}
          storageError={storageError}
          loading={loadingDemo}
          onResumeDraft={() => {
            const latest = loadStudioDraft();
            if (latest) {
              updateInput(latest.input);
              setOutput(latest.output);
              setManualEdit(latest.manualEdit ?? null);
              setIsDemoMode(latest.isDemoMode);
              setDemoLabel(latest.demoLabel);
              setLocalSavedAt(latest.savedAt);
              setSelectedTableId(latest.input.tables[0]?.table_id ?? 'T1');
            }
            setDraftNotice(null);
            setStorageError(null);
            setInStudio(true);
          }}
          onDiscardDraft={() => {
            const res = clearStudioDraft();
            if (res.ok) {
              setSavedDraftInfo(null);
              setOutput(null);
              setManualEdit(null);
              setPackageSelection(null);
              setLocalSavedAt(null);
              setStorageError(null);
              setDraftNotice('Browser-local draft discarded.');
            } else {
              setStorageError(res.error);
              setDraftNotice(null);
            }
          }}
          onCreateEvent={() => handleCreateEvent(true, false)}
          onImportCsv={() => handleCreateEvent(true, true)}
          onExploreDemo={(n) => void handleLoadDemo(n)}
        />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <StudioTopBar
        input={input}
        output={output}
        serverSolveCap={serverSolveCap}
        isManuallyEdited={manualEdit !== null}
        isDemoMode={isDemoMode}
        demoLabel={demoLabel}
        activeDrawer={activeDrawer}
        voiceOpen={voiceOpen}
        onToggleVoice={() => setVoiceOpen((v) => !v)}
        theme={theme}
        onToggleTheme={toggleTheme}
        solving={solving}
        busy={validatingMove}
        onToggleDrawer={setActiveDrawer}
        onUpdateEvent={(patch) =>
          updateInput((prev) => ({ ...prev, event: { ...prev.event, ...patch } }))
        }
        onLoadDemo={(n) => {
          if (shouldConfirmStudioDemoSwitch(isDemoMode, input.guests.length, savedDraftInfo)) {
            setPendingDemoSwitch(n);
            return;
          }
          void handleLoadDemo(n);
        }}
        onExitToEntry={() => {
          const saveRes = saveStudioDraft(input, output, isDemoMode, demoLabel, undefined, manualEdit);
          if (saveRes.ok) {
            setLocalSavedAt(saveRes.savedAt);
            setSavedDraftInfo({ name: input.event.name, isDemoMode });
            setStorageError(null);
          } else {
            setStorageError(saveRes.error);
          }
          setPendingDemoSwitch(null);
          setActiveDrawer('none');
          setInStudio(false);
        }}
        onSolve={() => void handleSolve()}
      />

      {pendingDemoSwitch !== null && (
        <section
          className="resume-draft-banner"
          role="alertdialog"
          aria-label="Confirm switching to demo scenario"
        >
          <div>
            <span className="entry-badge badge-demo">Protect Real Event Draft</span>
            <p>
              Switching to the <strong>{pendingDemoSwitch}-Guest Demo</strong> will replace your
              current event <strong>{input.event.name}</strong> and its browser-local draft.
            </p>
          </div>
          <div className="resume-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleLoadDemo(pendingDemoSwitch)}
            >
              Replace Event with Demo
            </button>
            <button type="button" className="btn-ghost" onClick={() => setPendingDemoSwitch(null)}>
              Keep Current Event
            </button>
          </div>
        </section>
      )}

      {apiError && (
        <div className="error-box" role="alert">
          {apiError}
        </div>
      )}

      {voiceOpen && (
        <VoiceConciergePanel
          input={input}
          output={output}
          packageSelection={packageSelection}
          organiserConfirmed={organiserConfirmed}
          solving={solving}
          onSetPackageSelection={setPackageSelection}
          onSetOrganiserConfirmed={setOrganiserConfirmed}
          onUpdateInput={updateInput}
          onRunSolve={handleSolve}
          onOpenCsvUpload={() => {
            setOpenCsvOnDrawer(true);
            setActiveDrawer('guests');
          }}
          onClose={() => setVoiceOpen(false)}
        />
      )}

      {/* Real Responsive Slide-Over Drawer (Desktop) / Bottom Sheet (Mobile) */}
      <dialog
        ref={drawerRef}
        aria-labelledby="setup-drawer-title"
        className="slideover-dialog"
        onClose={() => {
          setActiveDrawer('none');
          setOpenCsvOnDrawer(false);
        }}
        onPointerDown={(e) => {
          const dlg = drawerRef.current;
          if (!dlg) return;
          const r = dlg.getBoundingClientRect();
          pointerDownOutsideRef.current =
            e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        }}
        onPointerUp={(e) => {
          const dlg = drawerRef.current;
          if (!dlg || !pointerDownOutsideRef.current) return;
          const r = dlg.getBoundingClientRect();
          const upOutside =
            e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
          if (upOutside) setActiveDrawer('none');
        }}
      >
        <div className="drawer-bar">
          <h2 id="setup-drawer-title">
            {activeDrawer === 'guests'
              ? 'Guests & CSV Import'
              : 'Tables, Constraints & Objective Weights'}
          </h2>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => setActiveDrawer('none')}
          >
            Done &amp; Return to Venue
          </button>
        </div>

        <div className="drawer-scroll-body">
          {activeDrawer === 'guests' && (
            <GuestsPanel
              guests={input.guests}
              tables={input.tables}
              initialCsvOpen={openCsvOnDrawer}
              onAddGuest={(g: GuestConfig) => {
                updateInput((prev) => ({ ...prev, guests: [...prev.guests, g] }));
                setOutput(null);
                setManualEdit(null);
                setManualStatus(null);
              }}
              onRemoveGuest={(gid) => {
                updateInput((prev) => ({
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
                setManualEdit(null);
                setManualStatus(null);
              }}
              onImportGuests={(imported, replace) => {
                updateInput((prev) => {
                  if (replace) return { ...prev, guests: imported };
                  const existing = new Set(prev.guests.map((g) => g.guest_id));
                  return {
                    ...prev,
                    guests: [...prev.guests, ...imported.filter((g) => !existing.has(g.guest_id))],
                  };
                });
                setOutput(null);
                setManualEdit(null);
                setManualStatus(null);
              }}
            />
          )}

          {activeDrawer === 'tables' && (
            <TablesConstraintsPanel
              tables={input.tables}
              guests={input.guests}
              constraints={input.constraints}
              onAddTable={(t: TableConfig) => {
                updateInput((prev) => ({ ...prev, tables: [...prev.tables, t] }));
                setOutput(null);
                setManualEdit(null);
                setManualStatus(null);
              }}
              onRemoveTable={(tid) => {
                const res = removeTableFromInput(input, tid);
                if (!res.ok) {
                  setApiError(res.error);
                  return;
                }
                setApiError(null);
                updateInput(res.nextInput);
                setOutput(null);
                setManualEdit(null);
                setManualStatus(null);
              }}
              onToggleTableAccessible={(tid) => {
                updateInput((prev) => ({
                  ...prev,
                  tables: prev.tables.map((t) =>
                    t.table_id === tid
                      ? { ...t, wheelchair_accessible: !t.wheelchair_accessible }
                      : t,
                  ),
                }));
                setOutput(null);
                setManualEdit(null);
                setManualStatus(null);
              }}
              onAddPairConstraint={(type, guestA, guestB, weight) => {
                updateInput((prev) => ({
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
                }));
                setOutput(null);
                setManualEdit(null);
              }}
              onRemovePairConstraint={(type, cid) => {
                updateInput((prev) => ({
                  ...prev,
                  constraints: {
                    ...prev.constraints,
                    [type]: prev.constraints[type].filter((c) => c.constraint_id !== cid),
                  },
                }));
                setOutput(null);
                setManualEdit(null);
              }}
              onAddZoneConstraint={(kind, guestId, zones: Zone[], relaxable) => {
                updateInput((prev) => ({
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
                }));
                setOutput(null);
                setManualEdit(null);
              }}
              onRemoveZoneConstraint={(kind, cid) => {
                updateInput((prev) => ({
                  ...prev,
                  constraints: {
                    ...prev.constraints,
                    [kind]: prev.constraints[kind].filter((c) => c.constraint_id !== cid),
                  },
                }));
                setOutput(null);
                setManualEdit(null);
              }}
              onUpdateWeights={(patch) => {
                updateInput((prev) => ({
                  ...prev,
                  constraints: {
                    ...prev.constraints,
                    soft_weights: { ...prev.constraints.soft_weights, ...patch },
                  },
                }));
                setOutput(null);
                setManualEdit(null);
              }}
            />
          )}
        </div>
      </dialog>

      <main className="studio-workspace">
        <VenueBlueprint
          tables={input.tables}
          guests={input.guests}
          assignments={manualEdit?.assignments ?? output?.assignments ?? null}
          conflicts={manualEdit?.validation.conflicts ?? output?.conflicts ?? []}
          selectedTableId={selectedTableId}
          lens={lens}
          solving={solving}
          onChangeLens={setLens}
          onSelectTable={setSelectedTableId}
        />

        <IntelligencePanel
          tables={input.tables}
          guests={input.guests}
          mustTogether={input.constraints.must_together}
          output={output}
          manualEdit={manualEdit}
          selectedTableId={selectedTableId}
          manualStatus={manualStatus}
          validatingMove={validatingMove || solving}
          localSavedAt={localSavedAt}
          storageError={storageError}
          onSelectTable={setSelectedTableId}
          onMoveGuest={(gid, fromT, toT) => void handleMoveGuestOrUnit(gid, fromT, toT)}
        />
      </main>
    </div>
  );
}

export default App;
