import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LENS, getMatchingTableIds } from './lensFilter.ts';
import { parseGuestsCsv } from './csvImport.ts';
import { removeTableFromInput } from './eventMutations.ts';
import { buildMovedAssignments, createAsyncOperationCoordinator, shouldAcceptSolveResult } from './seatingEdits.ts';
import {
  clearStudioDraft,
  DRAFT_SCHEMA_VERSION,
  isCanonicalSolverInput,
  parseStudioDraft,
  saveStudioDraft,
  shouldConfirmEntryDraftReplacement,
  shouldConfirmStudioDemoSwitch,
} from './storage.ts';
import type { ShaadiSeatingInput, ShaadiSeatingOutput } from '../types/seating.ts';
import { fetchWithRateLimitRetry, SOLVE_RETRY_OPTIONS } from '../api/client.ts';
import { getEffectiveSolveCapNotice, getSolverStatusSummary } from './solverDisplay.ts';
import {
  loadPackageSelection,
  recommendPackage,
  savePackageSelection,
  type PackageSelection,
} from './vapiPackages.ts';
import { applyTheme, loadTheme, saveTheme, THEME_STORAGE_KEY } from './theme.ts';
import { executeVapiToolCall, type VapiToolContext } from './vapiTools.ts';

function makeSampleInput(): ShaadiSeatingInput {
  return {
    schema_version: '1.0.0',
    event: { event_id: 'e1', name: 'Test', max_solve_seconds: 15, random_seed: 42, num_workers: 1, allow_relaxation: true },
    tables: [
      { table_id: 'T1', name: 'Table 1', capacity: 4, zone: 'main_hall', wheelchair_accessible: true },
      { table_id: 'T2', name: 'Table 2', capacity: 4, zone: 'quiet_corner', wheelchair_accessible: false },
    ],
    guests: [
      { guest_id: 'G1', name: 'G1', family_group: 'FA', side: 'bride', party_id: 'P1', pinned_table_id: 'T1' },
      { guest_id: 'G2', name: 'G2', family_group: 'FA', side: 'bride', party_id: 'P1', pinned_table_id: 'T1' },
      { guest_id: 'G3', name: 'G3', family_group: 'FB', side: 'groom', party_id: null, pinned_table_id: 'T2' },
    ],
    constraints: {
      must_together: [],
      must_separate: [],
      keep_together: [],
      avoid_together: [],
      hard_zone_preferences: [],
      soft_zone_preferences: [],
      soft_weights: {
        family_cohesion: 10, vip_stage_proximity: 8, elder_preference: 6, dietary_grouping: 3,
        keep_together_default: 8, avoid_together_default: 12, soft_zone_preference_default: 5, table_balance: 0,
      },
    },
  };
}

function makeOutput(t1Guests: string[], t2Guests: string[]): ShaadiSeatingOutput {
  return {
    schema_version: '1.0.0',
    event_id: 'e1',
    status: 'OPTIMAL',
    relaxation_applied: false,
    solve_time_ms: 5,
    objective: 0,
    best_bound: 0,
    metrics: {
      total_guests: 3, assigned_guests: 3, tables_used: 2,
      hard_violations: 0, total_soft_penalty: 0,
      baseline_hard_violations: 0, baseline_total_soft_penalty: 0,
    },
    assignments: [
      { table_id: 'T1', table_name: 'Table 1', zone: 'main_hall', capacity: 4, seats_used: t1Guests.length, guest_ids: t1Guests },
      { table_id: 'T2', table_name: 'Table 2', zone: 'quiet_corner', capacity: 4, seats_used: t2Guests.length, guest_ids: t2Guests },
    ],
    conflicts: [],
    warnings: [],
  };
}

test('buildMovedAssignments moves complete merged unit and rejects split/missing/unknown tables', () => {
  const input = makeSampleInput();
  const validOut = makeOutput(['G1', 'G2'], ['G3']);

  const okRes = buildMovedAssignments(validOut, input, 'G1', 'T1', 'T2');
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.deepEqual(okRes.nextAssignments[0].guest_ids, []);
    assert.deepEqual(okRes.nextAssignments[1].guest_ids, ['G3', 'G1', 'G2']);
  }

  // Split source unit: G1 at T1, G2 at T2 -> rejected locally
  const splitOut = makeOutput(['G1'], ['G2', 'G3']);
  const splitRes = buildMovedAssignments(splitOut, input, 'G1', 'T1', 'T2');
  assert.equal(splitRes.ok, false);
  if (!splitRes.ok) assert.match(splitRes.error, /G2/);

  // Incomplete/missing unit member -> rejected locally
  const missingOut = makeOutput(['G1'], ['G3']);
  const missingRes = buildMovedAssignments(missingOut, input, 'G1', 'T1', 'T2');
  assert.equal(missingRes.ok, false);

  // Unknown destination table -> rejected locally
  const badDst = buildMovedAssignments(validOut, input, 'G1', 'T1', 'T99');
  assert.equal(badDst.ok, false);
});

