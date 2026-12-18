import type { ShaadiSeatingInput, ShaadiSeatingOutput } from '../types/seating';

export const DRAFT_STORAGE_KEY = 'shaadi_seating_studio_v1';
export const DRAFT_SCHEMA_VERSION = '1.0.0';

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

const VALID_ZONES = new Set(['stage_front', 'main_hall', 'exit_near', 'quiet_corner']);
const VALID_SIDES = new Set(['bride', 'groom', 'mutual']);
const VALID_AGE_GROUPS = new Set(['child', 'adult', 'elder']);
const VALID_DIETARY = new Set(['veg', 'jain', 'non_veg', 'vegan']);
const VALID_STATUSES = new Set(['OPTIMAL', 'FEASIBLE', 'INFEASIBLE', 'UNKNOWN', 'INVALID_INPUT']);
const VALID_CONFLICT_SEVERITIES = new Set(['hard', 'soft']);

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

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isPosInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1;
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

function isValidEvent(evt: unknown): boolean {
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
  if (obj.random_seed !== undefined && !isNonNegInt(obj.random_seed)) return false;
  if (obj.num_workers !== undefined && !isPosInt(obj.num_workers)) return false;
  if (obj.allow_relaxation !== undefined && typeof obj.allow_relaxation !== 'boolean') return false;
  return true;
}

function isValidTable(t: unknown): boolean {
  if (!t || typeof t !== 'object') return false;
  const obj = t as Record<string, unknown>;
  return (
    isNonEmptyString(obj.table_id) &&
    isNonEmptyString(obj.name) &&
    isPosInt(obj.capacity) &&
    typeof obj.zone === 'string' &&
    VALID_ZONES.has(obj.zone) &&
    typeof obj.wheelchair_accessible === 'boolean'
  );
}

function isValidGuest(g: unknown): boolean {
  if (!g || typeof g !== 'object') return false;
  const obj = g as Record<string, unknown>;
  if (
    !isNonEmptyString(obj.guest_id) ||
    !isNonEmptyString(obj.name) ||
    typeof obj.family_group !== 'string' ||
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
  if (obj.seats_required !== undefined && !isPosInt(obj.seats_required)) return false;
  if (obj.party_id !== undefined && obj.party_id !== null && !isNonEmptyString(obj.party_id)) return false;
  if (obj.pinned_table_id !== undefined && obj.pinned_table_id !== null && !isNonEmptyString(obj.pinned_table_id)) {
    return false;
  }
  return true;
}

function isValidPairConstraint(c: unknown, allowWeight: boolean): boolean {
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
  if (!isNonEmptyString(obj.constraint_id) || !isNonEmptyString(obj.guest_a) || !isNonEmptyString(obj.guest_b)) {
    return false;
  }
  if (obj.weight !== undefined) {
    if (!allowWeight || !isNonNegFinite(obj.weight)) return false;
  }
  return true;
}

function isValidZonePreference(c: unknown, isHard: boolean): boolean {
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
  if (!isNonEmptyString(obj.constraint_id) || !isNonEmptyString(obj.guest_id)) return false;
  if (
    !Array.isArray(obj.preferred_zones) ||
    obj.preferred_zones.length === 0 ||
    !obj.preferred_zones.every((z) => typeof z === 'string' && VALID_ZONES.has(z))
  ) {
    return false;
  }
  if (isHard) {
    if (obj.relaxable !== undefined && typeof obj.relaxable !== 'boolean') return false;
  } else if (obj.weight !== undefined && !isNonNegFinite(obj.weight)) {
    return false;
  }
  return true;
}

function isValidConstraints(c: unknown): boolean {
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
  if (
    !Array.isArray(obj.must_together) ||
    !obj.must_together.every((item) => isValidPairConstraint(item, false)) ||
    !Array.isArray(obj.must_separate) ||
    !obj.must_separate.every((item) => isValidPairConstraint(item, false)) ||
    !Array.isArray(obj.keep_together) ||
    !obj.keep_together.every((item) => isValidPairConstraint(item, true)) ||
    !Array.isArray(obj.avoid_together) ||
    !obj.avoid_together.every((item) => isValidPairConstraint(item, true)) ||
    !Array.isArray(obj.hard_zone_preferences) ||
    !obj.hard_zone_preferences.every((item) => isValidZonePreference(item, true)) ||
    !Array.isArray(obj.soft_zone_preferences) ||
    !obj.soft_zone_preferences.every((item) => isValidZonePreference(item, false))
  ) {
    return false;
  }

  if (!obj.soft_weights || typeof obj.soft_weights !== 'object') return false;
  const weights = obj.soft_weights as Record<string, unknown>;
  for (const key of SOFT_WEIGHT_KEYS) {
    if (!isNonNegFinite(weights[key])) return false;
  }
  if (weights.table_balance !== 0) return false;

  return true;
}

function isValidMetrics(m: unknown): boolean {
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

function isValidAssignment(a: unknown): boolean {
  if (!a || typeof a !== 'object') return false;
  const obj = a as Record<string, unknown>;
  return (
    isNonEmptyString(obj.table_id) &&
    isNonEmptyString(obj.table_name) &&
    typeof obj.zone === 'string' &&
    VALID_ZONES.has(obj.zone) &&
    isPosInt(obj.capacity) &&
    isNonNegInt(obj.seats_used) &&
    isStringArray(obj.guest_ids, true)
  );
}

function isValidConflict(c: unknown): boolean {
  if (!c || typeof c !== 'object') return false;
  const obj = c as Record<string, unknown>;
  return (
    isNonEmptyString(obj.conflict_id) &&
    isStringArray(obj.constraint_ids, true) &&
    typeof obj.severity === 'string' &&
    VALID_CONFLICT_SEVERITIES.has(obj.severity) &&
    isNonEmptyString(obj.category) &&
    typeof obj.description === 'string' &&
    isStringArray(obj.involved_guest_ids, true) &&
    (obj.suggested_relaxation === null || typeof obj.suggested_relaxation === 'string')
  );
}

function isValidWarning(w: unknown): boolean {
  if (!w || typeof w !== 'object') return false;
  const obj = w as Record<string, unknown>;
  return (
    isNonEmptyString(obj.code) &&
    typeof obj.message === 'string' &&
    isStringArray(obj.constraint_ids) &&
    isStringArray(obj.guest_ids)
  );
}

function isValidOutput(o: unknown): boolean {
  if (o === null || o === undefined) return true;
  if (typeof o !== 'object') return false;
  const obj = o as Record<string, unknown>;
  return (
    obj.schema_version === DRAFT_SCHEMA_VERSION &&
    isNonEmptyString(obj.event_id) &&
    typeof obj.status === 'string' &&
    VALID_STATUSES.has(obj.status) &&
    typeof obj.relaxation_applied === 'boolean' &&
    isNonNegFinite(obj.solve_time_ms) &&
    (obj.objective === null || isNonNegInt(obj.objective)) &&
    (obj.best_bound === null || isNonNegFinite(obj.best_bound)) &&
    isValidMetrics(obj.metrics) &&
    Array.isArray(obj.assignments) &&
    obj.assignments.every(isValidAssignment) &&
    Array.isArray(obj.conflicts) &&
    obj.conflicts.every(isValidConflict) &&
    Array.isArray(obj.warnings) &&
    obj.warnings.every(isValidWarning)
  );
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
      inp.tables.length === 0 ||
      !inp.tables.every(isValidTable) ||
      !Array.isArray(inp.guests) ||
      !inp.guests.every(isValidGuest) ||
      !isValidConstraints(inp.constraints) ||
      !isValidOutput(parsed.output ?? null)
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
