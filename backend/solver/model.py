"""CP-SAT model builder, solver runner, and deterministic greedy baseline."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ortools.sat.python import cp_model

from backend.solver.objective import build_soft_objective_expr
from backend.solver.preflight import PreflightResult


@dataclass
class CpSatRunResult:
    """Raw outcome from a single CP-SAT solve phase."""

    cp_status: int
    assignments: list[dict[str, Any]]
    raw_objective: int | None
    best_bound: float | None


def run_cpsat_phase(
    data: dict[str, Any],
    preflight: PreflightResult,
    time_budget_seconds: float,
    relaxed: bool,
) -> CpSatRunResult:
    """Build and solve either the strict or relaxed CP-SAT model."""
    tables = data["tables"]
    constraints = data["constraints"]
    event = data["event"]
    units = preflight.units
    g_to_u = preflight.guest_to_unit_idx
    num_units = len(units)
    num_tables = len(tables)
    table_idx_by_id = {t["table_id"]: i for i, t in enumerate(tables)}

    model = cp_model.CpModel()
    x: dict[tuple[int, int], cp_model.IntVar] = {
        (u_idx, t_idx): model.new_bool_var(f"x_{u_idx}_{t_idx}")
        for u_idx in range(num_units)
        for t_idx in range(num_tables)
    }

    # 1. Exactly one table per unit
    for u_idx in range(num_units):
        model.add(sum(x[(u_idx, t_idx)] for t_idx in range(num_tables)) == 1)

    # 2. Table capacity
    for t_idx, tbl in enumerate(tables):
        model.add(
            sum(units[u_idx].seats_required * x[(u_idx, t_idx)] for u_idx in range(num_units))
            <= tbl["capacity"]
        )

    # 3. Accessibility & Pinned tables (non-relaxable)
    for u_idx, u in enumerate(units):
        if u.wheelchair_required:
            for t_idx, tbl in enumerate(tables):
                if not tbl["wheelchair_accessible"]:
                    model.add(x[(u_idx, t_idx)] == 0)
        if u.pinned_table_id is not None:
            t_pin = table_idx_by_id[u.pinned_table_id]
            model.add(x[(u_idx, t_pin)] == 1)

    relax_slacks: list[cp_model.IntVar] = []

    # 4. must_separate (always relaxable when relaxed=True; one variable per constraint_id)
    for c in constraints["must_separate"]:
        ua, ub = g_to_u[c["guest_a"]], g_to_u[c["guest_b"]]
        if relaxed:
            r_c = model.new_bool_var(f"relax_sep_{c['constraint_id']}")
            relax_slacks.append(r_c)
            for t_idx in range(num_tables):
                model.add(x[(ua, t_idx)] + x[(ub, t_idx)] <= 1 + r_c)
        else:
            for t_idx in range(num_tables):
                model.add(x[(ua, t_idx)] + x[(ub, t_idx)] <= 1)

    # 5. hard_zone_preferences (relaxable only when relaxable=True and relaxed=True)
    for c in constraints["hard_zone_preferences"]:
        u_idx = g_to_u[c["guest_id"]]
        pref_zones = set(c["preferred_zones"])
        disallowed = [t_idx for t_idx, tbl in enumerate(tables) if tbl["zone"] not in pref_zones]
        if not disallowed:
            continue
        if relaxed and c["relaxable"]:
            r_c = model.new_bool_var(f"relax_zone_{c['constraint_id']}")
            relax_slacks.append(r_c)
            model.add(sum(x[(u_idx, t_idx)] for t_idx in disallowed) <= r_c)
        else:
            for t_idx in disallowed:
                model.add(x[(u_idx, t_idx)] == 0)

    # 6. Objective
    soft_expr = build_soft_objective_expr(model, x, data, preflight)
    if relaxed and relax_slacks:
        model.minimize(preflight.big_m * sum(relax_slacks) + soft_expr)
    else:
        model.minimize(soft_expr)

    # 7. Configure deterministic/gap-free solver parameters
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0.05, float(time_budget_seconds))
    solver.parameters.num_workers = int(event["num_workers"])
    solver.parameters.random_seed = int(event["random_seed"])
    solver.parameters.relative_gap_limit = 0.0
    solver.parameters.absolute_gap_limit = 0.0

    cp_status = solver.solve(model)

    if cp_status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return CpSatRunResult(cp_status=cp_status, assignments=[], raw_objective=None, best_bound=None)

    raw_obj_float = solver.objective_value
    rounded_obj = int(round(raw_obj_float))
    if abs(raw_obj_float - rounded_obj) > 1e-6:
        raise RuntimeError(f"CP-SAT returned non-integer objective {raw_obj_float}")

    assignments = []
    for t_idx, tbl in enumerate(tables):
        guest_ids: list[str] = []
        seats_used = 0
        for u_idx, u in enumerate(units):
            if solver.boolean_value(x[(u_idx, t_idx)]):
                guest_ids.extend(u.guest_ids)
                seats_used += u.seats_required
        assignments.append(
            {
                "table_id": tbl["table_id"],
                "table_name": tbl["name"],
                "zone": tbl["zone"],
                "capacity": tbl["capacity"],
                "seats_used": seats_used,
                "guest_ids": guest_ids,
            }
        )

    return CpSatRunResult(
        cp_status=cp_status,
        assignments=assignments,
        raw_objective=rounded_obj,
        best_bound=max(0.0, float(solver.best_objective_bound)),
    )


def compute_greedy_baseline(
    data: dict[str, Any],
    preflight: PreflightResult,
) -> list[dict[str, Any]] | None:
    """Deterministic greedy baseline respecting all non-relaxable hard constraints."""
    tables = data["tables"]
    units = preflight.units
    g_to_u = preflight.guest_to_unit_idx
    table_idx_by_id = {t["table_id"]: i for i, t in enumerate(tables)}

    # Intersect allowed zones from non-relaxable hard_zone_preferences per unit
    unit_allowed_zones: dict[int, set[str]] = {}
    for c in data["constraints"]["hard_zone_preferences"]:
        if c["relaxable"]:
            continue
        u_idx = g_to_u[c["guest_id"]]
        pref = set(c["preferred_zones"])
        if u_idx in unit_allowed_zones:
            unit_allowed_zones[u_idx] &= pref
        else:
            unit_allowed_zones[u_idx] = pref
        if not unit_allowed_zones[u_idx]:
            return None

    # Build unit-level must_separate adjacency and relaxable hard_zone_preferences
    sep_adj: dict[int, set[int]] = {}
    for c in data["constraints"]["must_separate"]:
        ua, ub = g_to_u[c["guest_a"]], g_to_u[c["guest_b"]]
        sep_adj.setdefault(ua, set()).add(ub)
        sep_adj.setdefault(ub, set()).add(ua)

    relaxable_zones: dict[int, list[set[str]]] = {}
    for c in data["constraints"]["hard_zone_preferences"]:
        if c["relaxable"]:
            relaxable_zones.setdefault(g_to_u[c["guest_id"]], []).append(set(c["preferred_zones"]))

    def _table_eligible(u_idx: int, t_idx: int) -> bool:
        u = units[u_idx]
        tbl = tables[t_idx]
        if u.wheelchair_required and not tbl["wheelchair_accessible"]:
            return False
        allowed = unit_allowed_zones.get(u_idx)
        if allowed is not None and tbl["zone"] not in allowed:
            return False
        return True

    remaining = [t["capacity"] for t in tables]
    table_guests: list[list[str]] = [[] for _ in tables]
    table_units: list[set[int]] = [set() for _ in tables]
    table_seats = [0 for _ in tables]

    # Place pinned units first, then wheelchair / high-separation-degree / largest-first
    pinned = [(i, u) for i, u in enumerate(units) if u.pinned_table_id is not None]
    unpinned = sorted(
        [(i, u) for i, u in enumerate(units) if u.pinned_table_id is None],
        key=lambda item: (
            not item[1].wheelchair_required,
            -len(sep_adj.get(item[0], ())),
            -item[1].seats_required,
            item[0],
        ),
    )

    for u_idx, u in pinned:
        t_idx = table_idx_by_id[u.pinned_table_id]  # type: ignore[index]
        if not _table_eligible(u_idx, t_idx) or remaining[t_idx] < u.seats_required:
            return None
        remaining[t_idx] -= u.seats_required
        table_seats[t_idx] += u.seats_required
        table_guests[t_idx].extend(u.guest_ids)
        table_units[t_idx].add(u_idx)

    for u_idx, u in unpinned:
        eligible = [
            t_idx
            for t_idx in range(len(tables))
            if _table_eligible(u_idx, t_idx) and remaining[t_idx] >= u.seats_required
        ]
        if not eligible:
            return None

        u_sep = sep_adj.get(u_idx, set())
        u_rel_zones = relaxable_zones.get(u_idx, ())

        def _candidate_score(t_idx: int) -> tuple[int, int, int]:
            sep_hits = len(u_sep & table_units[t_idx])
            zone_misses = sum(1 for pz in u_rel_zones if tables[t_idx]["zone"] not in pz)
            return (sep_hits, zone_misses, t_idx)

        best_t = min(eligible, key=_candidate_score)
        remaining[best_t] -= u.seats_required
        table_seats[best_t] += u.seats_required
        table_guests[best_t].extend(u.guest_ids)
        table_units[best_t].add(u_idx)

    return [
        {
            "table_id": tbl["table_id"],
            "table_name": tbl["name"],
            "zone": tbl["zone"],
            "capacity": tbl["capacity"],
            "seats_used": table_seats[t_idx],
            "guest_ids": table_guests[t_idx],
        }
        for t_idx, tbl in enumerate(tables)
    ]