test('parseGuestsCsv handles quotes and rejects unterminated/malformed quotes, duplicates, and collisions', () => {
  const goodCsv = 'guest_id,name,family_group,side\nG10,"Sharma, ""Dadaji""",FA,bride';
  const good = parseGuestsCsv(goodCsv);
  assert.equal(good.errors.length, 0);
  assert.equal(good.guests[0].name, 'Sharma, "Dadaji"');

  // Unterminated quote
  const unterm = parseGuestsCsv('guest_id,name,family_group,side\nG10,"Sharma,FA,bride');
  assert.equal(unterm.guests.length, 0);
  assert.match(unterm.errors[0], /unterminated/i);

  // Malformed quote inside unquoted field
  const midQuote = parseGuestsCsv('guest_id,name,family_group,side\nG10,Sha"rma,FA,bride');
  assert.equal(midQuote.guests.length, 0);
  assert.match(midQuote.errors[0], /unexpected quote/i);

  // Malformed character after closing quote
  const afterQuote = parseGuestsCsv('guest_id,name,family_group,side\nG10,"Sharma"x,FA,bride');
  assert.equal(afterQuote.guests.length, 0);
  assert.match(afterQuote.errors[0], /after closing quote/i);

  // Duplicate ID within CSV -> no partial import
  const dupCsv = 'guest_id,name,family_group,side\nG10,A,FA,bride\nG10,B,FA,bride';
  const dup = parseGuestsCsv(dupCsv);
  assert.equal(dup.guests.length, 0);
  assert.match(dup.errors[0], /duplicate guest_id 'G10'/i);

  // Collision with existing guest list during append import -> no partial import
  const collide = parseGuestsCsv('guest_id,name,family_group,side\nG11,New,FA,bride\nG1,Existing,FA,bride', new Set(['G1']));
  assert.equal(collide.guests.length, 0);
  assert.match(collide.errors[0], /already exists in the current guest list/i);
});

test('removeTableFromInput blocks last-table deletion and clears pins on removed table', () => {
  const input = makeSampleInput();
  const res1 = removeTableFromInput(input, 'T1');
  assert.equal(res1.ok, true);
  if (res1.ok) {
    assert.equal(res1.nextInput.tables.length, 1);
    assert.equal(res1.nextInput.guests[0].pinned_table_id, null);
    assert.equal(res1.nextInput.guests[1].pinned_table_id, null);
    assert.equal(res1.nextInput.guests[2].pinned_table_id, 'T2');

    // Attempt deleting last remaining table -> blocked
    const resLast = removeTableFromInput(res1.nextInput, 'T2');
    assert.equal(resLast.ok, false);
    if (!resLast.ok) assert.match(resLast.error, /last remaining table/i);
  }
});

