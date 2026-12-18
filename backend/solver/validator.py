"""Independent assignment validator and metric recomputer."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from backend.solver.objective import ELDER_ZONE_COSTS, VIP_ZONE_COSTS
from backend.solver.preflight import PreflightResult


@dataclass
class ValidationMetrics:
    """Independently recomputed metrics and relaxation conflicts for an assignment."""

    assigned_guests: int
    tables_used: int
    hard_violations: int
    total_soft_penalty: int
    conflicts: list[dict[str, Any]]


def validate_and_score_assignment(
    data: dict[str, Any],
    preflight: PreflightResult,
    assignments: list[dict[str, Any]],
    enforce_non_relaxable: bool = True,
) -> ValidationMetrics:
    """Independently validate an assignment and recompute all hard/soft metrics."""
    tables = data["tables"]
    guests = data["guests"]
    constraints = data["constraints"]
    sw = constraints["soft_weights"]

    table_by_id = {t["table_id"]: t for t in tables}
    guest_by_id = {g["guest_id"]: g for g in guests}

    # Verify all tables present once
    if [a["table_id"] for a in assignments] != [t["table_id"] for t in tables]:
        seen_t = {a["table_id"] for a in assignments}
        if seen_t != set(table_by_id) or len(assignments) != len(tables):
            raise RuntimeError("Assignments do not list every input table exactly once.")

    guest_to_table: dict[str, str] = {}
    tables_used = 0
    for a in assignments:
        tid = a["table_id"]
        if tid not in table_by_id:
            raise RuntimeError(f"Unknown table_id '{tid}' in assignment.")
        tbl = table_by_id[tid]
        if a["table_name"] != tbl["name"]:
            raise RuntimeError(f"Table '{tid}' table_name='{a['table_name']}' != '{tbl['name']}'.")
        if a["zone"] != tbl["zone"]:
            raise RuntimeError(f"Table '{tid}' zone='{a['zone']}' != '{tbl['zone']}'.")
        if a["capacity"] != tbl["capacity"]:
            raise RuntimeError(f"Table '{tid}' capacity={a['capacity']} != {tbl['capacity']}.")
        gids = a["guest_ids"]
        if gids:
            tables_used += 1
        computed_seats = 0
        for gid in gids:
            if gid in guest_to_table:
                raise RuntimeError(f"Guest '{gid}' assigned to multiple tables.")
            if gid not in guest_by_id:
                raise RuntimeError(f"Unknown guest '{gid}' in assignment.")
            guest_to_table[gid] = tid
            computed_seats += guest_by_id[gid].get("seats_required", 1)
        if a["seats_used"] != computed_seats:
            raise RuntimeError(f"Table '{tid}' seats_used={a['seats_used']} != {computed_seats}.")
        if computed_seats > tbl["capacity"]:
            raise RuntimeError(f"Table '{tid}' exceeds capacity ({computed_seats} > {tbl['capacity']}).")

    if set(guest_to_table) != set(guest_by_id):
        missing = sorted(set(guest_by_id) - set(guest_to_table))
        raise RuntimeError(f"Unassigned guests in assignment: {missing}")

    # Non-relaxable hard checks: accessibility, pins, and unit integrity
    for u in preflight.units:
        unit_tables = {guest_to_table[gid] for gid in u.guest_ids}
        if len(unit_tables) != 1:
            raise RuntimeError(f"Merged unit {u.unit_id} split across tables {unit_tables}.")
        tid = next(iter(unit_tables))
        tbl = table_by_id[tid]
        if u.wheelchair_required and not tbl["wheelchair_accessible"]:
            raise RuntimeError(f"Step-free unit {u.unit_id} assigned to non-accessible table '{tid}'.")
        if u.pinned_table_id is not None and tid != u.pinned_table_id:
            raise RuntimeError(f"Pinned unit {u.unit_id} assigned to '{tid}' instead of '{u.pinned_table_id}'.")

    # Hard constraint violations (per constraint_id)
    conflicts: list[dict[str, Any]] = []
    hard_violations = 0

    for c in constraints["must_separate"]:
        ga, gb, cid = c["guest_a"], c["guest_b"], c["constraint_id"]
        if guest_to_table[ga] == guest_to_table[gb]:
            hard_violations += 1
            conflicts.append(
                {
                    "conflict_id": f"relaxed_{cid}",
                    "constraint_ids": [cid],
                    "severity": "hard",
                    "category": "RELAXED_CONSTRAINT",
                    "description": f"Relaxed must_separate '{cid}': '{ga}' and '{gb}' share table '{guest_to_table[ga]}'.",
                    "involved_guest_ids": [ga, gb],
                    "suggested_relaxation": f"Allow '{ga}' and '{gb}' at the same table or add table capacity.",
                }
            )

    for c in constraints["hard_zone_preferences"]:
        gid, cid = c["guest_id"], c["constraint_id"]
        tid = guest_to_table[gid]
        zone = table_by_id[tid]["zone"]
        if zone not in c["preferred_zones"]:
            if enforce_non_relaxable and not c["relaxable"]:
                raise RuntimeError(f"Non-relaxable hard_zone_preference '{cid}' violated for '{gid}'.")
            hard_violations += 1
            conflicts.append(
                {
                    "conflict_id": f"relaxed_{cid}",
                    "constraint_ids": [cid],
                    "severity": "hard",
                    "category": "RELAXED_CONSTRAINT",
                    "description": f"Relaxed hard_zone_preference '{cid}': '{gid}' placed in '{zone}' instead of {c['preferred_zones']}.",
                    "involved_guest_ids": [gid],
                    "suggested_relaxation": f"Convert '{cid}' to a soft zone preference.",
                }
            )

    # Recompute S1-S6 soft penalty independently
    soft_penalty = 0

    # S1. Family cohesion (merged-unit level)
    w_fam = sw["family_cohesion"]
    if w_fam > 0:
        fam_tables: dict[str, set[str]] = {}
        fam_unit_counts: dict[str, int] = {}
        for u in preflight.units:
            tid = guest_to_table[u.guest_ids[0]]
            for fam in u.families:
                fam_unit_counts[fam] = fam_unit_counts.get(fam, 0) + 1
                fam_tables.setdefault(fam, set()).add(tid)
        for fam, count in fam_unit_counts.items():
            if count >= 2:
                soft_penalty += w_fam * (len(fam_tables[fam]) - 1)

    # S2. VIP & S3. Elder
    w_vip = sw["vip_stage_proximity"]
    w_eld = sw["elder_preference"]
    for g in guests:
        zone = table_by_id[guest_to_table[g["guest_id"]]]["zone"]
        if w_vip > 0 and g["vip"]:
            soft_penalty += w_vip * VIP_ZONE_COSTS[zone]
        if w_eld > 0 and g["age_group"] == "elder":
            soft_penalty += w_eld * ELDER_ZONE_COSTS[zone]

    # S4. Mixed-table dietary penalty
    w_diet = sw["dietary_grouping"]
    present_diets = {g.get("dietary") or "veg" for g in guests}
    if w_diet > 0 and len(present_diets) >= 2:
        for a in assignments:
            if not a["guest_ids"]:
                continue
            diets_at_table = {guest_by_id[gid].get("dietary") or "veg" for gid in a["guest_ids"]}
            soft_penalty += w_diet * (len(diets_at_table) - 1)

    # S5. Pairwise keep_together & avoid_together + in-unit constant
    unit_table = {u_idx: guest_to_table[u.guest_ids[0]] for u_idx, u in enumerate(preflight.units)}
    for kp in preflight.keep_pairs:
        if unit_table[kp.unit_a] != unit_table[kp.unit_b]:
            soft_penalty += kp.weight
    for ap in preflight.avoid_pairs:
        if unit_table[ap.unit_a] == unit_table[ap.unit_b]:
            soft_penalty += ap.weight
    soft_penalty += preflight.in_unit_avoid_constant

    # S6. Soft zone preferences
    for c in constraints["soft_zone_preferences"]:
        w = c["weight"]
        if w > 0:
            zone = table_by_id[guest_to_table[c["guest_id"]]]["zone"]
            if zone not in c["preferred_zones"]:
                soft_penalty += w

    return ValidationMetrics(
        assigned_guests=len(guest_to_table),
        tables_used=tables_used,
        hard_violations=hard_violations,
        total_soft_penalty=soft_penalty,
        conflicts=conflicts,
    )


def verify_objective_semantics(
    status: str,
    relaxation_applied: bool,
    raw_objective: int,
    big_m: int,
    hard_violations: int,
    total_soft_penalty: int,
) -> None:
    """Assert documented objective-to-metric equalities (OPTIMAL) and inequalities (FEASIBLE)."""
    expected = total_soft_penalty + (big_m * hard_violations if relaxation_applied else 0)
    if status == "OPTIMAL":
        if raw_objective != expected:
            raise RuntimeError(
                f"OPTIMAL objective mismatch: raw_objective={raw_objective} != expected={expected}"
            )
    elif status == "FEASIBLE":
        if raw_objective < expected:
            raise RuntimeError(
                f"FEASIBLE objective mismatch: raw_objective={raw_objective} < expected={expected}"
            )
