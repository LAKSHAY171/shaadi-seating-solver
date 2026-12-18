import type { ShaadiSeatingInput, ShaadiSeatingOutput, TableAssignment } from '../types/seating';
import { computeMergedUnits } from './units.ts';

export type MoveBuildResult =
  | { ok: true; nextAssignments: TableAssignment[] }
  | { ok: false; error: string };

/** Guard against stale async solve/validation responses when input or newer operations changed mid-flight. */
export function shouldAcceptSolveResult(requestVersion: number, currentVersion: number): boolean {
  return requestVersion === currentVersion;
}

export type AsyncOpKind = 'none' | 'solve' | 'validate';

export interface AsyncOperationCoordinator {
  begin: (kind: Exclude<AsyncOpKind, 'none'>) => number | null;
  invalidate: () => number;
  finish: (kind: Exclude<AsyncOpKind, 'none'>, token: number) => boolean;
  shouldAccept: (token: number) => boolean;
  getInFlight: () => AsyncOpKind;
  getVersion: () => number;
}

/**
 * Coordinates mutually exclusive solve and manual-validation operations while also
 * issuing monotonic tokens so any stale async completion is discarded.
 */
export function createAsyncOperationCoordinator(): AsyncOperationCoordinator {
  let version = 0;
  let inFlight: AsyncOpKind = 'none';

  return {
    begin(kind) {
      if (inFlight !== 'none') return null;
      inFlight = kind;
      version += 1;
      return version;
    },
    invalidate() {
      version += 1;
      inFlight = 'none';
      return version;
    },
    finish(kind, token) {
      if (inFlight === kind && version === token) {
        inFlight = 'none';
        return true;
      }
      return false;
    },
    shouldAccept(token) {
      return token === version;
    },
    getInFlight() {
      return inFlight;
    },
    getVersion() {
      return version;
    },
  };
}

/**
 * Build an immutable nextAssignments array for moving a guest's entire merged unit.
 * Rejects locally if source/destination tables are missing or if the unit is split/missing.
 */
export function buildMovedAssignments(
  output: ShaadiSeatingOutput,
  input: ShaadiSeatingInput,
  guestId: string,
  fromTableId: string,
  toTableId: string,
): MoveBuildResult {
  if (fromTableId === toTableId) {
    return { ok: false, error: 'Source and destination tables are identical.' };
  }

  const fromTbl = output.assignments.find((t) => t.table_id === fromTableId);
  if (!fromTbl) {
    return { ok: false, error: `Source table '${fromTableId}' not found in seating plan.` };
  }
  const toTbl = output.assignments.find((t) => t.table_id === toTableId);
  if (!toTbl) {
    return { ok: false, error: `Destination table '${toTableId}' not found in seating plan.` };
  }

  const unitMap = computeMergedUnits(input.guests, input.constraints.must_together);
  const unitInfo = unitMap.get(guestId);
  const moveIds = unitInfo ? unitInfo.guestIds : [guestId];
  const moveSet = new Set(moveIds);

  const fromSet = new Set(fromTbl.guest_ids);
  const missingFromSource = moveIds.filter((id) => !fromSet.has(id));
  if (missingFromSource.length > 0) {
    return {
      ok: false,
      error: `Cannot move unit: member(s) [${missingFromSource.join(', ')}] not assigned to source table '${fromTableId}'.`,
    };
  }

  const seatsById = new Map(input.guests.map((g) => [g.guest_id, g.seats_required ?? 1]));
  const movedSeats = moveIds.reduce((sum, id) => sum + (seatsById.get(id) ?? 1), 0);

  const nextAssignments: TableAssignment[] = output.assignments.map((tbl) => {
    if (tbl.table_id === fromTableId) {
      return {
        ...tbl,
        guest_ids: tbl.guest_ids.filter((id) => !moveSet.has(id)),
        seats_used: Math.max(0, tbl.seats_used - movedSeats),
      };
    }
    if (tbl.table_id === toTableId) {
      return {
        ...tbl,
        guest_ids: [...tbl.guest_ids, ...moveIds.filter((id) => !tbl.guest_ids.includes(id))],
        seats_used: tbl.seats_used + movedSeats,
      };
    }
    return tbl;
  });

  return { ok: true, nextAssignments };
}