test('parseStudioDraft rejects corrupted JSON, wrong version, and incomplete drafts', () => {
  assert.equal(parseStudioDraft(null), null);
  assert.equal(parseStudioDraft('{not-valid-json'), null);
  assert.equal(parseStudioDraft(JSON.stringify({ version: '0.0.1', input: {} })), null);
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: { tables: [] } })), null);

  const validRaw = JSON.stringify({
    version: DRAFT_SCHEMA_VERSION,
    savedAt: '2026-12-18T12:00:00Z',
    input: makeSampleInput(),
    output: null,
    isDemoMode: true,
    demoLabel: '10 Guests',
  });
  const parsed = parseStudioDraft(validRaw);
  assert.ok(parsed);
  assert.equal(parsed.isDemoMode, true);
  assert.equal(parsed.demoLabel, '10 Guests');

  // Malformed nested table (capacity <= 0) -> rejected
  const badTable = makeSampleInput();
  badTable.tables[0].capacity = 0;
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badTable, output: null })),
    null,
  );

  // Malformed nested guest (empty guest_id) -> rejected
  const badGuest = makeSampleInput();
  badGuest.guests[0].guest_id = '';
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badGuest, output: null })),
    null,
  );

  // Malformed nested output (missing assignments array) -> rejected
  assert.equal(
    parseStudioDraft(
      JSON.stringify({
        version: DRAFT_SCHEMA_VERSION,
        input: makeSampleInput(),
        output: { status: 'OPTIMAL', relaxation_applied: false, solve_time_ms: 1 },
      }),
    ),
    null,
  );

  // Invalid table zone -> rejected
  const badZone = makeSampleInput();
  (badZone.tables[0] as unknown as { zone: string }).zone = 'rooftop';
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badZone, output: null })),
    null,
  );

  // Invalid guest enum -> rejected
  const badEnum = makeSampleInput();
  (badEnum.guests[0] as unknown as { dietary: string }).dietary = 'keto';
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badEnum, output: null })),
    null,
  );

  // Incomplete constraints object (missing soft_weights or must_together) -> rejected
  const badConstraints = makeSampleInput();
  delete (badConstraints.constraints as unknown as Record<string, unknown>).soft_weights;
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badConstraints, output: null })),
    null,
  );

  // Invalid event max_solve_seconds (> 25) -> rejected
  const badEvent = makeSampleInput();
  badEvent.event.max_solve_seconds = 60;
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badEvent, output: null })),
    null,
  );

  // Invalid assignment structure inside output -> rejected
  const badOut = makeOutput(['G1', 'G2'], ['G3']);
  (badOut.assignments[0] as unknown as { seats_used: number }).seats_used = -1;
  assert.equal(
    parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: makeSampleInput(), output: badOut })),
    null,
  );

  // Complete valid draft with output -> accepted
  const fullParsed = parseStudioDraft(
    JSON.stringify({
      version: DRAFT_SCHEMA_VERSION,
      savedAt: '2026-12-18T12:00:00Z',
      input: makeSampleInput(),
      output: makeOutput(['G1', 'G2'], ['G3']),
      isDemoMode: false,
      demoLabel: null,
    }),
  );
  assert.ok(fullParsed);
  assert.equal(fullParsed.output?.status, 'OPTIMAL');

  // Canonical schema bounds: capacity > 24, seats_required > 4, num_workers > 16, weight > 1000
  const capOver = makeSampleInput();
  capOver.tables[0].capacity = 25;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: capOver, output: null })), null);

  const seatsOver = makeSampleInput();
  seatsOver.guests[0].seats_required = 5;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: seatsOver, output: null })), null);

  const workersOver = makeSampleInput();
  workersOver.event.num_workers = 17;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: workersOver, output: null })), null);

  const weightOver = makeSampleInput();
  weightOver.constraints.soft_weights.family_cohesion = 1001;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: weightOver, output: null })), null);

  const weightFloat = makeSampleInput();
  weightFloat.constraints.soft_weights.family_cohesion = 10.5;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: weightFloat, output: null })), null);

  // Array limits: > 50 tables, > 400 guests
  const tooManyTables = makeSampleInput();
  tooManyTables.tables = Array.from({ length: 51 }, (_, i) => ({
    table_id: `T${i + 1}`,
    name: `Table ${i + 1}`,
    capacity: 8,
    zone: 'main_hall',
    wheelchair_accessible: false,
  }));
  tooManyTables.guests.forEach((g) => {
    g.pinned_table_id = null;
  });
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: tooManyTables, output: null })), null);

  const tooManyGuests = makeSampleInput();
  tooManyGuests.guests = Array.from({ length: 401 }, (_, i) => ({
    guest_id: `G${i + 1}`,
    name: `Guest ${i + 1}`,
    family_group: 'FA',
    side: 'bride',
  }));
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: tooManyGuests, output: null })), null);

  // Unique IDs & reference integrity
  const dupTable = makeSampleInput();
  dupTable.tables.push({ ...dupTable.tables[0] });
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: dupTable, output: null })), null);

  const dupGuest = makeSampleInput();
  dupGuest.guests.push({ ...dupGuest.guests[0] });
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: dupGuest, output: null })), null);

  const badPinRef = makeSampleInput();
  badPinRef.guests[0].pinned_table_id = 'T_UNKNOWN';
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badPinRef, output: null })), null);

  const badConstraintRef = makeSampleInput();
  badConstraintRef.constraints.must_separate.push({ constraint_id: 'c1', guest_a: 'G1', guest_b: 'G_UNKNOWN' });
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: badConstraintRef, output: null })), null);

  const selfPair = makeSampleInput();
  selfPair.constraints.must_together.push({ constraint_id: 'c1', guest_a: 'G1', guest_b: 'G1' });
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: selfPair, output: null })), null);

  // Output event_id mismatch & status invariants
  const wrongEventOut = makeOutput(['G1', 'G2'], ['G3']);
  wrongEventOut.event_id = 'other_event';
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: makeSampleInput(), output: wrongEventOut })), null);

  const strictWithViol = makeOutput(['G1', 'G2'], ['G3']);
  strictWithViol.relaxation_applied = false;
  strictWithViol.metrics.hard_violations = 1;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: makeSampleInput(), output: strictWithViol })), null);

  const relaxedNoViol = makeOutput(['G1', 'G2'], ['G3']);
  relaxedNoViol.relaxation_applied = true;
  relaxedNoViol.metrics.hard_violations = 0;
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: makeSampleInput(), output: relaxedNoViol })), null);

  const badInfeasible = {
    ...makeOutput(['G1', 'G2'], ['G3']),
    status: 'INFEASIBLE',
    assignments: [],
    conflicts: [],
    objective: null,
    best_bound: null,
    metrics: {
      total_guests: 3, assigned_guests: 0, tables_used: 0,
      hard_violations: null, total_soft_penalty: null,
      baseline_hard_violations: null, baseline_total_soft_penalty: null,
    },
  };
  assert.equal(parseStudioDraft(JSON.stringify({ version: DRAFT_SCHEMA_VERSION, input: makeSampleInput(), output: badInfeasible })), null);

  const validInfeasible = {
    ...badInfeasible,
    conflicts: [{
      conflict_id: 'c1',
      constraint_ids: ['ms1'],
      severity: 'hard',
      category: 'CAPACITY_SHORTFALL',
      description: 'Not enough seats',
      involved_guest_ids: ['G1'],
      suggested_relaxation: null,
    }],
  };
  assert.ok(
    parseStudioDraft(
      JSON.stringify({
        version: DRAFT_SCHEMA_VERSION,
        savedAt: '2026-12-18T12:00:00Z',
        input: makeSampleInput(),
        output: validInfeasible,
        isDemoMode: false,
        demoLabel: null,
      }),
    ),
  );
});

