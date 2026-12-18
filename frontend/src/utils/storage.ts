import type { ShaadiSeatingInput, ShaadiSeatingOutput } from '../types/seating';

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

function isValidEvent(evt: unknown): evt is { event_id: string; name: string } {
  if (!evt || typeof evt !== 'object') return false;
  const obj = evt as Record<string, unknown>;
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

function isValidTable(t: unknown): t is { table_id: string; capacity: number } {
  if (!t || typeof t !== 'object') return false;
  const obj = t as Record<string, unknown>;
  return (
    isNonEmptyString(obj.table_id) &&
    isNonEmptyString(obj.name) &&
    isIntInRange(obj.capacity, 1, MAX_TABLE_CAPACITY) &&
    typeof obj.zone === 'string' &&
    VALID_ZONES.has(obj.zone) &&
    typeof obj.wheelchair_accessible === 'boolean'
  );
}

function isValidGuest(g: unknown, tableIds: Set<string>): g is { guest_id: string } {
  if (!g || typeof g !== 'object') return false;
  const obj = g as Record<string, unknown>;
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
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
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
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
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
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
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

  if (!obj.soft_weights || typeof obj.soft_weights !== 'object') return false;
  const weights = obj.soft_weights as Record<string, unknown>;
  for (const key of SOFT_WEIGHT_KEYS) {
    if (!isIntInRange(weights[key], 0, MAX_WEIGHT)) return false;
  }
  if (weights.table_balance !== 0) return false;

  return true;
}

function isValidMetrics(m: unknown): m is Record<string, number | null> {
  if (!m || typeof m !== 'object') return false;
  const obj = m as Record<string, unknown>;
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
  tableIds: Set<string>,
  guestIds: Set<string>,
  seenTables: Set<string>,
): boolean {
  if (!a || typeof a !== 'object') return false;
  const obj = a as Record<string, unknown>;
  if (
    !isNonEmptyString(obj.table_id) ||
    !tableIds.has(obj.table_id) ||
    seenTables.has(obj.table_id)
  ) {
    return false;
  }
  seenTables.add(obj.table_id);
  if (
    !isNonEmptyString(obj.table_name) ||
    typeof obj.zone !== 'string' ||
    !VALID_ZONES.has(obj.zone) ||
    !isIntInRange(obj.capacity, 1, MAX_TABLE_CAPACITY) ||
    !isNonNegInt(obj.seats_used) ||
    !isStringArray(obj.guest_ids, true) ||
    !obj.guest_ids.every((gid) => guestIds.has(gid))
  ) {
    return false;
  }
  return true;
}

function isValidConflict(c: unknown): boolean {
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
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
  if (!w || typeof w !== 'object') return false;
  const obj = w as Record<string, unknown>;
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
  tableIds: Set<string>,
  guestIds: Set<string>,
): boolean {
  if (o === null || o === undefined) return true;
  if (typeof o !== 'object') return false;
  const obj = o as Record<string, unknown>;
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

  const seenAssignedTables = new Set<string>();
  if (!obj.assignments.every((a) => isValidAssignment(a, tableIds, guestIds, seenAssignedTables))) {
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
  } else {
    // OPTIMAL or FEASIBLE
    if (
      obj.assignments.length < 1 ||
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
  }

  return true;
}

export function parseStudioDraft(raw: string | null): PersistedStudioState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedStudioState>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== DRAFT_SCHEMA_VERSION ||
      !parsed.input ||
      typeof parsed.input !== 'object'
    ) {
      return null;
    }

    const inp = parsed.input as unknown as Record<string, unknown>;
    if (
      inp.schema_version !== DRAFT_SCHEMA_VERSION ||
      !isValidEvent(inp.event) ||
      !Array.isArray(inp.tables) ||
      inp.tables.length < 1 ||
      inp.tables.length > MAX_TABLES ||
      !inp.tables.every(isValidTable)
    ) {
      return null;
    }

    const tableIds = new Set<string>();
    for (const tbl of inp.tables) {
      if (tableIds.has(tbl.table_id)) return null;
      tableIds.add(tbl.table_id);
    }

    if (!Array.isArray(inp.guests) || inp.guests.length > MAX_GUESTS) {
      return null;
    }
    if (parsed.output !== null && parsed.output !== undefined && inp.guests.length < 1) {
      return null;
    }

    const guestIds = new Set<string>();
    for (const g of inp.guests) {
      if (!isValidGuest(g, tableIds)) return null;
      if (guestIds.has(g.guest_id)) return null;
      guestIds.add(g.guest_id);
    }

    if (
      !isValidConstraints(inp.constraints, guestIds) ||
      !isValidOutput(parsed.output ?? null, inp.event.event_id, tableIds, guestIds)
    ) {
      return null;
    }

    return {
      version: DRAFT_SCHEMA_VERSION,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      input: parsed.input,
      output: parsed.output ?? null,
      isDemoMode: Boolean(parsed.isDemoMode),
      demoLabel: typeof parsed.demoLabel === 'string' ? parsed.demoLabel : null,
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
): SaveDraftResult {
  const savedAt = new Date().toISOString();
  try {
    const target = storageImpl ?? window.localStorage;
    const payload: PersistedStudioState = {
      version: DRAFT_SCHEMA_VERSION,
      savedAt,
      input,
      output,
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
