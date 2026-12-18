"""Comprehensive test suite for Shaadi Seating Solver v1."""

from __future__ import annotations

import copy
import itertools
import json
from pathlib import Path

import pytest

from backend.solver import solve
from backend.solver.input_validation import get_output_validator, validate_and_normalize
from backend.solver.preflight import run_preflight
from backend.solver.validator import validate_and_score_assignment

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "reference_10_guest.json"


def load_ref() -> dict:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def assert_valid_output_schema(result: dict) -> None:
    out_val = get_output_validator()
    errors = list(out_val.iter_errors(result))
    assert not errors, f"Output schema validation errors: {errors}"


def brute_force_optimal_count(
    fixture: dict,
    big_m: int | None = None,
) -> tuple[int, int]:
    """Independent brute-force enumerator over merged-unit table assignments.

    Does NOT reuse CP-SAT model or objective code.
    Returns (best_objective, number_of_optimal_arrangements).
    """
    tables = fixture["tables"]
    guests = fixture["guests"]
    constraints = fixture["constraints"]
    sw = constraints["soft_weights"]

    # Build merged units independently (party_id + must_together)
    parent = {g["guest_id"]: g["guest_id"] for g in guests}

    def find(x: str) -> str:
        while parent[x] != x:
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    by_party: dict[str, str] = {}
    for g in guests:
        pid = g.get("party_id")
        if pid:
            if pid in by_party:
                union(by_party[pid], g["guest_id"])
            else:
                by_party[pid] = g["guest_id"]
    for c in constraints.get("must_together", []):
        union(c["guest_a"], c["guest_b"])

    units_map: dict[str, list[dict]] = {}
    for g in guests:
        units_map.setdefault(find(g["guest_id"]), []).append(g)
    units = list(units_map.values())

    best_obj: int | None = None
    best_count = 0

    for choice in itertools.product(range(len(tables)), repeat=len(units)):
        # Non-relaxable hard checks: capacity, accessibility
        cap_used = [0] * len(tables)
        valid_non_relaxable = True
        g_table: dict[str, int] = {}
        for u_idx, t_idx in enumerate(choice):
            tbl = tables[t_idx]
            members = units[u_idx]
            cap_used[t_idx] += sum(m.get("seats_required", 1) for m in members)
            if cap_used[t_idx] > tbl["capacity"]:
                valid_non_relaxable = False
                break
            if any(m.get("wheelchair_required", False) for m in members) and not tbl["wheelchair_accessible"]:
                valid_non_relaxable = False
                break
            for m in members:
                g_table[m["guest_id"]] = t_idx
        if not valid_non_relaxable:
            continue

        # Relaxable hard checks
        hard_v = 0
        for c in constraints.get("must_separate", []):
            if g_table[c["guest_a"]] == g_table[c["guest_b"]]:
                hard_v += 1
        for c in constraints.get("hard_zone_preferences", []):
            if tables[g_table[c["guest_id"]]]["zone"] not in c["preferred_zones"]:
                if not c.get("relaxable", True):
                    valid_non_relaxable = False
                    break
                hard_v += 1
        if not valid_non_relaxable:
            continue
        if big_m is None and hard_v > 0:
            continue

        # Soft penalty: family cohesion + keep_together (all other weights 0 in ref)
        soft_p = 0
        w_fam = sw.get("family_cohesion", 10)
        if w_fam > 0:
            fam_units: dict[str, set[int]] = {}
            fam_tables: dict[str, set[int]] = {}
            for u_idx, members in enumerate(units):
                for m in members:
                    fam_units.setdefault(m["family_group"], set()).add(u_idx)
                    fam_tables.setdefault(m["family_group"], set()).add(choice[u_idx])
            for fam, uset in fam_units.items():
                if len(uset) >= 2:
                    soft_p += w_fam * (len(fam_tables[fam]) - 1)

        for c in constraints.get("keep_together", []):
            w = c.get("weight", sw.get("keep_together_default", 8))
            if g_table[c["guest_a"]] != g_table[c["guest_b"]]:
                soft_p += w

        obj = soft_p + (big_m * hard_v if big_m is not None else 0)
        if best_obj is None or obj < best_obj:
            best_obj = obj
            best_count = 1
        elif obj == best_obj:
            best_count += 1

    assert best_obj is not None
    return best_obj, best_count


