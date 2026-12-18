import type { ManualEditState, ShaadiSeatingInput, ShaadiSeatingOutput } from '../types/seating';

export const DRAFT_STORAGE_KEY = 'shaadi_seating_studio_v1';
export const DRAFT_SCHEMA_VERSION = '1.0.0';

export const MAX_TABLES = 50;
export const MAX_TABLE_CAPACITY = 24;
export const MAX_GUESTS = 400;
export const MAX_SEATS_REQUIRED = 4;
export const MAX_WORKERS = 16;
export const MAX_WEIGHT = 1000;
export const MAX_CONSTRAINT_ITEMS = 5000;

export interface PersistedStudioState {
  version: string;
  savedAt: string;
  input: ShaadiSeatingInput;
  output: ShaadiSeatingOutput | null;
  manualEdit?: ManualEditState | null;
  isDemoMode: boolean;
  demoLabel: string | null;
}

export type SaveDraftResult =
  | { ok: true; savedAt: string }
  | { ok: false; error: string };

export type ClearDraftResult =
  | { ok: true }
  | { ok: false; error: string };

export function shouldConfirmEntryDraftReplacement(
  savedDraft: { isDemoMode: boolean } | null,
  action: 'create' | 'csv' | 'demo',
): boolean {
  if (!savedDraft) return false;
  if (action === 'demo') return !savedDraft.isDemoMode;
  return true;
}

export function shouldConfirmStudioDemoSwitch(
  isDemoMode: boolean,
  guestsCount: number,
  savedDraft: { isDemoMode: boolean } | null,
): boolean {
  if (isDemoMode) return false;
  return guestsCount > 0 || savedDraft?.isDemoMode === false;
}

const ENVELOPE_KEYS = new Set([
  'version',
  'savedAt',
  'input',
  'output',
  'manualEdit',
  'isDemoMode',
  'demoLabel',
]);
const MANUAL_EDIT_KEYS = new Set(['assignments', 'validation', 'editedAt']);
const MANUAL_VALIDATION_KEYS = new Set([
  'valid',
  'non_relaxable_valid',
  'error',
  'assigned_guests',
  'tables_used',
  'hard_violations',
  'relaxable_hard_violations',
  'total_soft_penalty',
  'conflicts',
  'validation_summary',
]);
const INPUT_KEYS = new Set(['schema_version', 'event', 'tables', 'guests', 'constraints']);
const EVENT_KEYS = new Set([
  'event_id',
  'name',
  'max_solve_seconds',
  'random_seed',
  'num_workers',
  'allow_relaxation',
]);
const TABLE_KEYS = new Set(['table_id', 'name', 'capacity', 'zone', 'wheelchair_accessible']);
const GUEST_KEYS = new Set([
  'guest_id',
  'name',
  'family_group',
  'side',
  'age_group',
  'vip',
  'wheelchair_required',
  'seats_required',
  'dietary',
  'party_id',
  'pinned_table_id',
]);
const CONSTRAINTS_KEYS = new Set([
  'must_together',
  'must_separate',
  'keep_together',
  'avoid_together',
  'hard_zone_preferences',
  'soft_zone_preferences',
  'soft_weights',
]);
const HARD_PAIR_KEYS = new Set(['constraint_id', 'guest_a', 'guest_b']);
const SOFT_PAIR_KEYS = new Set(['constraint_id', 'guest_a', 'guest_b', 'weight']);
const HARD_ZONE_KEYS = new Set(['constraint_id', 'guest_id', 'preferred_zones', 'relaxable']);
const SOFT_ZONE_KEYS = new Set(['constraint_id', 'guest_id', 'preferred_zones', 'weight']);
const OUTPUT_KEYS = new Set([
  'schema_version',
  'event_id',
  'status',
  'relaxation_applied',
  'solve_time_ms',
  'objective',
  'best_bound',
  'metrics',
  'assignments',
  'conflicts',
  'warnings',
]);
const METRICS_KEYS = new Set([
  'total_guests',
  'assigned_guests',
  'tables_used',
  'hard_violations',
  'total_soft_penalty',
  'baseline_hard_violations',
  'baseline_total_soft_penalty',
]);
const ASSIGNMENT_KEYS = new Set([
  'table_id',
  'table_name',
  'zone',
  'capacity',
  'seats_used',
  'guest_ids',
]);
const CONFLICT_KEYS = new Set([
  'conflict_id',
  'constraint_ids',
  'severity',
  'category',
  'description',
  'involved_guest_ids',
  'suggested_relaxation',
]);
const WARNING_KEYS = new Set(['code', 'message', 'constraint_ids', 'guest_ids']);

