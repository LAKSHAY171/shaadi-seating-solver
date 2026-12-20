import type { SolverStatus } from '../types/seating';

export const DEFAULT_SERVER_SOLVE_CAP_SECONDS = 15;

export function getEffectiveSolveCapNotice(
  requestedSeconds: number | undefined,
  serverCapSeconds: number = DEFAULT_SERVER_SOLVE_CAP_SECONDS,
): string | null {
  const requested = requestedSeconds ?? serverCapSeconds;
  if (requested > serverCapSeconds) {
    return `Server caps runtime at ${serverCapSeconds}s`;
  }
  return null;
}

export function getSolverStatusSummary(status: SolverStatus, relaxed: boolean): string {
  if (status === 'OPTIMAL') {
    return relaxed
      ? 'OPTIMAL (Relaxed) — Proven minimum penalty for the relaxed objective; one or more relaxable hard constraints were relaxed.'
      : 'OPTIMAL — Proven global minimum soft penalty with zero hard violations.';
  }
  if (status === 'FEASIBLE') {
    return relaxed
      ? 'FEASIBLE (Relaxed) — Valid relaxed arrangement found within the time budget; optimality was not proven before the time limit.'
      : 'FEASIBLE — Valid arrangement found within the time budget; optimality was not proven before the time limit (typical for 200–400 guests under the 15s cloud cap).';
  }
  if (status === 'INFEASIBLE') {
    return 'INFEASIBLE — No valid arrangement exists under the active non-relaxable constraints.';
  }
  if (status === 'UNKNOWN') {
    return 'UNKNOWN — Time budget reached before finding a solution.';
  }
  return 'INVALID_INPUT — Structural or reference validation failed before solving.';
}