def test_reference_10_guest_strict_optimum():
    ref = load_ref()
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["status"] == "OPTIMAL"
    assert res["relaxation_applied"] is False
    assert res["metrics"]["hard_violations"] == 0
    assert res["metrics"]["total_soft_penalty"] == 0
    assert res["objective"] == 0

    by_table = {a["table_id"]: set(a["guest_ids"]) for a in res["assignments"]}
    assert by_table["T1"] == {"G1", "G2", "G3", "G4"}
    assert ({"G5", "G9"} == by_table["T2"] or {"G5", "G9"} <= by_table["T2"] or {"G5", "G9"} <= by_table["T3"])
    assert ({"G6", "G10"} <= by_table["T2"] or {"G6", "G10"} <= by_table["T3"])
    assert ({"G7", "G8"} <= by_table["T2"] or {"G7", "G8"} <= by_table["T3"])

    best_obj, count = brute_force_optimal_count(ref)
    assert best_obj == 0
    assert count == 4


def test_variant_a_no_accessible_table():
    ref = load_ref()
    ref["tables"][0]["wheelchair_accessible"] = False
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["status"] == "INFEASIBLE"
    assert res["relaxation_applied"] is False
    assert any(c["category"] == "ACCESSIBILITY_SHORTFALL" for c in res["conflicts"])


def test_variant_b_merged_party_contradiction():
    ref = load_ref()
    ref["constraints"]["must_separate"].append({"constraint_id": "ms_g1_g2", "guest_a": "G1", "guest_b": "G2"})
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["status"] == "INVALID_INPUT"
    assert any(c["category"] == "UNIT_CONTRADICTION" for c in res["conflicts"])


def test_variant_c_keep_separate_conflict():
    ref = load_ref()
    ref["constraints"]["must_separate"].append({"constraint_id": "ms_g7_g8", "guest_a": "G7", "guest_b": "G8"})
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["status"] == "OPTIMAL"
    assert res["relaxation_applied"] is False
    assert res["metrics"]["hard_violations"] == 0
    assert res["metrics"]["total_soft_penalty"] == 18
    assert res["objective"] == 18
    assert any(w["code"] == "KEEP_SEPARATE_CONFLICT" for w in res["warnings"])

    best_obj, count = brute_force_optimal_count(ref)
    assert best_obj == 18
    assert count == 4


def test_variant_d_both_relaxation_settings():
    ref = load_ref()
    ref["tables"][1]["zone"] = "exit_near"
    ref["constraints"]["must_separate"].append({"constraint_id": "ms_g1_g4", "guest_a": "G1", "guest_b": "G4"})
    ref["constraints"]["hard_zone_preferences"].append(
        {"constraint_id": "hz_g1", "guest_id": "G1", "preferred_zones": ["main_hall"], "relaxable": True}
    )

    # allow_relaxation = False -> strict INFEASIBLE
    strict_in = copy.deepcopy(ref)
    strict_in["event"]["allow_relaxation"] = False
    strict_res = solve(strict_in)
    assert_valid_output_schema(strict_res)
    assert strict_res["status"] == "INFEASIBLE"
    assert strict_res["relaxation_applied"] is False
    assert any(c["category"] == "STRICT_INFEASIBLE" for c in strict_res["conflicts"])

    # allow_relaxation = True -> relaxed OPTIMAL, M=49, objective=49, hv=1, soft=0
    rel_res = solve(ref)
    assert_valid_output_schema(rel_res)
    assert rel_res["status"] == "OPTIMAL"
    assert rel_res["relaxation_applied"] is True
    assert rel_res["objective"] == 49
    assert rel_res["metrics"]["hard_violations"] == 1
    assert rel_res["metrics"]["total_soft_penalty"] == 0
    assert any(
        c["category"] == "RELAXED_CONSTRAINT" and "ms_g1_g4" in c["constraint_ids"]
        for c in rel_res["conflicts"]
    )

    best_obj, count = brute_force_optimal_count(ref, big_m=49)
    assert best_obj == 49
    assert count == 4


