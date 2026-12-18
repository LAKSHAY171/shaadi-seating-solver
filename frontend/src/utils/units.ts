import type { GuestConfig, PairConstraint } from '../types/seating';

export interface MergedUnitInfo {
  unitId: string;
  guestIds: string[];
  label: string;
  totalSeats: number;
}

/** Compute transitive merged units (party_id + must_together) for manual unit moves. */
export function computeMergedUnits(
  guests: GuestConfig[],
  mustTogether: PairConstraint[],
): Map<string, MergedUnitInfo> {
  const parent = new Map<string, string>();
  for (const g of guests) parent.set(g.guest_id, g.guest_id);

  const find = (x: string): string => {
    let cur = x;
    while (parent.get(cur) !== cur) {
      cur = parent.get(cur) ?? cur;
    }
    return cur;
  };

  const union = (a: string, b: string) => {
    if (!parent.has(a) || !parent.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  const partyAnchor = new Map<string, string>();
  for (const g of guests) {
    if (g.party_id) {
      const anchor = partyAnchor.get(g.party_id);
      if (anchor) union(anchor, g.guest_id);
      else partyAnchor.set(g.party_id, g.guest_id);
    }
  }
  for (const c of mustTogether) {
    union(c.guest_a, c.guest_b);
  }

  const groups = new Map<string, GuestConfig[]>();
  for (const g of guests) {
    const root = find(g.guest_id);
    const list = groups.get(root) ?? [];
    list.push(g);
    groups.set(root, list);
  }

  const byGuest = new Map<string, MergedUnitInfo>();
  let idx = 0;
  for (const [, members] of groups) {
    const partyLabel = members.find((m) => m.party_id)?.party_id;
    const info: MergedUnitInfo = {
      unitId: `U_${idx++}`,
      guestIds: members.map((m) => m.guest_id),
      label: partyLabel ?? (members.length > 1 ? `Group (${members.length})` : members[0].name),
      totalSeats: members.reduce((s, m) => s + (m.seats_required ?? 1), 0),
    };
    for (const m of members) {
      byGuest.set(m.guest_id, info);
    }
  }
  return byGuest;
}
