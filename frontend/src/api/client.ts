import type {
  ManualValidationResult,
  ShaadiSeatingInput,
  ShaadiSeatingOutput,
  TableAssignment,
} from '../types/seating';

const API_BASE = ((import.meta as { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

const RATE_LIMIT_MESSAGE =
  'The solver is currently busy handling other requests (HTTP 429). Please wait a few seconds and try again.';

export interface FetchRetryOptions {
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
  maxRetryAfterMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
}

export const SOLVE_RETRY_OPTIONS: Readonly<
  Pick<FetchRetryOptions, 'maxRetries' | 'baseDelayMs' | 'maxDelayMs' | 'jitterMs' | 'maxRetryAfterMs'>
> = {
  maxRetries: 2,
  baseDelayMs: 4200,
  maxDelayMs: 5200,
  jitterMs: 600,
  maxRetryAfterMs: 6000,
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(
  headerValue: string | null,
  fallbackMs: number,
  maxRetryAfterMs: number,
): number {
  if (!headerValue) return fallbackMs;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, maxRetryAfterMs);
  }
  return fallbackMs;
}

export async function fetchWithRateLimitRetry(
  url: string,
  init?: RequestInit,
  options: FetchRetryOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 800;
  const maxDelayMs = options.maxDelayMs ?? 3000;
  const jitterMs = options.jitterMs ?? 0;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 3000;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const randomImpl = options.randomImpl ?? Math.random;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const res = await fetchImpl(url, init);
    if (res.status !== 429) {
      return res;
    }
    if (attempt === maxRetries) {
      throw new Error(RATE_LIMIT_MESSAGE);
    }
    const backoffMs = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
    const jitter = jitterMs > 0 ? Math.round(randomImpl() * jitterMs) : 0;
    const computedDelayMs = Math.min(backoffMs + jitter, maxDelayMs + jitterMs);
    const delayMs = parseRetryAfterMs(
      res.headers?.get?.('Retry-After') ?? null,
      computedDelayMs,
      maxRetryAfterMs,
    );
    await sleepImpl(delayMs);
  }

  throw new Error(RATE_LIMIT_MESSAGE);
}

export interface HealthResponse {
  status: string;
  max_solve_seconds_cap?: number;
  environment?: 'local' | 'production';
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetchWithRateLimitRetry(`${API_BASE}/api/health`, undefined, { maxRetries: 1 });
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return res.json();
}

export async function fetchSampleEvent(guests = 10): Promise<ShaadiSeatingInput> {
  const res = await fetchWithRateLimitRetry(`${API_BASE}/api/sample?guests=${guests}`);
  if (!res.ok) {
    throw new Error(`Failed to load sample (${res.status})`);
  }
  return res.json();
}

export async function solveSeating(payload: ShaadiSeatingInput): Promise<ShaadiSeatingOutput> {
  const res = await fetchWithRateLimitRetry(
    `${API_BASE}/api/solve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    SOLVE_RETRY_OPTIONS,
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Solver API error (${res.status}): ${text}`);
  }
  return res.json();
}

export async function validateManualAssignment(
  input: ShaadiSeatingInput,
  assignments: TableAssignment[],
): Promise<ManualValidationResult> {
  const res = await fetchWithRateLimitRetry(`${API_BASE}/api/validate-assignment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, assignments }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Validation API error (${res.status}): ${text}`);
  }
  return res.json();
}
