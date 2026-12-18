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

export function parseStudioDraft(raw: string | null): PersistedStudioState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedStudioState>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== DRAFT_SCHEMA_VERSION ||
      !parsed.input ||
      typeof parsed.input !== 'object' ||
      !parsed.input.event ||
      typeof parsed.input.event.name !== 'string' ||
      !Array.isArray(parsed.input.tables) ||
      !Array.isArray(parsed.input.guests) ||
      !parsed.input.constraints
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
): void {
  try {
    const payload: PersistedStudioState = {
      version: DRAFT_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      input,
      output,
      isDemoMode,
      demoLabel,
    };
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearStudioDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