const VALID_ZONES = new Set(['stage_front', 'main_hall', 'exit_near', 'quiet_corner']);
const VALID_SIDES = new Set(['bride', 'groom', 'mutual']);
const VALID_AGE_GROUPS = new Set(['child', 'adult', 'elder']);
const VALID_DIETARY = new Set(['veg', 'jain', 'non_veg', 'vegan']);
const VALID_STATUSES = new Set(['OPTIMAL', 'FEASIBLE', 'INFEASIBLE', 'UNKNOWN', 'INVALID_INPUT']);
const VALID_CONFLICT_SEVERITIES = new Set(['hard', 'soft']);

const VALID_CONFLICT_CATEGORIES = new Set([
  'DUPLICATE_ID',
  'UNKNOWN_REFERENCE',
  'INVALID_PARTY',
  'UNIT_CONTRADICTION',
  'PIN_CONTRADICTION',
  'PAIR_LIMIT_EXCEEDED',
  'CAPACITY_SHORTFALL',
  'ACCESSIBILITY_SHORTFALL',
  'OVERSIZED_UNIT',
  'SEPARATION_CONFLICT',
  'RELAXED_CONSTRAINT',
  'STRICT_INFEASIBLE',
  'RELAXED_INFEASIBLE',
  'SOLVER_TIMEOUT',
  'STRICT_INFEASIBLE_RELAX_TIMEOUT',
  'SCHEMA_VIOLATION',
  'OBJECTIVE_OVERFLOW',
  'SELF_PAIR',
]);

const VALID_WARNING_CODES = new Set([
  'UNAVOIDABLE_SOFT_PENALTY',
  'VIP_OVER_STAGE_CAPACITY',
  'KEEP_SEPARATE_CONFLICT',
  'AVOID_IN_UNIT',
]);

const SOFT_WEIGHT_KEYS = [
  'family_cohesion',
  'vip_stage_proximity',
  'elder_preference',
  'dietary_grouping',
  'keep_together_default',
  'avoid_together_default',
  'soft_zone_preference_default',
  'table_balance',
] as const;
const SOFT_WEIGHT_KEY_SET = new Set<string>(SOFT_WEIGHT_KEYS);