def test_transitive_merging_and_in_unit_avoid_constant():
    ref = load_ref()
    ref["guests"] = ref["guests"][:4]
    ref["tables"] = [ref["tables"][0]]
    ref["constraints"]["must_separate"] = []
    ref["constraints"]["keep_together"] = []
    ref["constraints"]["must_together"] = [{"constraint_id": "mt_3_4", "guest_a": "G3", "guest_b": "G4"}]
    ref["constraints"]["avoid_together"] = [{"constraint_id": "av_1_4", "guest_a": "G1", "guest_b": "G4", "weight": 12}]
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["status"] == "OPTIMAL"
    assert res["metrics"]["total_soft_penalty"] == 12
    assert res["objective"] == 12
    assert any(w["code"] == "AVOID_IN_UNIT" for w in res["warnings"])


def test_dietary_all_veg_mixed_and_merged_unit():
    # All-veg (missing dietary defaults to veg) -> 0 penalty across multiple tables
    ref = load_ref()
    ref["constraints"]["soft_weights"]["dietary_grouping"] = 3
    res_veg = solve(ref)
    assert_valid_output_schema(res_veg)
    assert res_veg["metrics"]["total_soft_penalty"] == 0

    # Mixed diet inside one merged unit on 1 table -> incurs 3*(2-1)=3
    small = load_ref()
    small["tables"] = [small["tables"][0]]
    small["guests"] = [
        {"guest_id": "G1", "name": "G1", "family_group": "FA", "side": "bride", "party_id": "P1"},  # missing -> veg
        {"guest_id": "G2", "name": "G2", "family_group": "FA", "side": "bride", "party_id": "P1", "dietary": "jain"},
    ]
    small["constraints"] = {
        "soft_weights": {
            "family_cohesion": 0, "vip_stage_proximity": 0, "elder_preference": 0,
            "dietary_grouping": 3, "keep_together_default": 0, "avoid_together_default": 0,
            "soft_zone_preference_default": 0, "table_balance": 0,
        }
    }
    res_mixed = solve(small)
    assert_valid_output_schema(res_mixed)
    assert res_mixed["metrics"]["total_soft_penalty"] == 3
    assert res_mixed["objective"] == 3


def test_soft_weight_precedence():
    ref = load_ref()
    ref["tables"] = [ref["tables"][0], ref["tables"][1]]
    ref["guests"] = [
        {"guest_id": "G1", "name": "G1", "family_group": "FA", "side": "bride", "pinned_table_id": "T1"},
        {"guest_id": "G2", "name": "G2", "family_group": "FB", "side": "groom", "pinned_table_id": "T2"},
    ]
    ref["constraints"] = {
        "keep_together": [
            {"constraint_id": "kt_default", "guest_a": "G1", "guest_b": "G2"},  # uses default 11
            {"constraint_id": "kt_explicit", "guest_a": "G2", "guest_b": "G1", "weight": 4},
        ],
        "soft_weights": {
            "family_cohesion": 0, "vip_stage_proximity": 0, "elder_preference": 0,
            "dietary_grouping": 0, "keep_together_default": 11, "avoid_together_default": 0,
            "soft_zone_preference_default": 0, "table_balance": 0,
        },
    }
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["metrics"]["total_soft_penalty"] == 15