test('parseStudioDraft enforces additionalProperties:false, strict envelope, assignment integrity, and 0-guest draft distinction', () => {
  const wrap = (
    input: ShaadiSeatingInput,
    output: ShaadiSeatingOutput | null = makeOutput(['G1', 'G2'], ['G3']),
    overrides: Record<string, unknown> = {},
  ) =>
    JSON.stringify({
      version: DRAFT_SCHEMA_VERSION,
      savedAt: '2026-12-18T12:00:00Z',
      input,
      output,
      isDemoMode: false,
      demoLabel: null,
      ...overrides,
    });

  // 1. Unknown properties rejected (envelope, input, event, table, guest, constraints, output, assignment)
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), null, { extraField: 1 })), null);

  const extraInput = { ...makeSampleInput(), extra: true };
  assert.equal(parseStudioDraft(wrap(extraInput as unknown as ShaadiSeatingInput, null)), null);

  const extraTable = makeSampleInput();
  (extraTable.tables[0] as unknown as Record<string, unknown>).shape = 'round';
  assert.equal(parseStudioDraft(wrap(extraTable, null)), null);

  const extraOut = { ...makeOutput(['G1', 'G2'], ['G3']), debug: 'x' };
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), extraOut as unknown as ShaadiSeatingOutput)), null);

  const extraAssign = makeOutput(['G1', 'G2'], ['G3']);
  (extraAssign.assignments[0] as unknown as Record<string, unknown>).notes = 'vip';
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), extraAssign)), null);

  // 2. Strict envelope: isDemoMode boolean, demoLabel string|null, savedAt valid timestamp
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), null, { isDemoMode: 'false' })), null);
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), null, { demoLabel: 42 })), null);
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), null, { savedAt: 'not-a-timestamp' })), null);

  // 3. Output assignment integrity
  // Missing table in assignments
  const missingTblOut = makeOutput(['G1', 'G2'], ['G3']);
  missingTblOut.assignments.pop();
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), missingTblOut)), null);

  // Duplicate guest across assignments
  const dupGuestOut = makeOutput(['G1', 'G2'], ['G2', 'G3']);
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), dupGuestOut)), null);

  // Missing guest (only 2 of 3 guests assigned)
  const missingGuestOut = makeOutput(['G1'], ['G3']);
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), missingGuestOut)), null);

  // seats_used mismatch vs seats_required sum
  const badSeatsSum = makeOutput(['G1', 'G2'], ['G3']);
  badSeatsSum.assignments[0].seats_used = 1;
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), badSeatsSum)), null);

  // seats_used exceeds table capacity
  const seatOverCapInput = makeSampleInput();
  seatOverCapInput.tables[0].capacity = 2;
  seatOverCapInput.guests[0].seats_required = 2;
  seatOverCapInput.guests[1].seats_required = 2;
  const seatOverCapOut = makeOutput(['G1', 'G2'], ['G3']);
  seatOverCapOut.assignments[0].capacity = 2;
  seatOverCapOut.assignments[0].seats_used = 4;
  assert.equal(parseStudioDraft(wrap(seatOverCapInput, seatOverCapOut)), null);

  // Table metadata mismatch (table_name / zone / capacity vs input.tables)
  const badMetaOut = makeOutput(['G1', 'G2'], ['G3']);
  badMetaOut.assignments[0].zone = 'stage_front';
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), badMetaOut)), null);

  // Metrics mismatch vs actual assignment
  const badMetricsOut = makeOutput(['G1', 'G2'], ['G3']);
  badMetricsOut.metrics.tables_used = 1;
  assert.equal(parseStudioDraft(wrap(makeSampleInput(), badMetricsOut)), null);

  // 4. 0-guest unsolved draft accepted, but distinguished from canonical solver input
  const zeroGuestInput = makeSampleInput();
  zeroGuestInput.guests = [];
  const parsedZero = parseStudioDraft(wrap(zeroGuestInput, null));
  assert.ok(parsedZero);
  assert.equal(isCanonicalSolverInput(parsedZero.input), false);
  assert.equal(isCanonicalSolverInput(makeSampleInput()), true);

  // 5. manualEdit persisted separately from original solver output without fabricating objective
  const baseOut = makeOutput(['G1', 'G2'], ['G3']);
  const editedAssignments = [
    { ...baseOut.assignments[0], guest_ids: [], seats_used: 0 },
    { ...baseOut.assignments[1], guest_ids: ['G3', 'G1', 'G2'], seats_used: 3 },
  ];
  const validManualEdit = {
    assignments: editedAssignments,
    validation: {
      valid: true,
      non_relaxable_valid: true,
      error: null,
      assigned_guests: 3,
      tables_used: 1,
      hard_violations: 0,
      relaxable_hard_violations: 0,
      total_soft_penalty: 10,
      conflicts: [],
      validation_summary: 'All non-relaxable and relaxable hard constraints satisfied.',
    },
    editedAt: '2026-12-18T12:05:00Z',
  };
  const parsedManual = parseStudioDraft(
    wrap(makeSampleInput(), baseOut, { manualEdit: validManualEdit }),
  );
  assert.ok(parsedManual);
  assert.equal(parsedManual.output?.status, 'OPTIMAL');
  assert.equal(parsedManual.output?.objective, 0);
  assert.equal(parsedManual.manualEdit?.validation.total_soft_penalty, 10);

  // Reject manualEdit when output is null
  assert.equal(
    parseStudioDraft(wrap(makeSampleInput(), null, { manualEdit: validManualEdit })),
    null,
  );
  // Reject manualEdit with unknown field or invalid timestamp
  assert.equal(
    parseStudioDraft(
      wrap(makeSampleInput(), baseOut, {
        manualEdit: { ...validManualEdit, editedAt: 'bad-ts' },
      }),
    ),
    null,
  );
  assert.equal(
    parseStudioDraft(
      wrap(makeSampleInput(), baseOut, {
        manualEdit: { ...validManualEdit, extra: 1 },
      }),
    ),
    null,
  );
});

