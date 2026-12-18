"""CP-SAT soft objective terms (S1-S6) matching docs/CONSTRAINT_SPEC.md."""

from __future__ import annotations

from typing import Any

from ortools.sat.python import cp_model

from backend.solver.preflight import PreflightResult

VIP_ZONE_COSTS: dict[str, int] = {
    "stage_front": 0,
    "main_hall": 1,
    "quiet_corner": 2,
    "exit_near": 2,
}

ELDER_ZONE_COSTS: dict[str, int] = {
    "stage_front": 0,
    "quiet_corner": 0,
    "main_hall": 1,
    "exit_near": 2,
}


def build_soft_objective_expr(
    model: cp_model.CpModel,
    x: dict[tuple[int, int], cp_model.IntVar],
    data: dict[str, Any],
    preflight: PreflightResult,
) -> cp_model.LinearExprT:
    """Build the exact integer linear soft-penalty expression for S1-S6."""
    tables = data["tables"]
    guests = data["guests"]
    constraints = data["constraints"]
    sw = constraints["soft_weights"]
    units = preflight.units
    g_to_u = preflight.guest_to_unit_idx
    num_tables = len(tables)
    num_units = len(units)

    terms: list[cp_model.LinearExprT] = []

    # S1. Family cohesion
    w_fam = sw["family_cohesion"]
    if w_fam > 0:
        fam_units: dict[str, list[int]] = {}
        for u_idx, u in enumerate(units):
            for fam in u.families:
                fam_units.setdefault(fam, []).append(u_idx)
        for fam, u_list in fam_units.items():
            if len(u_list) <= 1:
                continue
            used_f = [model.new_bool_var(f"used_fam_{fam}_{t}") for t in range(num_tables)]
            for t in range(num_tables):
                for u_idx in u_list:
                    model.add(used_f[t] >= x[(u_idx, t)])
            terms.append(w_fam * (sum(used_f) - 1))

    # S2. VIP stage proximity
    w_vip = sw["vip_stage_proximity"]
    if w_vip > 0:
        for g in guests:
            if g["vip"]:
                u_idx = g_to_u[g["guest_id"]]
                for t_idx, tbl in enumerate(tables):
                    cost = VIP_ZONE_COSTS[tbl["zone"]]
                    if cost > 0:
                        terms.append((w_vip * cost) * x[(u_idx, t_idx)])

    # S3. Elder preference
    w_eld = sw["elder_preference"]
    if w_eld > 0:
        for g in guests:
            if g["age_group"] == "elder":
                u_idx = g_to_u[g["guest_id"]]
                for t_idx, tbl in enumerate(tables):
                    cost = ELDER_ZONE_COSTS[tbl["zone"]]
                    if cost > 0:
                        terms.append((w_eld * cost) * x[(u_idx, t_idx)])

    # S4. Mixed-table dietary penalty
    w_diet = sw["dietary_grouping"]
    diet_units: dict[str, list[int]] = {}
    for u_idx, u in enumerate(units):
        for diet in u.diets:
            diet_units.setdefault(diet, []).append(u_idx)
    if w_diet > 0 and len(diet_units) >= 2:
        for t_idx in range(num_tables):
            occ_t = model.new_bool_var(f"occ_{t_idx}")
            model.add(occ_t <= sum(x[(u_idx, t_idx)] for u_idx in range(num_units)))
            used_d_t: list[cp_model.IntVar] = []
            for diet, u_list in diet_units.items():
                ud = model.new_bool_var(f"used_diet_{diet}_{t_idx}")
                for u_idx in u_list:
                    model.add(ud >= x[(u_idx, t_idx)])
                used_d_t.append(ud)
            terms.append(w_diet * (sum(used_d_t) - occ_t))

    # S5. Pairwise keep_together & avoid_together (deduplicated at unit level)
    for p_idx, kp in enumerate(preflight.keep_pairs):
        if kp.weight <= 0:
            continue
        d_vars = []
        for t_idx in range(num_tables):
            d_var = model.new_bool_var(f"keep_diff_{p_idx}_{t_idx}")
            model.add(d_var >= x[(kp.unit_a, t_idx)] - x[(kp.unit_b, t_idx)])
            d_vars.append(d_var)
        terms.append(kp.weight * sum(d_vars))

    for p_idx, ap in enumerate(preflight.avoid_pairs):
        if ap.weight <= 0:
            continue
        q_vars = []
        for t_idx in range(num_tables):
            q_var = model.new_bool_var(f"avoid_same_{p_idx}_{t_idx}")
            model.add(q_var >= x[(ap.unit_a, t_idx)] + x[(ap.unit_b, t_idx)] - 1)
            q_vars.append(q_var)
        terms.append(ap.weight * sum(q_vars))

    if preflight.in_unit_avoid_constant > 0:
        terms.append(preflight.in_unit_avoid_constant)

    # S6. Soft zone preferences
    for c in constraints["soft_zone_preferences"]:
        w = c["weight"]
        if w <= 0:
            continue
        u_idx = g_to_u[c["guest_id"]]
        pref_zones = set(c["preferred_zones"])
        for t_idx, tbl in enumerate(tables):
            if tbl["zone"] not in pref_zones:
                terms.append(w * x[(u_idx, t_idx)])

    return sum(terms) if terms else 0
