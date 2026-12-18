"""Independent differential fuzz evaluator and deterministic regression subset (M-4).

IMPORTANT: This module intentionally does NOT import backend.solver.objective or
backend.solver.validator so it serves as an independent differential oracle.
"""

from __future__ import annotations

import argparse
import json
import random
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

from backend.data_gen.generator import generate_wedding
from backend.solver import solve

_OUT_SCHEMA = json.loads(
    (Path(__file__).resolve().parents[2] / "schemas" / "seating_output.schema.json").read_text(encoding="utf-8")
)
_OUT_VALIDATOR = Draft202012Validator(_OUT_SCHEMA)

_VIP_COST = {"stage_front": 0, "main_hall": 1, "quiet_corner": 2, "exit_near": 2}
_ELD_COST = {"stage_front": 0, "quiet_corner": 0, "main_hall": 1, "exit_near": 2}


def independent_evaluate(payload: dict[str, Any], result: dict[str, Any]) -> None:
    """Independently verify schema, hard constraints, soft penalties, and objective bounds."""
    errors = list(_OUT_VALIDATOR.iter_errors(result))
    assert not errors, f"Schema errors: {errors}"

    status = result["status"]
    if status in ("INFEASIBLE", "UNKNOWN", "INVALID_INPUT"):
        assert result["assignments"] == []
        assert result["relaxation_applied"] is False
        return

    tables = {t["table_id"]: t for t in payload["tables"]}
    guests = {g["guest_id"]: g for g in payload["guests"]}
    constraints = payload.get("constraints", {})
    sw = constraints.get("soft_weights", {})
    w_fam = sw.get("family_cohesion", 10)
    w_vip = sw.get("vip_stage_proximity", 8)
    w_eld = sw.get("elder_preference", 6)
    w_diet = sw.get("dietary_grouping", 3)
    w_keep_def = sw.get("keep_together_default", 8)
    w_avoid_def = sw.get("avoid_together_default", 12)
    w_zone_def = sw.get("soft_zone_preference_default", 5)

    # Independent union-find for merged units
    parent = {gid: gid for gid in guests}

    def find(x: str) -> str:
        while parent[x] != x:
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    by_party: dict[str, str] = {}
    for gid, g in guests.items():
        pid = g.get("party_id")
        if pid is not None:
            if pid in by_party:
                union(by_party[pid], gid)
            else:
                by_party[pid] = gid
    for c in constraints.get("must_together", []):
        union(c["guest_a"], c["guest_b"])

    # Verify assignments
    g_to_table: dict[str, str] = {}
    assert len(result["assignments"]) == len(tables)
    for a in result["assignments"]:
        tid = a["table_id"]
        tbl = tables[tid]
        assert a["table_name"] == tbl["name"]
        assert a["zone"] == tbl["zone"]
        assert a["capacity"] == tbl["capacity"]
        seats = 0
        for gid in a["guest_ids"]:
            assert gid not in g_to_table
            g_to_table[gid] = tid
            seats += guests[gid].get("seats_required", 1)
        assert a["seats_used"] == seats
        assert seats <= tbl["capacity"]
    assert set(g_to_table) == set(guests)

    # Unit integrity, accessibility, pins
    units_by_root: dict[str, list[str]] = {}
    for gid in guests:
        units_by_root.setdefault(find(gid), []).append(gid)
    for root, members in units_by_root.items():
        tids = {g_to_table[m] for m in members}
        assert len(tids) == 1
        tid = next(iter(tids))
        if any(guests[m].get("wheelchair_required", False) for m in members):
            assert tables[tid]["wheelchair_accessible"]
        for m in members:
            pin = guests[m].get("pinned_table_id")
            if pin is not None:
                assert tid == pin

    # Hard violations
    hv = 0
    for c in constraints.get("must_separate", []):
        if g_to_table[c["guest_a"]] == g_to_table[c["guest_b"]]:
            hv += 1
    for c in constraints.get("hard_zone_preferences", []):
        if tables[g_to_table[c["guest_id"]]]["zone"] not in c["preferred_zones"]:
            assert c.get("relaxable", True), "Non-relaxable hard zone violated"
            hv += 1
    assert result["metrics"]["hard_violations"] == hv

    # Independent soft penalty
    soft = 0
    if w_fam > 0:
        fam_units: dict[str, set[str]] = {}
        fam_tables: dict[str, set[str]] = {}
        for root, members in units_by_root.items():
            tid = g_to_table[members[0]]
            for m in members:
                fam = guests[m]["family_group"]
                fam_units.setdefault(fam, set()).add(root)
                fam_tables.setdefault(fam, set()).add(tid)
        for fam, uset in fam_units.items():
            if len(uset) >= 2:
                soft += w_fam * (len(fam_tables[fam]) - 1)

    for gid, g in guests.items():
        z = tables[g_to_table[gid]]["zone"]
        if w_vip > 0 and g.get("vip", False):
            soft += w_vip * _VIP_COST[z]
        if w_eld > 0 and g.get("age_group", "adult") == "elder":
            soft += w_eld * _ELD_COST[z]

    present_diets = {g.get("dietary") or "veg" for g in guests.values()}
    if w_diet > 0 and len(present_diets) >= 2:
        for a in result["assignments"]:
            if a["guest_ids"]:
                dt = {guests[gid].get("dietary") or "veg" for gid in a["guest_ids"]}
                soft += w_diet * (len(dt) - 1)

    for c in constraints.get("keep_together", []):
        w = c.get("weight", w_keep_def)
        if g_to_table[c["guest_a"]] != g_to_table[c["guest_b"]]:
            soft += w
    for c in constraints.get("avoid_together", []):
        w = c.get("weight", w_avoid_def)
        if g_to_table[c["guest_a"]] == g_to_table[c["guest_b"]]:
            soft += w
    for c in constraints.get("soft_zone_preferences", []):
        w = c.get("weight", w_zone_def)
        if tables[g_to_table[c["guest_id"]]]["zone"] not in c["preferred_zones"]:
            soft += w

    assert result["metrics"]["total_soft_penalty"] == soft

    # Independent Big-M calculation for relaxed objective verification
    unit_of_guest = {m: root for root, members in units_by_root.items() for m in members}
    num_tables = len(tables)
    fam_units_all: dict[str, set[str]] = {}
    diet_units_all: dict[str, set[str]] = {}
    for root, members in units_by_root.items():
        for m in members:
            fam_units_all.setdefault(guests[m]["family_group"], set()).add(root)
            diet_units_all.setdefault(guests[m].get("dietary") or "veg", set()).add(root)

    b_fam = w_fam * sum(min(len(u), num_tables) - 1 for u in fam_units_all.values() if len(u) >= 2)
    b_vip = w_vip * 2 * sum(1 for g in guests.values() if g.get("vip", False))
    b_eld = w_eld * 2 * sum(1 for g in guests.values() if g.get("age_group", "adult") == "elder")
    b_diet = w_diet * num_tables * (len(diet_units_all) - 1) if (w_diet > 0 and len(diet_units_all) >= 2) else 0

    def _dedup_weight(raw_list: list[dict[str, Any]], default_w: int, is_avoid: bool) -> int:
        grouped: dict[tuple[str, str], int] = {}
        const_w = 0
        for c in raw_list:
            ua, ub = unit_of_guest[c["guest_a"]], unit_of_guest[c["guest_b"]]
            w = c.get("weight", default_w)
            if ua == ub:
                if is_avoid and w > 0:
                    const_w += w
                continue
            key = (min(ua, ub), max(ua, ub))
            grouped[key] = grouped.get(key, 0) + w
        return sum(grouped.values()) + const_w

    b_keep = _dedup_weight(constraints.get("keep_together", []), w_keep_def, is_avoid=False)
    b_avoid = _dedup_weight(constraints.get("avoid_together", []), w_avoid_def, is_avoid=True)
    b_zone = sum(c.get("weight", w_zone_def) for c in constraints.get("soft_zone_preferences", []))
    big_m = 1 + b_fam + b_vip + b_eld + b_diet + b_keep + b_avoid + b_zone

    expected_obj = soft + (big_m * hv if result["relaxation_applied"] else 0)
    if status == "OPTIMAL":
        assert result["objective"] == expected_obj
    else:
        assert result["objective"] >= expected_obj