test('draft replacement guards protect saved real-event drafts from demo launches and switches', () => {
  // Entry Screen
  assert.equal(shouldConfirmEntryDraftReplacement(null, 'demo'), false);
  assert.equal(shouldConfirmEntryDraftReplacement({ isDemoMode: true }, 'demo'), false);
  assert.equal(shouldConfirmEntryDraftReplacement({ isDemoMode: false }, 'demo'), true);
  assert.equal(shouldConfirmEntryDraftReplacement({ isDemoMode: true }, 'create'), true);
  assert.equal(shouldConfirmEntryDraftReplacement({ isDemoMode: false }, 'csv'), true);

  // Studio Top Bar demo switch
  assert.equal(shouldConfirmStudioDemoSwitch(true, 10, { isDemoMode: true }), false);
  assert.equal(shouldConfirmStudioDemoSwitch(false, 2, null), true);
  assert.equal(shouldConfirmStudioDemoSwitch(false, 0, { isDemoMode: false }), true);
  assert.equal(shouldConfirmStudioDemoSwitch(false, 0, null), false);
});

test('clearStudioDraft reports removal success and catches storage errors', () => {
  const okClear = clearStudioDraft({ removeItem: () => undefined });
  assert.deepEqual(okClear, { ok: true });

  const failClear = clearStudioDraft({
    removeItem: () => {
      throw new DOMException('Storage blocked', 'SecurityError');
    },
  });
  assert.equal(failClear.ok, false);
  if (!failClear.ok) assert.match(failClear.error, /Storage blocked/);
});

test('saveStudioDraft returns explicit success and catches QuotaExceededError / SecurityError', () => {
  const input = makeSampleInput();
  const okStorage = { setItem: () => undefined };
  const okRes = saveStudioDraft(input, null, false, null, okStorage);
  assert.equal(okRes.ok, true);
  if (okRes.ok) assert.ok(okRes.savedAt.length > 0);

  const quotaStorage = {
    setItem: () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    },
  };
  const failRes = saveStudioDraft(input, null, false, null, quotaStorage);
  assert.equal(failRes.ok, false);
  if (!failRes.ok) assert.match(failRes.error, /Quota exceeded/);
});

test('shouldAcceptSolveResult and AsyncOperationCoordinator prevent concurrent race and stale validation overwrite', () => {
  assert.equal(shouldAcceptSolveResult(3, 3), true);
  assert.equal(shouldAcceptSolveResult(3, 4), false);

  const coord = createAsyncOperationCoordinator();

  // Manual validation starts first
  const valToken = coord.begin('validate');
  assert.ok(valToken !== null);
  assert.equal(coord.getInFlight(), 'validate');

  // Concurrent solve cannot start while validation is in flight
  assert.equal(coord.begin('solve'), null);

  // If input/state is invalidated and a newer solve runs, the stale manual validation cannot overwrite it
  coord.invalidate();
  const solveToken = coord.begin('solve');
  assert.ok(solveToken !== null);
  assert.equal(coord.shouldAccept(valToken), false);
  assert.equal(coord.shouldAccept(solveToken), true);
  coord.finish('solve', solveToken);
  assert.equal(coord.getInFlight(), 'none');
});