def test_pin_contradictions_and_one_table_must_separate():
    # Step-free guest pinned to non-accessible table -> INVALID_INPUT / PIN_CONTRADICTION
    bad_pin = load_ref()
    bad_pin["guests"][3]["pinned_table_id"] = "T2"
    res_pin = solve(bad_pin)
    assert_valid_output_schema(res_pin)
    assert res_pin["status"] == "INVALID_INPUT"
    assert any(c["category"] == "PIN_CONTRADICTION" for c in res_pin["conflicts"])

    # Contradictory pins inside merged party -> INVALID_INPUT / PIN_CONTRADICTION
    contra_pin = load_ref()
    contra_pin["guests"][0]["pinned_table_id"] = "T1"
    contra_pin["guests"][1]["pinned_table_id"] = "T2"
    res_contra = solve(contra_pin)
    assert_valid_output_schema(res_contra)
    assert res_contra["status"] == "INVALID_INPUT"
    assert any(c["category"] == "PIN_CONTRADICTION" for c in res_contra["conflicts"])

    # One-table must_separate with relaxation disabled vs enabled (H1)
    one_tbl = {
        "schema_version": "1.0.0",
        "event": {"event_id": "one-tbl", "name": "One Table", "allow_relaxation": False},
        "tables": [{"table_id": "T1", "name": "T1", "capacity": 4, "zone": "main_hall", "wheelchair_accessible": True}],
        "guests": [
            {"guest_id": "G1", "name": "G1", "family_group": "FA", "side": "bride"},
            {"guest_id": "G2", "name": "G2", "family_group": "FB", "side": "groom"},
        ],
        "constraints": {"must_separate": [{"constraint_id": "ms_1_2", "guest_a": "G1", "guest_b": "G2"}]},
    }
    res_strict = solve(one_tbl)
    assert_valid_output_schema(res_strict)
    assert res_strict["status"] == "INFEASIBLE"
    assert any(c["category"] == "SEPARATION_CONFLICT" for c in res_strict["conflicts"])

    one_tbl["event"]["allow_relaxation"] = True
    res_rel = solve(one_tbl)
    assert_valid_output_schema(res_rel)
    assert res_rel["status"] == "OPTIMAL"
    assert res_rel["relaxation_applied"] is True
    assert res_rel["metrics"]["hard_violations"] == 1


def test_relaxed_infeasible_non_relaxable_hard_zone():
    ref = load_ref()
    ref["tables"][1]["zone"] = "exit_near"
    ref["constraints"]["must_separate"].append({"constraint_id": "ms_g1_g4", "guest_a": "G1", "guest_b": "G4"})
    # Non-relaxable hard zone on G1 + G1 pinned to T3 -> relaxed solve also INFEASIBLE
    ref["guests"][0]["pinned_table_id"] = "T3"
    ref["constraints"]["hard_zone_preferences"].append(
        {"constraint_id": "hz_nonrel", "guest_id": "G1", "preferred_zones": ["main_hall"], "relaxable": False}
    )
    res = solve(ref)
    assert_valid_output_schema(res)
    assert res["status"] == "INFEASIBLE"
    assert any(c["category"] == "RELAXED_INFEASIBLE" for c in res["conflicts"])


def test_invalid_schema_and_overflow_rejection(monkeypatch):
    res_bad = solve({"bad": "payload"})
    assert_valid_output_schema(res_bad)
    assert res_bad["status"] == "INVALID_INPUT"
    assert any(c["category"] == "SCHEMA_VIOLATION" for c in res_bad["conflicts"])

    # Self-pair returns SELF_PAIR
    self_in = load_ref()
    self_in["constraints"]["keep_together"].append({"constraint_id": "sp1", "guest_a": "G1", "guest_b": "G1"})
    res_sp = solve(self_in)
    assert_valid_output_schema(res_sp)
    assert res_sp["status"] == "INVALID_INPUT"
    assert any(c["category"] == "SELF_PAIR" for c in res_sp["conflicts"])

    # Big-M overflow guard rejection
    import backend.solver.preflight as pf_mod
    monkeypatch.setattr(pf_mod, "MAX_OBJECTIVE_LIMIT", 50)
    res_ov = solve(load_ref())
    assert_valid_output_schema(res_ov)
    assert res_ov["status"] == "INVALID_INPUT"
    assert any(c["category"] == "OBJECTIVE_OVERFLOW" for c in res_ov["conflicts"])