def generate_fuzz_case(seed: int) -> dict[str, Any]:
    rng = random.Random(seed)
    n_guests = rng.randint(12, 28)
    force_inf = (seed % 4 == 0)
    return generate_wedding(
        n_guests,
        seed=seed,
        max_solve_seconds=3.0,
        num_workers=1,
        allow_relaxation=(seed % 3 != 0),
        force_strict_infeasible=force_inf,
    )


@pytest.mark.parametrize("seed", list(range(100, 110)))
def test_fuzz_differential_regression_subset(seed: int) -> None:
    payload = generate_fuzz_case(seed)
    res = solve(payload)
    independent_evaluate(payload, res)


def test_fuzz_known_feasible_and_known_infeasible() -> None:
    # Known-feasible instance (including relaxed-feasible clique)
    feasible_payload = generate_wedding(20, seed=7, max_solve_seconds=5.0, num_workers=1, allow_relaxation=True)
    feasible_res = solve(feasible_payload)
    assert feasible_res["status"] in ("OPTIMAL", "FEASIBLE")
    independent_evaluate(feasible_payload, feasible_res)

    # Known-infeasible instance (separation clique > |T| with allow_relaxation=False)
    infeasible_payload = generate_wedding(
        18, seed=11, max_solve_seconds=5.0, num_workers=1, allow_relaxation=False, force_strict_infeasible=True
    )
    infeasible_res = solve(infeasible_payload)
    assert infeasible_res["status"] == "INFEASIBLE"
    independent_evaluate(infeasible_payload, infeasible_res)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run standalone differential fuzz suite.")
    parser.add_argument("--count", type=int, default=40, help="Number of seeded fuzz cases.")
    parser.add_argument("--start-seed", type=int, default=1000, help="Starting RNG seed.")
    args = parser.parse_args()

    for seed in range(args.start_seed, args.start_seed + args.count):
        payload = generate_fuzz_case(seed)
        res = solve(payload)
        independent_evaluate(payload, res)
    print(f"Fuzz differential suite PASSED for {args.count} cases (seeds {args.start_seed}..{args.start_seed + args.count - 1}).")


if __name__ == "__main__":
    main()