test('getMatchingTableIds filters by family, side, attributes, conflicts, and query', () => {
  const input = makeSampleInput();
  input.guests[0].vip = true;
  input.guests[2].wheelchair_required = true;
  const out = makeOutput(['G1', 'G2'], ['G3']);
  const conflicts = [
    {
      conflict_id: 'c1',
      constraint_ids: ['ms1'],
      severity: 'hard' as const,
      category: 'RELAXED_CONSTRAINT',
      description: 'conflict',
      involved_guest_ids: ['G3'],
      suggested_relaxation: null,
    },
  ];

  // VIP lens -> T1 only
  const vipMatches = getMatchingTableIds(out.assignments, input.guests, conflicts, {
    ...DEFAULT_LENS,
    category: 'vip',
  });
  assert.deepEqual([...vipMatches], ['T1']);

  // Step-Free lens -> T2 only
  const sfMatches = getMatchingTableIds(out.assignments, input.guests, conflicts, {
    ...DEFAULT_LENS,
    category: 'step_free',
  });
  assert.deepEqual([...sfMatches], ['T2']);

  // Conflicts lens -> T2 only
  const confMatches = getMatchingTableIds(out.assignments, input.guests, conflicts, {
    ...DEFAULT_LENS,
    category: 'conflicts',
  });
  assert.deepEqual([...confMatches], ['T2']);

  // Family FB + Groom side -> T2 only
  const famMatches = getMatchingTableIds(out.assignments, input.guests, conflicts, {
    ...DEFAULT_LENS,
    family: 'FB',
    side: 'groom',
  });
  assert.deepEqual([...famMatches], ['T2']);
});