def test_validator_catches_corrupted_assignment():
    ref = load_ref()
    data, errs = validate_and_normalize(ref)
    assert data is not None and not errs
    preflight = run_preflight(data)
    res = solve(ref)
    corrupted = copy.deepcopy(res["assignments"])
    # Swap G4 (wheelchair_required) from T1 (accessible) to T2 (not accessible)
    corrupted[0]["guest_ids"].remove("G4")
    corrupted[0]["seats_used"] -= 1
    corrupted[1]["guest_ids"].append("G4")
    corrupted[1]["seats_used"] += 1
    with pytest.raises(RuntimeError):
        validate_and_score_assignment(data, preflight, corrupted, enforce_non_relaxable=True)


def test_greedy_baseline_non_relaxable_zone_and_conflicts():
    from backend.solver.model import compute_greedy_baseline

    # 1. Greedy baseline chooses a later table (T3 quiet_corner) when T1/T2 (main_hall) violate non-relaxable zone
    ref = load_ref()
    ref["tables"][0]["wheelchair_accessible"] = True
    ref["guests"] = [
        {"guest_id": "G1", "name": "G1", "family_group": "FA", "side": "bride"},
    ]
    ref["constraints"] = {
        "hard_zone_preferences": [
            {"constraint_id": "hz_quiet", "guest_id": "G1", "preferred_zones": ["quiet_corner"], "relaxable": False}
        ]
    }
    data, errs = validate_and_normalize(ref)
    assert data is not None and not errs
    preflight = run_preflight(data)
    baseline = compute_greedy_baseline(data, preflight)
    assert baseline is not None
    # 3. Valid baseline has zero violations of all non-relaxable hard constraints
    b_metrics = validate_and_score_assignment(data, preflight, baseline, enforce_non_relaxable=True)
    assert b_metrics.hard_violations == 0
    by_table = {a["table_id"]: a["guest_ids"] for a in baseline}
    assert by_table["T3"] == ["G1"]

    # 2. Conflicting pin + non-relaxable zone requirement produces no baseline (None)
    ref["guests"][0]["pinned_table_id"] = "T1"  # T1 is main_hall, hz_quiet requires quiet_corner
    data2, errs2 = validate_and_normalize(ref)
    assert data2 is not None and not errs2
    preflight2 = run_preflight(data2)
    assert compute_greedy_baseline(data2, preflight2) is None


def test_validator_catches_corrupted_table_metadata():
    ref = load_ref()
    data, errs = validate_and_normalize(ref)
    assert data is not None and not errs
    preflight = run_preflight(data)
    res = solve(ref)

    for field, bad_val in [("table_name", "Wrong Name"), ("zone", "stage_front"), ("capacity", 99)]:
        corrupted = copy.deepcopy(res["assignments"])
        corrupted[0][field] = bad_val
        with pytest.raises(RuntimeError):
            validate_and_score_assignment(data, preflight, corrupted, enforce_non_relaxable=True)


def test_best_bound_clamped_non_negative(monkeypatch):
    from ortools.sat.python import cp_model as _cp

    monkeypatch.setattr(_cp.CpSolver, "best_objective_bound", property(lambda self: -1e-9))
    res = solve(load_ref())
    assert_valid_output_schema(res)
    assert res["status"] == "OPTIMAL"
    assert res["best_bound"] == 0.0


