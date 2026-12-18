"""Preflight validation, soft-pair deduplication, big-M bound, and cheap feasibility checks."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from backend.solver.units import SolverUnit, build_solver_units

MAX_EXPLICIT_SOFT_PAIRS = 2000
MAX_TOTAL_PAIR_CONSTRAINTS = 5000
MAX_OBJECTIVE_LIMIT = 2**62
C_MAX_ZONE_COST = 2


@dataclass
class DeduplicatedSoftPair:
    """Merged-unit-level soft pair with summed weights and originating constraint IDs."""

    unit_a: int
    unit_b: int
    weight: int
    constraint_ids: tuple[str, ...]


@dataclass
class PreflightResult:
    """Validated, pre-processed problem state ready for CP-SAT modeling or early exit."""

    early_status: str | None  # "INVALID_INPUT" | "INFEASIBLE" | None
    conflicts: list[dict[str, Any]]
    warnings: list[dict[str, Any]]
    units: list[SolverUnit]
    guest_to_unit_idx: dict[str, int]
    keep_pairs: list[DeduplicatedSoftPair]
    avoid_pairs: list[DeduplicatedSoftPair]
    in_unit_avoid_constant: int
    big_m: int
    b_soft: int
    maximum_objective: int
    num_relaxable: int
    skip_strict_to_relaxed: bool


def _conflict(
    conflict_id: str,
    category: str,
    description: str,
    involved_guest_ids: list[str] | None = None,
    constraint_ids: list[str] | None = None,
    suggested_relaxation: str | None = None,
) -> dict[str, Any]:
    return {
        "conflict_id": conflict_id,
        "constraint_ids": constraint_ids or [],
        "severity": "hard",
        "category": category,
        "description": description,
        "involved_guest_ids": involved_guest_ids or [],
        "suggested_relaxation": suggested_relaxation,
    }


def _find_greedy_separation_clique(num_units: int, edges: set[tuple[int, int]]) -> list[int]:
    """Find a greedy clique in the unit-level must_separate graph (O(V^2), non-exhaustive)."""
    adj: dict[int, set[int]] = {u: set() for u in range(num_units)}
    for u, v in edges:
        adj[u].add(v)
        adj[v].add(u)

    # Order vertices by descending degree, then index
    order = sorted(range(num_units), key=lambda u: (-len(adj[u]), u))
    best_clique: list[int] = []
    for start in order:
        if len(adj[start]) + 1 <= len(best_clique):
            break
        clique = [start]
        for cand in order:
            if cand != start and all(cand in adj[member] for member in clique):
                clique.append(cand)
        if len(clique) > len(best_clique):
            best_clique = clique
    return best_clique


def run_preflight(data: dict[str, Any]) -> PreflightResult:
    """Run all structural, unit-merging, capacity, separation, and overflow preflight checks."""
    tables = data["tables"]
    guests = data["guests"]
    constraints = data["constraints"]
    soft_weights = constraints["soft_weights"]

    conflicts: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    # 1. Duplicate guest_id / table_id
    guest_ids_seen: set[str] = set()
    for g in guests:
        gid = g["guest_id"]
        if gid in guest_ids_seen:
            conflicts.append(_conflict(f"dup_guest_{gid}", "DUPLICATE_ID", f"Duplicate guest_id '{gid}'.", [gid]))
        guest_ids_seen.add(gid)

    table_ids_seen: set[str] = set()
    for t in tables:
        tid = t["table_id"]
        if tid in table_ids_seen:
            conflicts.append(_conflict(f"dup_table_{tid}", "DUPLICATE_ID", f"Duplicate table_id '{tid}'."))
        table_ids_seen.add(tid)

    # 2. Duplicate constraint_id across all constraint arrays
    c_ids_seen: set[str] = set()
    all_constraint_lists = (
        constraints["must_together"]
        + constraints["must_separate"]
        + constraints["keep_together"]
        + constraints["avoid_together"]
        + constraints["hard_zone_preferences"]
        + constraints["soft_zone_preferences"]
    )
    for c in all_constraint_lists:
        cid = c["constraint_id"]
        if cid in c_ids_seen:
            conflicts.append(
                _conflict(f"dup_constraint_{cid}", "DUPLICATE_ID", f"Duplicate constraint_id '{cid}'.", constraint_ids=[cid])
            )
        c_ids_seen.add(cid)

    # 3. Unknown references & self-pairs
    for g in guests:
        pin = g.get("pinned_table_id")
        if pin is not None and pin not in table_ids_seen:
            conflicts.append(
                _conflict(
                    f"unknown_pin_{g['guest_id']}",
                    "UNKNOWN_REFERENCE",
                    f"Guest '{g['guest_id']}' pinned to unknown table '{pin}'.",
                    [g["guest_id"]],
                )
            )

    for arr_name in ("must_together", "must_separate", "keep_together", "avoid_together"):
        for c in constraints[arr_name]:
            ga, gb, cid = c["guest_a"], c["guest_b"], c["constraint_id"]
            if ga not in guest_ids_seen:
                conflicts.append(
                    _conflict(f"unk_guest_{cid}_a", "UNKNOWN_REFERENCE", f"Unknown guest '{ga}' in {arr_name}.", [ga], [cid])
                )
            if gb not in guest_ids_seen:
                conflicts.append(
                    _conflict(f"unk_guest_{cid}_b", "UNKNOWN_REFERENCE", f"Unknown guest '{gb}' in {arr_name}.", [gb], [cid])
                )
            if ga == gb:
                conflicts.append(
                    _conflict(f"self_pair_{cid}", "SELF_PAIR", f"Self-pair on guest '{ga}' in {arr_name}.", [ga], [cid])
                )

    for arr_name in ("hard_zone_preferences", "soft_zone_preferences"):
        for c in constraints[arr_name]:
            gid, cid = c["guest_id"], c["constraint_id"]
            if gid not in guest_ids_seen:
                conflicts.append(
                    _conflict(f"unk_guest_{cid}", "UNKNOWN_REFERENCE", f"Unknown guest '{gid}' in {arr_name}.", [gid], [cid])
                )

    # 4. Pair-count limits
    n_soft_pairs = len(constraints["keep_together"]) + len(constraints["avoid_together"])
    n_total_pairs = n_soft_pairs + len(constraints["must_together"]) + len(constraints["must_separate"])
    if n_soft_pairs > MAX_EXPLICIT_SOFT_PAIRS:
        conflicts.append(
            _conflict(
                "soft_pair_limit",
                "PAIR_LIMIT_EXCEEDED",
                f"Explicit soft pairs ({n_soft_pairs}) exceed limit of {MAX_EXPLICIT_SOFT_PAIRS}.",
            )
        )
    if n_total_pairs > MAX_TOTAL_PAIR_CONSTRAINTS:
        conflicts.append(
            _conflict(
                "total_pair_limit",
                "PAIR_LIMIT_EXCEEDED",
                f"Total pair constraints ({n_total_pairs}) exceed limit of {MAX_TOTAL_PAIR_CONSTRAINTS}.",
            )
        )

    if conflicts:
        return PreflightResult(
            "INVALID_INPUT", conflicts, warnings, [], {}, [], [], 0, 0, 0, 0, 0, False
        )

    # 5. Transitive unit merging + pin contradiction checks
    units, g_to_u, pin_conflicts = build_solver_units(guests, constraints["must_together"])
    conflicts.extend(pin_conflicts)

    table_by_id = {t["table_id"]: t for t in tables}
    for u in units:
        if u.pinned_table_id is not None and u.wheelchair_required:
            tbl = table_by_id[u.pinned_table_id]
            if not tbl["wheelchair_accessible"]:
                conflicts.append(
                    _conflict(
                        f"pin_acc_{u.unit_id}",
                        "PIN_CONTRADICTION",
                        f"Step-free unit {list(u.guest_ids)} is pinned to non-accessible table '{tbl['table_id']}'.",
                        list(u.guest_ids),
                    )
                )

    # 6. must_separate inside same merged unit
    sep_unit_edges: set[tuple[int, int]] = set()
    sep_unit_cids: dict[tuple[int, int], list[str]] = {}
    for c in constraints["must_separate"]:
        ua, ub = g_to_u[c["guest_a"]], g_to_u[c["guest_b"]]
        if ua == ub:
            conflicts.append(
                _conflict(
                    f"unit_contra_{c['constraint_id']}",
                    "UNIT_CONTRADICTION",
                    f"must_separate '{c['constraint_id']}' separates guests '{c['guest_a']}' and '{c['guest_b']}' in the same merged unit.",
                    [c["guest_a"], c["guest_b"]],
                    [c["constraint_id"]],
                )
            )
        else:
            edge = (min(ua, ub), max(ua, ub))
            sep_unit_edges.add(edge)
            sep_unit_cids.setdefault(edge, []).append(c["constraint_id"])

    if conflicts:
        return PreflightResult(
            "INVALID_INPUT", conflicts, warnings, units, g_to_u, [], [], 0, 0, 0, 0, 0, False
        )

    # 7. Deduplicate soft pairs at unit level & detect in-unit constants / warnings
    def _dedupe_soft(raw_list: list[dict[str, Any]], is_avoid: bool) -> tuple[list[DeduplicatedSoftPair], int]:
        grouped: dict[tuple[int, int], tuple[int, list[str]]] = {}
        in_unit_const = 0
        for c in raw_list:
            ua, ub = g_to_u[c["guest_a"]], g_to_u[c["guest_b"]]
            w = c["weight"]
            cid = c["constraint_id"]
            if ua == ub:
                if is_avoid and w > 0:
                    in_unit_const += w
                    warnings.append(
                        {
                            "code": "AVOID_IN_UNIT",
                            "message": f"avoid_together '{cid}' applies to guests in the same merged unit; constant penalty {w} applies.",
                            "constraint_ids": [cid],
                            "guest_ids": [c["guest_a"], c["guest_b"]],
                        }
                    )
                continue
            key = (min(ua, ub), max(ua, ub))
            prev_w, prev_cids = grouped.get(key, (0, []))
            grouped[key] = (prev_w + w, prev_cids + [cid])
        result = [
            DeduplicatedSoftPair(ua, ub, w, tuple(cids))
            for (ua, ub), (w, cids) in grouped.items()
            if w > 0
        ]
        return result, in_unit_const

    keep_pairs, _ = _dedupe_soft(constraints["keep_together"], is_avoid=False)
    avoid_pairs, in_unit_avoid_constant = _dedupe_soft(constraints["avoid_together"], is_avoid=True)

    # Check keep_together + must_separate conflict & oversized keep_together warnings
    max_cap = max(t["capacity"] for t in tables)
    acc_caps = [t["capacity"] for t in tables if t["wheelchair_accessible"]]
    max_acc_cap = max(acc_caps) if acc_caps else 0

    for kp in keep_pairs:
        edge = (kp.unit_a, kp.unit_b)
        if edge in sep_unit_edges:
            warnings.append(
                {
                    "code": "KEEP_SEPARATE_CONFLICT",
                    "message": "keep_together conflicts with must_separate on the same merged units.",
                    "constraint_ids": list(kp.constraint_ids) + sep_unit_cids[edge],
                    "guest_ids": list(units[kp.unit_a].guest_ids) + list(units[kp.unit_b].guest_ids),
                }
            )
        combined_seats = units[kp.unit_a].seats_required + units[kp.unit_b].seats_required
        needs_acc = units[kp.unit_a].wheelchair_required or units[kp.unit_b].wheelchair_required
        cap_limit = max_acc_cap if needs_acc else max_cap
        if combined_seats > cap_limit:
            warnings.append(
                {
                    "code": "UNAVOIDABLE_SOFT_PENALTY",
                    "message": f"keep_together units require {combined_seats} seats, exceeding max eligible table capacity ({cap_limit}).",
                    "constraint_ids": list(kp.constraint_ids),
                    "guest_ids": list(units[kp.unit_a].guest_ids) + list(units[kp.unit_b].guest_ids),
                }
            )

    # VIP over stage_front capacity warning
    stage_front_cap = sum(t["capacity"] for t in tables if t["zone"] == "stage_front")
    vip_guests = [g for g in guests if g["vip"]]
    vip_seats = sum(g["seats_required"] for g in vip_guests)
    if soft_weights["vip_stage_proximity"] > 0 and vip_seats > stage_front_cap:
        warnings.append(
            {
                "code": "VIP_OVER_STAGE_CAPACITY",
                "message": f"VIP seat demand ({vip_seats}) exceeds stage_front capacity ({stage_front_cap}); some VIP proximity penalty is unavoidable.",
                "constraint_ids": [],
                "guest_ids": [g["guest_id"] for g in vip_guests],
            }
        )

    # 8. Compute exact big-M bound & verify < 2**62
    num_tables = len(tables)
    family_units: dict[str, set[int]] = {}
    diet_units: dict[str, set[int]] = {}
    for idx, u in enumerate(units):
        for fam in u.families:
            family_units.setdefault(fam, set()).add(idx)
        for diet in u.diets:
            diet_units.setdefault(diet, set()).add(idx)

    b_fam = soft_weights["family_cohesion"] * sum(
        min(len(uset), num_tables) - 1 for uset in family_units.values() if len(uset) >= 2
    )
    b_vip = soft_weights["vip_stage_proximity"] * C_MAX_ZONE_COST * len(vip_guests)
    n_elders = sum(1 for g in guests if g["age_group"] == "elder")
    b_eld = soft_weights["elder_preference"] * C_MAX_ZONE_COST * n_elders
    d_present = len(diet_units)
    b_diet = (
        soft_weights["dietary_grouping"] * num_tables * (d_present - 1)
        if d_present >= 2 and soft_weights["dietary_grouping"] > 0
        else 0
    )
    b_keep = sum(kp.weight for kp in keep_pairs)
    b_avoid = sum(ap.weight for ap in avoid_pairs) + in_unit_avoid_constant
    b_zone = sum(c["weight"] for c in constraints["soft_zone_preferences"] if c["weight"] > 0)
    b_bal = 0

    b_soft = b_fam + b_vip + b_eld + b_diet + b_keep + b_avoid + b_zone + b_bal
    big_m = 1 + b_soft
    num_relaxable = len(constraints["must_separate"]) + sum(
        1 for c in constraints["hard_zone_preferences"] if c["relaxable"]
    )
    maximum_objective = big_m * num_relaxable + b_soft

    if maximum_objective >= MAX_OBJECTIVE_LIMIT:
        conflicts.append(
            _conflict(
                "objective_overflow",
                "OBJECTIVE_OVERFLOW",
                f"Maximum possible objective ({maximum_objective}) reaches or exceeds 2^62 limit ({MAX_OBJECTIVE_LIMIT}).",
            )
        )
        return PreflightResult(
            "INVALID_INPUT", conflicts, warnings, units, g_to_u, keep_pairs, avoid_pairs,
            in_unit_avoid_constant, big_m, b_soft, maximum_objective, num_relaxable, False,
        )

    # 9. Non-relaxable INFEASIBLE preflight checks (oversized units, pinned capacity, total capacity, accessibility)
    infeasible_conflicts: list[dict[str, Any]] = []
    for u in units:
        if u.seats_required > max_cap:
            infeasible_conflicts.append(
                _conflict(
                    f"oversized_{u.unit_id}",
                    "OVERSIZED_UNIT",
                    f"Merged unit {list(u.guest_ids)} requires {u.seats_required} seats, exceeding largest table ({max_cap}).",
                    list(u.guest_ids),
                )
            )
        elif u.wheelchair_required and u.seats_required > max_acc_cap:
            infeasible_conflicts.append(
                _conflict(
                    f"acc_oversized_{u.unit_id}",
                    "ACCESSIBILITY_SHORTFALL",
                    f"Step-free unit {list(u.guest_ids)} requires {u.seats_required} seats, exceeding largest accessible table ({max_acc_cap}).",
                    list(u.guest_ids),
                )
            )

    pinned_seats_by_table: dict[str, int] = {}
    pinned_guests_by_table: dict[str, list[str]] = {}
    for u in units:
        if u.pinned_table_id is not None:
            tid = u.pinned_table_id
            pinned_seats_by_table[tid] = pinned_seats_by_table.get(tid, 0) + u.seats_required
            pinned_guests_by_table.setdefault(tid, []).extend(u.guest_ids)

    for tid, p_seats in pinned_seats_by_table.items():
        cap = table_by_id[tid]["capacity"]
        if p_seats > cap:
            infeasible_conflicts.append(
                _conflict(
                    f"pin_cap_{tid}",
                    "CAPACITY_SHORTFALL",
                    f"Pinned units on table '{tid}' require {p_seats} seats, exceeding capacity ({cap}).",
                    pinned_guests_by_table[tid],
                )
            )

    total_seats = sum(u.seats_required for u in units)
    total_cap = sum(t["capacity"] for t in tables)
    if total_seats > total_cap:
        infeasible_conflicts.append(
            _conflict(
                "total_cap_shortfall",
                "CAPACITY_SHORTFALL",
                f"Total seat demand ({total_seats}) exceeds total table capacity ({total_cap}).",
            )
        )

    step_free_seats = sum(u.seats_required for u in units if u.wheelchair_required)
    total_acc_cap = sum(t["capacity"] for t in tables if t["wheelchair_accessible"])
    if step_free_seats > total_acc_cap:
        infeasible_conflicts.append(
            _conflict(
                "acc_shortfall",
                "ACCESSIBILITY_SHORTFALL",
                f"Step-free unit seat demand ({step_free_seats}) exceeds accessible table capacity ({total_acc_cap}).",
                [gid for u in units if u.wheelchair_required for gid in u.guest_ids],
            )
        )

    if infeasible_conflicts:
        return PreflightResult(
            "INFEASIBLE", infeasible_conflicts, warnings, units, g_to_u, keep_pairs, avoid_pairs,
            in_unit_avoid_constant, big_m, b_soft, maximum_objective, num_relaxable, False,
        )

    # 10. Cheap separation-conflict check (H1: skip strict to relaxed if allow_relaxation=True)
    skip_strict = False
    if sep_unit_edges:
        clique = _find_greedy_separation_clique(len(units), sep_unit_edges)
        if len(clique) > num_tables:
            involved = [gid for u_idx in clique for gid in units[u_idx].guest_ids]
            cids = [
                cid
                for i in range(len(clique))
                for j in range(i + 1, len(clique))
                for cid in sep_unit_cids.get((min(clique[i], clique[j]), max(clique[i], clique[j])), [])
            ]
            if not data["event"]["allow_relaxation"]:
                return PreflightResult(
                    "INFEASIBLE",
                    [
                        _conflict(
                            "sep_conflict_clique",
                            "SEPARATION_CONFLICT",
                            f"{len(clique)} mutually separated units cannot fit into {num_tables} tables.",
                            involved,
                            cids,
                        )
                    ],
                    warnings,
                    units,
                    g_to_u,
                    keep_pairs,
                    avoid_pairs,
                    in_unit_avoid_constant,
                    big_m,
                    b_soft,
                    maximum_objective,
                    num_relaxable,
                    False,
                )
            skip_strict = True

    return PreflightResult(
        None,
        [],
        warnings,
        units,
        g_to_u,
        keep_pairs,
        avoid_pairs,
        in_unit_avoid_constant,
        big_m,
        b_soft,
        maximum_objective,
        num_relaxable,
        skip_strict,
    )