function hasOnlyKeys(obj: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(obj).every((k) => allowed.has(k));
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isNonNegFinite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isStringArray(v: unknown, nonEmptyItems = false): v is string[] {
  return (
    Array.isArray(v) &&
    v.every((item) => (nonEmptyItems ? isNonEmptyString(item) : typeof item === 'string'))
  );
}

interface ParsedTableMeta {
  table_id: string;
  name: string;
  capacity: number;
  zone: string;
}

interface ParsedGuestMeta {
  guest_id: string;
  seats_required: number;
}

function isValidEvent(evt: unknown): evt is { event_id: string; name: string } {
  if (!evt || typeof evt !== 'object' || Array.isArray(evt)) return false;
  const obj = evt as Record<string, unknown>;
  if (!hasOnlyKeys(obj, EVENT_KEYS)) return false;
  if (!isNonEmptyString(obj.event_id) || !isNonEmptyString(obj.name)) return false;
  if (
    obj.max_solve_seconds !== undefined &&
    (typeof obj.max_solve_seconds !== 'number' ||
      !Number.isFinite(obj.max_solve_seconds) ||
      obj.max_solve_seconds < 1 ||
      obj.max_solve_seconds > 25)
  ) {
    return false;
  }
  if (obj.random_seed !== undefined && (typeof obj.random_seed !== 'number' || !Number.isInteger(obj.random_seed))) {
    return false;
  }
  if (obj.num_workers !== undefined && !isIntInRange(obj.num_workers, 1, MAX_WORKERS)) return false;
  if (obj.allow_relaxation !== undefined && typeof obj.allow_relaxation !== 'boolean') return false;
  return true;
}

function isValidTable(t: unknown): t is ParsedTableMeta {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return false;
  const obj = t as Record<string, unknown>;
  if (!hasOnlyKeys(obj, TABLE_KEYS)) return false;
  return (
    isNonEmptyString(obj.table_id) &&
    isNonEmptyString(obj.name) &&
    isIntInRange(obj.capacity, 1, MAX_TABLE_CAPACITY) &&
    typeof obj.zone === 'string' &&
    VALID_ZONES.has(obj.zone) &&
    typeof obj.wheelchair_accessible === 'boolean'
  );
}

function isValidGuest(g: unknown, tableIds: Set<string>): boolean {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return false;
  const obj = g as Record<string, unknown>;
  if (!hasOnlyKeys(obj, GUEST_KEYS)) return false;
  if (
    !isNonEmptyString(obj.guest_id) ||
    !isNonEmptyString(obj.name) ||
    !isNonEmptyString(obj.family_group) ||
    typeof obj.side !== 'string' ||
    !VALID_SIDES.has(obj.side)
  ) {
    return false;
  }
  if (obj.age_group !== undefined && (typeof obj.age_group !== 'string' || !VALID_AGE_GROUPS.has(obj.age_group))) {
    return false;
  }
  if (obj.dietary !== undefined && (typeof obj.dietary !== 'string' || !VALID_DIETARY.has(obj.dietary))) {
    return false;
  }
  if (obj.vip !== undefined && typeof obj.vip !== 'boolean') return false;
  if (obj.wheelchair_required !== undefined && typeof obj.wheelchair_required !== 'boolean') return false;
  if (obj.seats_required !== undefined && !isIntInRange(obj.seats_required, 1, MAX_SEATS_REQUIRED)) return false;
  if (obj.party_id !== undefined && obj.party_id !== null && !isNonEmptyString(obj.party_id)) return false;
  if (obj.pinned_table_id !== undefined && obj.pinned_table_id !== null) {
    if (!isNonEmptyString(obj.pinned_table_id) || !tableIds.has(obj.pinned_table_id)) {
      return false;
    }
  }
  return true;
}

function isValidPairConstraint(
  c: unknown,
  allowWeight: boolean,
  guestIds: Set<string>,
  seenConstraintIds: Set<string>,
): boolean {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const obj = c as Record<string, unknown>;
  if (!hasOnlyKeys(obj, allowWeight ? SOFT_PAIR_KEYS : HARD_PAIR_KEYS)) return false;
  if (!isNonEmptyString(obj.constraint_id) || !isNonEmptyString(obj.guest_a) || !isNonEmptyString(obj.guest_b)) {
    return false;
  }
  if (seenConstraintIds.has(obj.constraint_id)) return false;
  seenConstraintIds.add(obj.constraint_id);
  if (obj.guest_a === obj.guest_b) return false;
  if (!guestIds.has(obj.guest_a) || !guestIds.has(obj.guest_b)) return false;
  if (obj.weight !== undefined) {
    if (!allowWeight || !isIntInRange(obj.weight, 0, MAX_WEIGHT)) return false;
  }
  return true;
}

function isValidZonePreference(
  c: unknown,
  isHard: boolean,
  guestIds: Set<string>,
  seenConstraintIds: Set<string>,
): boolean {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const obj = c as Record<string, unknown>;
  if (!hasOnlyKeys(obj, isHard ? HARD_ZONE_KEYS : SOFT_ZONE_KEYS)) return false;
  if (!isNonEmptyString(obj.constraint_id) || !isNonEmptyString(obj.guest_id)) return false;
  if (seenConstraintIds.has(obj.constraint_id)) return false;
  seenConstraintIds.add(obj.constraint_id);
  if (!guestIds.has(obj.guest_id)) return false;
  if (
    !Array.isArray(obj.preferred_zones) ||
    obj.preferred_zones.length === 0 ||
    !obj.preferred_zones.every((z) => typeof z === 'string' && VALID_ZONES.has(z))
  ) {
    return false;
  }
  if (isHard) {
    if (obj.relaxable !== undefined && typeof obj.relaxable !== 'boolean') return false;
  } else if (obj.weight !== undefined && !isIntInRange(obj.weight, 0, MAX_WEIGHT)) {
    return false;
  }
  return true;
}

function isValidConstraints(c: unknown, guestIds: Set<string>): boolean {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const obj = c as Record<string, unknown>;
  if (!hasOnlyKeys(obj, CONSTRAINTS_KEYS)) return false;
  const arrays = [
    obj.must_together,
    obj.must_separate,
    obj.keep_together,
    obj.avoid_together,
    obj.hard_zone_preferences,
    obj.soft_zone_preferences,
  ];
  if (arrays.some((arr) => !Array.isArray(arr) || arr.length > MAX_CONSTRAINT_ITEMS)) {
    return false;
  }

  const seenConstraintIds = new Set<string>();
  if (
    !(obj.must_together as unknown[]).every((item) =>
      isValidPairConstraint(item, false, guestIds, seenConstraintIds),
    ) ||
    !(obj.must_separate as unknown[]).every((item) =>
      isValidPairConstraint(item, false, guestIds, seenConstraintIds),
    ) ||
    !(obj.keep_together as unknown[]).every((item) =>
      isValidPairConstraint(item, true, guestIds, seenConstraintIds),
    ) ||
    !(obj.avoid_together as unknown[]).every((item) =>
      isValidPairConstraint(item, true, guestIds, seenConstraintIds),
    ) ||
    !(obj.hard_zone_preferences as unknown[]).every((item) =>
      isValidZonePreference(item, true, guestIds, seenConstraintIds),
    ) ||
    !(obj.soft_zone_preferences as unknown[]).every((item) =>
      isValidZonePreference(item, false, guestIds, seenConstraintIds),
    )
  ) {
    return false;
  }

  if (!obj.soft_weights || typeof obj.soft_weights !== 'object' || Array.isArray(obj.soft_weights)) {
    return false;
  }
  const weights = obj.soft_weights as Record<string, unknown>;
  if (!hasOnlyKeys(weights, SOFT_WEIGHT_KEY_SET)) return false;
  for (const key of SOFT_WEIGHT_KEYS) {
    if (!isIntInRange(weights[key], 0, MAX_WEIGHT)) return false;
  }
  if (weights.table_balance !== 0) return false;

  return true;
}

function isValidMetrics(m: unknown): m is Record<string, number | null> {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const obj = m as Record<string, unknown>;
  if (!hasOnlyKeys(obj, METRICS_KEYS)) return false;
  const nullableFields = [
    obj.hard_violations,
    obj.total_soft_penalty,
    obj.baseline_hard_violations,
    obj.baseline_total_soft_penalty,
  ];
  return (
    isNonNegInt(obj.total_guests) &&
    isNonNegInt(obj.assigned_guests) &&
    isNonNegInt(obj.tables_used) &&
    nullableFields.every((val) => val === null || isNonNegInt(val))
  );
}

function isValidAssignment(
  a: unknown,
  tableMap: Map<string, ParsedTableMeta>,
  guestMap: Map<string, ParsedGuestMeta>,
  seenTables: Set<string>,
  seenGuests: Set<string>,
): { ok: true; usedTable: boolean } | { ok: false } {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return { ok: false };
  const obj = a as Record<string, unknown>;
  if (!hasOnlyKeys(obj, ASSIGNMENT_KEYS)) return { ok: false };
  if (!isNonEmptyString(obj.table_id) || seenTables.has(obj.table_id)) return { ok: false };
  const tbl = tableMap.get(obj.table_id);
  if (!tbl) return { ok: false };
  seenTables.add(obj.table_id);

  if (
    obj.table_name !== tbl.name ||
    obj.zone !== tbl.zone ||
    obj.capacity !== tbl.capacity ||
    !isNonNegInt(obj.seats_used) ||
    !isStringArray(obj.guest_ids, true)
  ) {
    return { ok: false };
  }

  let seatSum = 0;
  for (const gid of obj.guest_ids) {
    const g = guestMap.get(gid);
    if (!g || seenGuests.has(gid)) return { ok: false };
    seenGuests.add(gid);
    seatSum += g.seats_required;
  }

  if (obj.seats_used !== seatSum || obj.seats_used > tbl.capacity) {
    return { ok: false };
  }

  return { ok: true, usedTable: obj.guest_ids.length > 0 };
}

function isValidConflict(c: unknown): boolean {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const obj = c as Record<string, unknown>;
  if (!hasOnlyKeys(obj, CONFLICT_KEYS)) return false;
  return (
    isNonEmptyString(obj.conflict_id) &&
    isStringArray(obj.constraint_ids, true) &&
    typeof obj.severity === 'string' &&
    VALID_CONFLICT_SEVERITIES.has(obj.severity) &&
    typeof obj.category === 'string' &&
    VALID_CONFLICT_CATEGORIES.has(obj.category) &&
    typeof obj.description === 'string' &&
    isStringArray(obj.involved_guest_ids, true) &&
    (obj.suggested_relaxation === null ||
      obj.suggested_relaxation === undefined ||
      typeof obj.suggested_relaxation === 'string')
  );
}

function isValidWarning(w: unknown): boolean {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return false;
  const obj = w as Record<string, unknown>;
  if (!hasOnlyKeys(obj, WARNING_KEYS)) return false;
  return (
    typeof obj.code === 'string' &&
    VALID_WARNING_CODES.has(obj.code) &&
    typeof obj.message === 'string' &&
    isStringArray(obj.constraint_ids) &&
    isStringArray(obj.guest_ids)
  );
}

function isValidOutput(
  o: unknown,
  expectedEventId: string,
  tableMap: Map<string, ParsedTableMeta>,
  guestMap: Map<string, ParsedGuestMeta>,
): boolean {
  if (o === null) return true;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const obj = o as Record<string, unknown>;
  if (!hasOnlyKeys(obj, OUTPUT_KEYS)) return false;
  if (
    obj.schema_version !== DRAFT_SCHEMA_VERSION ||
    !isNonEmptyString(obj.event_id) ||
    obj.event_id !== expectedEventId ||
    typeof obj.status !== 'string' ||
    !VALID_STATUSES.has(obj.status) ||
    typeof obj.relaxation_applied !== 'boolean' ||
    !isNonNegFinite(obj.solve_time_ms) ||
    (obj.objective !== null && !isNonNegInt(obj.objective)) ||
    (obj.best_bound !== null && !isNonNegFinite(obj.best_bound)) ||
    !isValidMetrics(obj.metrics) ||
    !Array.isArray(obj.assignments) ||
    !Array.isArray(obj.conflicts) ||
    !obj.conflicts.every(isValidConflict) ||
    !Array.isArray(obj.warnings) ||
    !obj.warnings.every(isValidWarning)
  ) {
    return false;
  }

  const metrics = obj.metrics;
  if (obj.status === 'INFEASIBLE' || obj.status === 'UNKNOWN' || obj.status === 'INVALID_INPUT') {
    if (
      obj.relaxation_applied !== false ||
      obj.assignments.length !== 0 ||
      obj.conflicts.length < 1 ||
      obj.objective !== null ||
      obj.best_bound !== null ||
      metrics.hard_violations !== null ||
      metrics.total_soft_penalty !== null ||
      metrics.baseline_hard_violations !== null ||
      metrics.baseline_total_soft_penalty !== null ||
      metrics.assigned_guests !== 0 ||
      metrics.tables_used !== 0
    ) {
      return false;
    }
    return true;
  }

  // OPTIMAL or FEASIBLE: strict assignment integrity + metrics agreement
  if (
    obj.assignments.length !== tableMap.size ||
    !isNonNegInt(obj.objective) ||
    !isNonNegInt(metrics.hard_violations) ||
    !isNonNegInt(metrics.total_soft_penalty)
  ) {
    return false;
  }
  if (obj.relaxation_applied === false && metrics.hard_violations !== 0) {
    return false;
  }
  if (obj.relaxation_applied === true && metrics.hard_violations < 1) {
    return false;
  }

  const seenTables = new Set<string>();
  const seenGuests = new Set<string>();
  let tablesUsed = 0;
  for (const a of obj.assignments) {
    const res = isValidAssignment(a, tableMap, guestMap, seenTables, seenGuests);
    if (!res.ok) return false;
    if (res.usedTable) tablesUsed += 1;
  }

  if (
    seenTables.size !== tableMap.size ||
    seenGuests.size !== guestMap.size ||
    metrics.total_guests !== guestMap.size ||
    metrics.assigned_guests !== guestMap.size ||
    metrics.tables_used !== tablesUsed
  ) {
    return false;
  }

  return true;
}

function isValidManualEdit(
  me: unknown,
  output: unknown,
  tableMap: Map<string, ParsedTableMeta>,
  guestMap: Map<string, ParsedGuestMeta>,
): boolean {
  if (me === null || me === undefined) return true;
  if (!output || typeof output !== 'object') return false;
  const outStatus = (output as Record<string, unknown>).status;
  if (outStatus !== 'OPTIMAL' && outStatus !== 'FEASIBLE') return false;

  if (typeof me !== 'object' || Array.isArray(me)) return false;
  const obj = me as Record<string, unknown>;
  if (!hasOnlyKeys(obj, MANUAL_EDIT_KEYS)) return false;
  if (
    typeof obj.editedAt !== 'string' ||
    obj.editedAt.trim().length === 0 ||
    !Number.isFinite(Date.parse(obj.editedAt)) ||
    !Array.isArray(obj.assignments) ||
    obj.assignments.length !== tableMap.size
  ) {
    return false;
  }

  const seenTables = new Set<string>();
  const seenGuests = new Set<string>();
  let tablesUsed = 0;
  for (const a of obj.assignments) {
    const res = isValidAssignment(a, tableMap, guestMap, seenTables, seenGuests);
    if (!res.ok) return false;
    if (res.usedTable) tablesUsed += 1;
  }
  if (seenTables.size !== tableMap.size || seenGuests.size !== guestMap.size) return false;

  if (!obj.validation || typeof obj.validation !== 'object' || Array.isArray(obj.validation)) {
    return false;
  }
  const val = obj.validation as Record<string, unknown>;
  if (!hasOnlyKeys(val, MANUAL_VALIDATION_KEYS)) return false;
  if (
    val.valid !== true ||
    val.error !== null ||
    !isNonNegInt(val.hard_violations) ||
    !isNonNegInt(val.total_soft_penalty) ||
    !Array.isArray(val.conflicts) ||
    !val.conflicts.every(isValidConflict)
  ) {
    return false;
  }
  if (val.assigned_guests !== undefined && val.assigned_guests !== seenGuests.size) return false;
  if (val.tables_used !== undefined && val.tables_used !== tablesUsed) return false;

  return true;
}

function validateInputStructure(
  inpRaw: unknown,
  requireGuestsForCanonical: boolean,
): { ok: true; tableMap: Map<string, ParsedTableMeta>; guestMap: Map<string, ParsedGuestMeta>; eventId: string } | { ok: false } {
  if (!inpRaw || typeof inpRaw !== 'object' || Array.isArray(inpRaw)) return { ok: false };
  const inp = inpRaw as Record<string, unknown>;
  if (!hasOnlyKeys(inp, INPUT_KEYS)) return { ok: false };
  if (
    inp.schema_version !== DRAFT_SCHEMA_VERSION ||
    !isValidEvent(inp.event) ||
    !Array.isArray(inp.tables) ||
    inp.tables.length < 1 ||
    inp.tables.length > MAX_TABLES ||
    !inp.tables.every(isValidTable)
  ) {
    return { ok: false };
  }

  const tableMap = new Map<string, ParsedTableMeta>();
  const tableIds = new Set<string>();
  for (const tbl of inp.tables) {
    if (tableMap.has(tbl.table_id)) return { ok: false };
    tableMap.set(tbl.table_id, tbl);
    tableIds.add(tbl.table_id);
  }

  if (!Array.isArray(inp.guests) || inp.guests.length > MAX_GUESTS) return { ok: false };
  if (requireGuestsForCanonical && inp.guests.length < 1) return { ok: false };

  const guestMap = new Map<string, ParsedGuestMeta>();
  const guestIds = new Set<string>();
  for (const g of inp.guests) {
    if (!isValidGuest(g, tableIds)) return { ok: false };
    const gObj = g as Record<string, unknown>;
    const gid = gObj.guest_id as string;
    if (guestMap.has(gid)) return { ok: false };
    const seats = typeof gObj.seats_required === 'number' ? gObj.seats_required : 1;
    guestMap.set(gid, { guest_id: gid, seats_required: seats });
    guestIds.add(gid);
  }

  if (!isValidConstraints(inp.constraints, guestIds)) return { ok: false };
  return { ok: true, tableMap, guestMap, eventId: inp.event.event_id };
}

/** Distinguish complete canonical solver inputs (guests >= 1) from incomplete 0-guest browser drafts. */
export function isCanonicalSolverInput(input: unknown): input is ShaadiSeatingInput {
  return validateInputStructure(input, true).ok;
}

export function parseStudioDraft(raw: string | null): PersistedStudioState | null {
  if (!raw) return null;
  try {
    const parsedRaw = JSON.parse(raw) as unknown;
    if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) return null;
    const parsed = parsedRaw as Record<string, unknown>;
    if (!hasOnlyKeys(parsed, ENVELOPE_KEYS)) return null;

    if (
      parsed.version !== DRAFT_SCHEMA_VERSION ||
      typeof parsed.savedAt !== 'string' ||
      parsed.savedAt.trim().length === 0 ||
      !Number.isFinite(Date.parse(parsed.savedAt)) ||
      typeof parsed.isDemoMode !== 'boolean' ||
      (parsed.demoLabel !== null && typeof parsed.demoLabel !== 'string')
    ) {
      return null;
    }

    const hasOutput = parsed.output !== null;
    const inputCheck = validateInputStructure(parsed.input, hasOutput);
    if (!inputCheck.ok) return null;

    if (!isValidOutput(parsed.output, inputCheck.eventId, inputCheck.tableMap, inputCheck.guestMap)) {
      return null;
    }

    if (
      !isValidManualEdit(
        parsed.manualEdit ?? null,
        parsed.output,
        inputCheck.tableMap,
        inputCheck.guestMap,
      )
    ) {
      return null;
    }

    return {
      version: DRAFT_SCHEMA_VERSION,
      savedAt: parsed.savedAt,
      input: parsed.input as ShaadiSeatingInput,
      output: parsed.output as ShaadiSeatingOutput | null,
      manualEdit: (parsed.manualEdit as ManualEditState | null | undefined) ?? null,
      isDemoMode: parsed.isDemoMode,
      demoLabel: parsed.demoLabel,
    };
  } catch {
    return null;
  }
}

export function loadStudioDraft(): PersistedStudioState | null {
  try {
    return parseStudioDraft(window.localStorage.getItem(DRAFT_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveStudioDraft(
  input: ShaadiSeatingInput,
  output: ShaadiSeatingOutput | null,
  isDemoMode: boolean,
  demoLabel: string | null,
  storageImpl?: Pick<Storage, 'setItem'>,
  manualEdit: ManualEditState | null = null,
): SaveDraftResult {
  const savedAt = new Date().toISOString();
  try {
    const target = storageImpl ?? window.localStorage;
    const payload: PersistedStudioState = {
      version: DRAFT_SCHEMA_VERSION,
      savedAt,
      input,
      output,
      manualEdit,
      isDemoMode,
      demoLabel,
    };
    target.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return { ok: true, savedAt };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to write local draft.',
    };
  }
}

export function clearStudioDraft(storageImpl?: Pick<Storage, 'removeItem'>): ClearDraftResult {
  try {
    const target = storageImpl ?? window.localStorage;
    target.removeItem(DRAFT_STORAGE_KEY);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to remove browser-local draft.',
    };
  }
}
