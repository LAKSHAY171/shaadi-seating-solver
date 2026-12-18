import type { ConflictItem, GuestConfig, Side, TableAssignment } from '../types/seating';

export type LensCategory = 'all' | 'vip' | 'elder' | 'step_free' | 'conflicts';

export interface LensFilterState {
  category: LensCategory;
  family: string; // '' = all families
  side: '' | Side;
  query: string;
}

export const DEFAULT_LENS: LensFilterState = {
  category: 'all',
  family: '',
  side: '',
  query: '',
};

export function isLensActive(lens: LensFilterState): boolean {
  return (
    lens.category !== 'all' ||
    lens.family !== '' ||
    lens.side !== '' ||
    lens.query.trim().length > 0
  );
}

/** Return the set of table_ids matching the active Lens filter. */
export function getMatchingTableIds(
  assignments: TableAssignment[],
  guests: GuestConfig[],
  conflicts: ConflictItem[],
  lens: LensFilterState,
): Set<string> {
  if (!isLensActive(lens)) {
    return new Set(assignments.map((a) => a.table_id));
  }

  const guestMap = new Map(guests.map((g) => [g.guest_id, g]));
  const conflictGuests = new Set(conflicts.flatMap((c) => c.involved_guest_ids));
  const q = lens.query.trim().toLowerCase();
  const matching = new Set<string>();

  for (const tbl of assignments) {
    const tableTextMatch =
      q.length > 0 &&
      (tbl.table_id.toLowerCase().includes(q) || tbl.table_name.toLowerCase().includes(q));

    if (tableTextMatch && lens.category === 'all' && !lens.family && !lens.side) {
      matching.add(tbl.table_id);
      continue;
    }

    const hasMatchingGuest = tbl.guest_ids.some((gid) => {
      const g = guestMap.get(gid);
      if (!g) return false;
      if (lens.family && g.family_group !== lens.family) return false;
      if (lens.side && g.side !== lens.side) return false;
      if (lens.category === 'vip' && !g.vip) return false;
      if (lens.category === 'elder' && g.age_group !== 'elder') return false;
      if (lens.category === 'step_free' && !g.wheelchair_required) return false;
      if (lens.category === 'conflicts' && !conflictGuests.has(gid)) return false;
      if (q) {
        const guestMatch =
          g.guest_id.toLowerCase().includes(q) ||
          g.name.toLowerCase().includes(q) ||
          g.family_group.toLowerCase().includes(q) ||
          (g.party_id ?? '').toLowerCase().includes(q);
        if (!guestMatch && !tableTextMatch) return false;
      }
      return true;
    });

    if (hasMatchingGuest) {
      matching.add(tbl.table_id);
    }
  }

  return matching;
}