def test_schema_guardrails_boundaries():
    from backend.solver.input_validation import get_input_validator

    in_val = get_input_validator()

    # Boundary: 50 tables, 400 guests, num_workers=16 -> valid
    base = load_ref()
    base["event"]["num_workers"] = 16
    base["tables"] = [
        {"table_id": f"T{i}", "name": f"T{i}", "capacity": 10, "zone": "main_hall", "wheelchair_accessible": True}
        for i in range(1, 51)
    ]
    base["guests"] = [
        {"guest_id": f"G{i}", "name": f"G{i}", "family_group": f"F{i % 40}", "side": "bride"}
        for i in range(1, 401)
    ]
    base["constraints"] = {}
    assert list(in_val.iter_errors(base)) == []

    # Over-limit guests (401) -> INVALID_INPUT / SCHEMA_VIOLATION
    over_guests = copy.deepcopy(base)
    over_guests["guests"].append({"guest_id": "G401", "name": "G401", "family_group": "F1", "side": "bride"})
    res_g = solve(over_guests)
    assert_valid_output_schema(res_g)
    assert res_g["status"] == "INVALID_INPUT"
    assert any(c["category"] == "SCHEMA_VIOLATION" for c in res_g["conflicts"])

    # Over-limit tables (51) -> INVALID_INPUT / SCHEMA_VIOLATION
    over_tables = copy.deepcopy(base)
    over_tables["tables"].append(
        {"table_id": "T51", "name": "T51", "capacity": 10, "zone": "main_hall", "wheelchair_accessible": True}
    )
    res_t = solve(over_tables)
    assert_valid_output_schema(res_t)
    assert res_t["status"] == "INVALID_INPUT"
    assert any(c["category"] == "SCHEMA_VIOLATION" for c in res_t["conflicts"])

    # Over-limit num_workers (17) -> INVALID_INPUT / SCHEMA_VIOLATION
    over_workers = copy.deepcopy(base)
    over_workers["event"]["num_workers"] = 17
    res_w = solve(over_workers)
    assert_valid_output_schema(res_w)
    assert res_w["status"] == "INVALID_INPUT"
    assert any(c["category"] == "SCHEMA_VIOLATION" for c in res_w["conflicts"])


def test_greedy_baseline_prefers_separation_and_relaxable_zones():
    from backend.solver.model import compute_greedy_baseline

    # Reference fixture: greedy baseline now avoids separating G5/G6 onto same table -> 0 baseline violations
    ref = load_ref()
    res = solve(ref)
    assert res["metrics"]["baseline_hard_violations"] == 0

    # Relaxable hard_zone_preferences: greedy picks T3 (quiet_corner) over T1/T2 (main_hall)
    rel_zone_in = load_ref()
    rel_zone_in["guests"] = [{"guest_id": "G1", "name": "G1", "family_group": "FA", "side": "bride"}]
    rel_zone_in["constraints"] = {
        "hard_zone_preferences": [
            {"constraint_id": "hz_rel", "guest_id": "G1", "preferred_zones": ["quiet_corner"], "relaxable": True}
        ]
    }
    data, errs = validate_and_normalize(rel_zone_in)
    assert data is not None and not errs
    pf = run_preflight(data)
    bl = compute_greedy_baseline(data, pf)
    assert bl is not None
    assert {a["table_id"]: a["guest_ids"] for a in bl}["T3"] == ["G1"]


def test_server_side_worker_override_and_synthetic_generator(monkeypatch):
    from backend.data_gen.generator import generate_wedding
    from backend.solver.input_validation import get_input_validator

    in_val = get_input_validator()
    for n in (30, 50):
        payload = generate_wedding(n, seed=42, max_solve_seconds=5.0, num_workers=1)
        assert list(in_val.iter_errors(payload)) == []
        res = solve(payload)
        assert_valid_output_schema(res)
        assert res["status"] in ("OPTIMAL", "FEASIBLE")

    # Server-side env override clamps out-of-range values to [1, 16] without failing
    monkeypatch.setenv("SHAADI_SOLVER_NUM_WORKERS", "64")
    res_env = solve(load_ref())
    assert_valid_output_schema(res_env)
    assert res_env["status"] == "OPTIMAL"


@pytest.mark.parametrize("bad_frac", [0.0, -0.1, 1.01, 2.0])
def test_invalid_strict_budget_fraction_raises(bad_frac: float):
    with pytest.raises(ValueError, match="strict_budget_fraction"):
        solve(load_ref(), strict_budget_fraction=bad_frac)
