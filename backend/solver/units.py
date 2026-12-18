"""Transitive merging of guests into atomic solver units via Union-Find."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class SolverUnit:
    """Atomic unit of one or more guests that must sit at the exact same table."""

    unit_id: str
    guest_ids: tuple[str, ...]
    seats_required: int
    wheelchair_required: bool
    families: frozenset[str]
    diets: frozenset[str]
    pinned_table_id: str | None


class _UnionFind:
    """Disjoint-set data structure with deterministic root selection."""

    def __init__(self, items: list[str]) -> None:
        self.parent = {x: x for x in items}

    def find(self, x: str) -> str:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return
        if ra < rb:
            self.parent[rb] = ra
        else:
            self.parent[ra] = rb


def build_solver_units(
    guests: list[dict[str, Any]],
    must_together: list[dict[str, Any]],
) -> tuple[list[SolverUnit], dict[str, int], list[dict[str, Any]]]:
    """Merge guests by party_id and must_together constraints into SolverUnits.

    Returns (units, guest_to_unit_idx, pin_conflicts).
    """
    guest_by_id = {g["guest_id"]: g for g in guests}
    uf = _UnionFind([g["guest_id"] for g in guests])

    # Merge by non-null party_id
    party_anchors: dict[str, str] = {}
    for g in guests:
        pid = g.get("party_id")
        if pid is not None:
            if pid in party_anchors:
                uf.union(party_anchors[pid], g["guest_id"])
            else:
                party_anchors[pid] = g["guest_id"]

    # Merge by must_together
    for c in must_together:
        uf.union(c["guest_a"], c["guest_b"])

    # Group guests by component root in deterministic input order
    groups: dict[str, list[dict[str, Any]]] = {}
    for g in guests:
        root = uf.find(g["guest_id"])
        groups.setdefault(root, []).append(g)

    units: list[SolverUnit] = []
    guest_to_unit_idx: dict[str, int] = {}
    pin_conflicts: list[dict[str, Any]] = []

    for idx, (root, members) in enumerate(groups.items()):
        member_ids = tuple(m["guest_id"] for m in members)
        pins = {m["pinned_table_id"] for m in members if m.get("pinned_table_id") is not None}
        if len(pins) > 1:
            pin_conflicts.append(
                {
                    "conflict_id": f"pin_contradiction_{root}",
                    "constraint_ids": [],
                    "severity": "hard",
                    "category": "PIN_CONTRADICTION",
                    "description": (
                        f"Merged unit containing guests {list(member_ids)} has contradictory "
                        f"pinned tables: {sorted(pins)}."
                    ),
                    "involved_guest_ids": list(member_ids),
                    "suggested_relaxation": None,
                }
            )
            pinned_table = None
        else:
            pinned_table = next(iter(pins), None)

        unit = SolverUnit(
            unit_id=f"U_{idx}",
            guest_ids=member_ids,
            seats_required=sum(m["seats_required"] for m in members),
            wheelchair_required=any(m["wheelchair_required"] for m in members),
            families=frozenset(m["family_group"] for m in members),
            diets=frozenset(m.get("dietary") or "veg" for m in members),
            pinned_table_id=pinned_table,
        )
        units.append(unit)
        for gid in member_ids:
            guest_to_unit_idx[gid] = idx

    return units, guest_to_unit_idx, pin_conflicts