test('fetchWithRateLimitRetry retries transient 429s, preserves payload, and does not retry 5xx', async () => {
  const delays: number[] = [];
  const seenBodies: unknown[] = [];
  let calls = 0;
  const transientFetch = (async (_url: string, init?: RequestInit) => {
    calls += 1;
    seenBodies.push(init?.body);
    if (calls < 2) {
      return new Response(JSON.stringify({ detail: 'Too Many Requests' }), {
        status: 429,
        headers: { 'Retry-After': '1' },
      });
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  }) as unknown as typeof fetch;

  const payloadBody = JSON.stringify({ event: { event_id: 'e1' } });
  const res = await fetchWithRateLimitRetry(
    'http://example.test/api/solve',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payloadBody },
    {
      fetchImpl: transientFetch,
      maxRetries: 2,
      baseDelayMs: 100,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    },
  );
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(delays, [1000]);
  assert.deepEqual(seenBodies, [payloadBody, payloadBody]);

  // 500, 504, and network errors must NOT be retried (no duplicate solve submission)
  for (const status of [500, 504]) {
    let errCalls = 0;
    const errFetch = (async () => {
      errCalls += 1;
      return new Response('Server Error', { status });
    }) as unknown as typeof fetch;
    const errRes = await fetchWithRateLimitRetry('http://example.test/api/solve', { method: 'POST' }, {
      ...SOLVE_RETRY_OPTIONS,
      fetchImpl: errFetch,
      sleepImpl: async () => {},
    });
    assert.equal(errRes.status, status);
    assert.equal(errCalls, 1);
  }

  let netCalls = 0;
  const netErrFetch = (async () => {
    netCalls += 1;
    throw new TypeError('Failed to fetch');
  }) as unknown as typeof fetch;
  await assert.rejects(
    () =>
      fetchWithRateLimitRetry('http://example.test/api/solve', { method: 'POST' }, {
        ...SOLVE_RETRY_OPTIONS,
        fetchImpl: netErrFetch,
        sleepImpl: async () => {},
      }),
    /Failed to fetch/,
  );
  assert.equal(netCalls, 1);

  // Solve-specific 0.25 rps retry timing: 4.2s..5.2s + jitter without Retry-After, and Retry-After: 5 respected
  const solveDelays: number[] = [];
  let solveCalls = 0;
  const solveRateFetch = (async () => {
    solveCalls += 1;
    if (solveCalls <= 2) {
      return new Response('Too Many Requests', { status: 429 });
    }
    return new Response(JSON.stringify({ status: 'OPTIMAL' }), { status: 200 });
  }) as unknown as typeof fetch;
  const solveOk = await fetchWithRateLimitRetry(
    'http://example.test/api/solve',
    { method: 'POST', body: payloadBody },
    {
      ...SOLVE_RETRY_OPTIONS,
      fetchImpl: solveRateFetch,
      randomImpl: () => 0.5,
      sleepImpl: async (ms) => {
        solveDelays.push(ms);
      },
    },
  );
  assert.equal(solveOk.status, 200);
  assert.equal(solveCalls, 3);
  assert.deepEqual(solveDelays, [4500, 5500]);

  const raDelays: number[] = [];
  let raCalls = 0;
  const retryAfterFetch = (async () => {
    raCalls += 1;
    if (raCalls === 1) {
      return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '5' } });
    }
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  await fetchWithRateLimitRetry('http://example.test/api/solve', { method: 'POST' }, {
    ...SOLVE_RETRY_OPTIONS,
    fetchImpl: retryAfterFetch,
    sleepImpl: async (ms) => {
      raDelays.push(ms);
    },
  });
  assert.deepEqual(raDelays, [5000]);

  const exhaustedFetch = (async () =>
    new Response('Too Many Requests', { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(
    () =>
      fetchWithRateLimitRetry('http://example.test/api/solve', undefined, {
        fetchImpl: exhaustedFetch,
        maxRetries: 1,
        baseDelayMs: 50,
        sleepImpl: async () => {},
      }),
    /HTTP 429/,
  );
});

test('solverDisplay communicates 15s production cap and FEASIBLE vs OPTIMAL clarity', () => {
  assert.equal(getEffectiveSolveCapNotice(15, 15), null);
  assert.equal(getEffectiveSolveCapNotice(10, 15), null);
  assert.equal(getEffectiveSolveCapNotice(25, 15), 'Server caps runtime at 15s');

  const optimal = getSolverStatusSummary('OPTIMAL', false);
  const feasible = getSolverStatusSummary('FEASIBLE', false);
  assert.match(optimal, /Proven global minimum/i);
  assert.match(feasible, /optimality was not proven/i);
  assert.match(feasible, /15s cloud cap/i);
});

test('recommendPackage enforces 100/200/400 commercial packages and rejects >400 or <1', () => {
  for (const [count, expectedCap, expectedId] of [
    [1, 100, 'PACKAGE_A'],
    [76, 100, 'PACKAGE_A'],
    [100, 100, 'PACKAGE_A'],
    [101, 200, 'PACKAGE_B'],
    [150, 200, 'PACKAGE_B'],
    [200, 200, 'PACKAGE_B'],
    [201, 400, 'PACKAGE_C'],
    [300, 400, 'PACKAGE_C'],
    [400, 400, 'PACKAGE_C'],
  ] as const) {
    const res = recommendPackage(count);
    assert.equal(res.supported, true);
    if (res.supported) {
      assert.equal(res.package_id, expectedId);
      assert.equal(res.package_capacity, expectedCap);
      assert.equal(res.actual_guest_count, count);
      assert.equal(res.unused_package_capacity, expectedCap - count);
    }
  }

  assert.equal(recommendPackage(0).supported, false);
  assert.equal(recommendPackage(-5).supported, false);
  assert.equal(recommendPackage(401).supported, false);
});

test('executeVapiToolCall validates tools, enforces CSV and confirmation gates, and invokes solve', async () => {
  let state = makeSampleInput();
  state = { ...state, guests: [] }; // Start with no CSV uploaded
  let pkg: PackageSelection | null = null;
  let confirmed = false;
  let solveCalls = 0;

  const ctx: VapiToolContext = {
    getInput: () => state,
    getPackageSelection: () => pkg,
    isOrganiserConfirmed: () => confirmed,
    setPackageSelection: (next) => {
      pkg = next;
    },
    updateInput: (updater) => {
      confirmed = false;
      state = updater(state);
    },
    runSolve: async () => {
      solveCalls += 1;
      return makeOutput(['G1', 'G2'], ['G3']);
    },
  };

  // 1. select_package keeps actual_guest_count=76 separate from package_capacity=100, zero fake guests
  const selRes = await executeVapiToolCall('select_package', { actual_guest_count: 76 }, ctx);
  assert.equal(selRes.ok, true);
  assert.equal(pkg?.actual_guest_count, 76);
  assert.equal(pkg?.package_capacity, 100);
  assert.equal(state.guests.length, 0);

  // 2. configure_event & configure_tables validation
  const evRes = await executeVapiToolCall('configure_event', { name: 'Mehta Wedding' }, ctx);
  assert.equal(evRes.ok, true);
  assert.equal(state.event.name, 'Mehta Wedding');

  const badTableRes = await executeVapiToolCall(
    'configure_tables',
    { tables: [{ capacity: 25, zone: 'main_hall' }] },
    ctx,
  );
  assert.equal(badTableRes.ok, false);

  const okTableRes = await executeVapiToolCall(
    'configure_tables',
    {
      tables: [
        { table_id: 'T1', capacity: 8, zone: 'stage_front', wheelchair_accessible: true },
        { table_id: 'T2', capacity: 8, zone: 'main_hall', wheelchair_accessible: false },
      ],
    },
    ctx,
  );
  assert.equal(okTableRes.ok, true);
  assert.equal(state.tables.length, 2);

  // 3. check_csv_status reports false before CSV upload; run_seating_solver is blocked
  const csvBefore = await executeVapiToolCall('check_csv_status', {}, ctx);
  assert.equal(csvBefore.csv_uploaded, false);
  const blockedNoCsv = await executeVapiToolCall('run_seating_solver', {}, ctx);
  assert.equal(blockedNoCsv.ok, false);
  assert.match(String(blockedNoCsv.error), /CSV/i);
  assert.equal(solveCalls, 0);

  // 4. Simulate CSV upload (3 guests vs expected 76 -> mismatch detected)
  state = { ...state, guests: makeSampleInput().guests };
  const csvAfter = await executeVapiToolCall('check_csv_status', {}, ctx);
  assert.equal(csvAfter.csv_uploaded, true);
  assert.equal(csvAfter.uploaded_guest_count, 3);
  assert.equal(csvAfter.matches_expected_count, false);

  // 5. add_constraints rejects unknown guest ID and accepts valid guest IDs
  const badConstraint = await executeVapiToolCall(
    'add_constraints',
    { must_together: [{ guest_a: 'G1', guest_b: 'G_UNKNOWN' }] },
    ctx,
  );
  assert.equal(badConstraint.ok, false);

  const okConstraint = await executeVapiToolCall(
    'add_constraints',
    { must_separate: [{ guest_a: 'G1', guest_b: 'G3' }] },
    ctx,
  );
  assert.equal(okConstraint.ok, true);
  assert.equal(state.constraints.must_separate.length, 1);

  // 6. get_review_summary & confirmation gate
  const summaryUnconfirmed = await executeVapiToolCall('get_review_summary', {}, ctx);
  assert.equal(summaryUnconfirmed.ready_to_solve, false);
  assert.match(String(summaryUnconfirmed.next_step), /tick the confirmation checkbox/i);
  const blockedUnconfirmed = await executeVapiToolCall('run_seating_solver', {}, ctx);
  assert.equal(blockedUnconfirmed.ok, false);
  assert.match(String(blockedUnconfirmed.error), /tick the confirmation checkbox/i);
  assert.equal(solveCalls, 0);

  // 7. After organiser confirms, run_seating_solver invokes genuine solve flow
  confirmed = true;
  const solved = await executeVapiToolCall('run_seating_solver', {}, ctx);
  assert.equal(solved.ok, true);
  assert.equal(solveCalls, 1);
  assert.equal(solved.status, 'OPTIMAL');
  assert.equal(solved.assigned_guests, 3);
  assert.equal(solved.tables_used, 2);
});

test('savePackageSelection and loadPackageSelection persist safely and reject corrupted/stale data', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  } as unknown as Storage;

  const rec = recommendPackage(76);
  assert.equal(rec.supported, true);
  if (rec.supported) {
    assert.equal(savePackageSelection(rec, mockStorage), true);
    const loaded = loadPackageSelection(mockStorage);
    assert.deepEqual(loaded, rec);
  }

  // Corrupted JSON -> null
  store.set('shaadi_seating_package_v1', '{bad-json');
  assert.equal(loadPackageSelection(mockStorage), null);

  // Mismatched capacity/version -> null
  store.set(
    'shaadi_seating_package_v1',
    JSON.stringify({
      version: 1,
      packageSelection: {
        supported: true,
        package_id: 'PACKAGE_A',
        package_name: 'Package A (100 Seats)',
        actual_guest_count: 150,
        package_capacity: 100,
        unused_package_capacity: -50,
      },
    }),
  );
  assert.equal(loadPackageSelection(mockStorage), null);

  // Clearing with null removes item
  assert.equal(savePackageSelection(null, mockStorage), true);
  assert.equal(loadPackageSelection(mockStorage), null);
});

test('theme persistence defaults to light, handles invalid/unavailable storage, and applies data-theme', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  } as unknown as Storage;

  assert.equal(loadTheme(mockStorage), 'light');
  assert.equal(saveTheme('dark', mockStorage), true);
  assert.equal(store.get(THEME_STORAGE_KEY), 'dark');
  assert.equal(loadTheme(mockStorage), 'dark');

  store.set(THEME_STORAGE_KEY, 'neon-invalid');
  assert.equal(loadTheme(mockStorage), 'light');

  const failingStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  } as unknown as Storage;
  assert.equal(loadTheme(failingStorage), 'light');
  assert.equal(saveTheme('dark', failingStorage), false);

  const mockRoot = { dataset: {}, style: {} } as unknown as HTMLElement;
  applyTheme('dark', mockRoot);
  assert.equal(mockRoot.dataset.theme, 'dark');
  assert.equal(mockRoot.style.colorScheme, 'dark');
});
