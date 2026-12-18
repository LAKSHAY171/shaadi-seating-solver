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

function isValidTable(t: unknown): boolean {
  if (!t || typeof t !== 'object') return false;
  const obj = t as Record<string, unknown>;
  return (
    typeof obj.table_id === 'string' &&
    obj.table_id.length > 0 &&
    typeof obj.name === 'string' &&
    typeof obj.capacity === 'number' &&
    Number.isInteger(obj.capacity) &&
    obj.capacity >= 1 &&
    typeof obj.zone === 'string' &&
    typeof obj.wheelchair_accessible === 'boolean'
  );
}

function isValidGuest(g: unknown): boolean {
  if (!g || typeof g !== 'object') return false;
  const obj = g as Record<string, unknown>;
  return (
    typeof obj.guest_id === 'string' &&
    obj.guest_id.length > 0 &&
    typeof obj.name === 'string' &&
    typeof obj.family_group === 'string' &&
    typeof obj.side === 'string'
  );
}

function isValidOutput(o: unknown): boolean {
  if (o === null || o === undefined) return true;
  if (typeof o !== 'object') return false;
  const obj = o as Record<string, unknown>;
  return (
    typeof obj.status === 'string' &&
    typeof obj.relaxation_applied === 'boolean' &&
    typeof obj.solve_time_ms === 'number' &&
    Boolean(obj.metrics && typeof obj.metrics === 'object') &&
    Array.isArray(obj.assignments) &&
    Array.isArray(obj.conflicts) &&
    Array.isArray(obj.warnings)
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
    const evt = inp.event as Record<string, unknown> | undefined;
    if (
      !evt ||
      typeof evt !== 'object' ||
      typeof evt.event_id !== 'string' ||
      typeof evt.name !== 'string' ||
      !Array.isArray(inp.tables) ||
      !inp.tables.every(isValidTable) ||
      !Array.isArray(inp.guests) ||
      !inp.guests.every(isValidGuest) ||
      !inp.constraints ||
      typeof inp.constraints !== 'object' ||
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

export function clearStudioDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
