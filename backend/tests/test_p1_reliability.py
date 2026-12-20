"""P1 reliability, baseline preservation, API validation matrix, and determinism tests."""

from __future__ import annotations

import copy
import csv
import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

import backend.app.main as main_mod
from backend.app.main import app
from backend.solver import solve
from backend.solver.input_validation import get_output_validator

client = TestClient(app)

_FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
_REF_10_PATH = _FIXTURES_DIR / "reference_10_guest.json"
_CSV_400_PATH = _FIXTURES_DIR / "shaadi_400_guests.csv"


def _load_ref_10() -> dict[str, Any]:
    return json.loads(_REF_10_PATH.read_text(encoding="utf-8"))


def _build_400_guest_25_table_baseline() -> dict[str, Any]:
    """Build the reproducible 400-guest, 25-table (capacity 16) production baseline payload."""
    ref = _load_ref_10()
    guests: list[dict[str, Any]] = []
    with _CSV_400_PATH.open(newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            guests.append(
                {
                    "guest_id": row["guest_id"],
                    "name": row["name"],
                    "family_group": row["family_group"],
                    "side": row["side"],
                    "age_group": row["age_group"],
                    "vip": row["vip"].lower() == "true",
                    "wheelchair_required": row["wheelchair_required"].lower() == "true",
                    "seats_required": int(row["seats_required"]),
                    "dietary": row["dietary"],
                    "party_id": row["party_id"] or None,
                    "pinned_table_id": row["pinned_table_id"] or None,
                }
            )

    zones = ["stage_front", "main_hall", "quiet_corner", "exit_near"]
    tables = [
        {
            "table_id": f"T{i}",
            "name": f"Table {i}",
            "zone": zones[(i - 1) % 4],
            "capacity": 16,
            "wheelchair_accessible": i <= 4,
        }
        for i in range(1, 26)
    ]

    return {
        "schema_version": "1.0.0",
        "event": {
            "event_id": "baseline-400-p1",
            "name": "Grand 400-Guest Wedding Baseline",
            "max_solve_seconds": 15,
            "random_seed": 42,
            "num_workers": 2,
            "allow_relaxation": True,
        },
        "tables": tables,
        "guests": guests,
        "constraints": {
            "must_together": [],
            "must_separate": [],
            "keep_together": [],
            "avoid_together": [],
            "hard_zone_preferences": [],
            "soft_zone_preferences": [],
            "soft_weights": copy.deepcopy(ref["constraints"]["soft_weights"]),
        },
    }


def _assert_valid_output_schema(result: dict[str, Any]) -> None:
    get_output_validator().validate(result)


def test_env_var_hardening_for_body_limit_and_workers(monkeypatch) -> None:
    monkeypatch.setenv("SHAADI_MAX_BODY_BYTES", "not-an-int")
    assert main_mod._get_max_body_bytes() == main_mod.DEFAULT_MAX_BODY_BYTES

    monkeypatch.setenv("SHAADI_MAX_BODY_BYTES", "0")
    assert main_mod._get_max_body_bytes() == main_mod.DEFAULT_MAX_BODY_BYTES

    monkeypatch.setenv("SHAADI_MAX_BODY_BYTES", "-5")
    assert main_mod._get_max_body_bytes() == main_mod.DEFAULT_MAX_BODY_BYTES

    monkeypatch.setenv("SHAADI_MAX_BODY_BYTES", "2048")
    assert main_mod._get_max_body_bytes() == 2048

    monkeypatch.setenv("SHAADI_SOLVER_NUM_WORKERS", "bad-workers")
    assert main_mod._get_solver_num_workers() == main_mod.DEFAULT_SOLVER_NUM_WORKERS

    monkeypatch.setenv("SHAADI_SOLVER_NUM_WORKERS", "99")
    assert main_mod._get_solver_num_workers() == 16

    monkeypatch.setenv("SHAADI_SOLVER_NUM_WORKERS", "0")
    assert main_mod._get_solver_num_workers() == 1

    monkeypatch.setenv("SHAADI_SOLVER_NUM_WORKERS", "-5")
    assert main_mod._get_solver_num_workers() == 1

    # Invalid env vars must not cause HTTP 500 on /api/solve
    monkeypatch.setenv("SHAADI_MAX_BODY_BYTES", "invalid")
    monkeypatch.setenv("SHAADI_SOLVER_NUM_WORKERS", "invalid")
    res = client.post("/api/solve", json=_load_ref_10())
    assert res.status_code == 200
    assert res.json()["status"] == "OPTIMAL"


def test_400_guest_production_baseline_invariants() -> None:
    payload = _build_400_guest_25_table_baseline()
    result = solve(payload, server_num_workers=2)
    _assert_valid_output_schema(result)

    assert result["status"] in ("OPTIMAL", "FEASIBLE")
    assert result["relaxation_applied"] is False

    metrics = result["metrics"]
    assert metrics["total_guests"] == 400
    assert metrics["assigned_guests"] == 400
    assert metrics["tables_used"] == 25
    assert metrics["hard_violations"] == 0
    assert metrics["total_soft_penalty"] is not None
    assert metrics["baseline_total_soft_penalty"] is not None
    assert metrics["total_soft_penalty"] <= metrics["baseline_total_soft_penalty"]

    # Every guest assigned exactly once; table capacities never exceeded
    table_caps = {t["table_id"]: t["capacity"] for t in payload["tables"]}
    guest_seats = {g["guest_id"]: g["seats_required"] for g in payload["guests"]}
    seen_guests: list[str] = []
    for assignment in result["assignments"]:
        tid = assignment["table_id"]
        assert assignment["seats_used"] <= table_caps[tid]
        assert assignment["seats_used"] == sum(guest_seats[gid] for gid in assignment["guest_ids"])
        seen_guests.extend(assignment["guest_ids"])
    assert len(seen_guests) == 400
    assert len(set(seen_guests)) == 400


def test_single_worker_solver_determinism() -> None:
    payload = _load_ref_10()
    payload["event"]["random_seed"] = 42
    r1 = solve(payload, server_num_workers=1)
    r2 = solve(payload, server_num_workers=1)

    _assert_valid_output_schema(r1)
    _assert_valid_output_schema(r2)
    assert r1["status"] == r2["status"] == "OPTIMAL"
    assert r1["relaxation_applied"] == r2["relaxation_applied"]
    assert r1["objective"] == r2["objective"]
    assert r1["best_bound"] == r2["best_bound"]
    assert r1["metrics"] == r2["metrics"]
    assert r1["assignments"] == r2["assignments"]
    assert r1["conflicts"] == r2["conflicts"]
    assert r1["warnings"] == r2["warnings"]


def test_api_solve_input_validation_matrix() -> None:
    base = _load_ref_10()

    # 1. Empty object -> INVALID_INPUT
    r_empty = client.post("/api/solve", json={})
    assert r_empty.status_code == 200
    assert r_empty.json()["status"] == "INVALID_INPUT"
    assert r_empty.json()["conflicts"][0]["category"] == "SCHEMA_VIOLATION"
    _assert_valid_output_schema(r_empty.json())

    # 2. Non-object JSON array and malformed JSON syntax -> HTTP 422
    r_array = client.post("/api/solve", json=[1, 2, 3])
    assert r_array.status_code == 422

    r_bad_json = client.post(
        "/api/solve",
        content=b"{bad json",
        headers={"Content-Type": "application/json"},
    )
    assert r_bad_json.status_code == 422

    # 3. Invalid Content-Length header -> HTTP 400
    r_bad_cl = client.post(
        "/api/solve",
        content=b"{}",
        headers={"Content-Type": "application/json", "Content-Length": "abc"},
    )
    assert r_bad_cl.status_code == 400

    # 4. Missing required top-level fields -> INVALID_INPUT
    for missing_key in ("event", "tables", "guests", "constraints"):
        p = copy.deepcopy(base)
        p.pop(missing_key)
        res = client.post("/api/solve", json=p)
        assert res.status_code == 200
        assert res.json()["status"] == "INVALID_INPUT"
        _assert_valid_output_schema(res.json())

    # 5. Duplicate guest_id and duplicate table_id -> INVALID_INPUT (DUPLICATE_ID)
    p_dup_guest = copy.deepcopy(base)
    p_dup_guest["guests"].append(copy.deepcopy(p_dup_guest["guests"][0]))
    r_dup_g = client.post("/api/solve", json=p_dup_guest)
    assert r_dup_g.status_code == 200
    assert r_dup_g.json()["status"] == "INVALID_INPUT"
    assert any(c["category"] == "DUPLICATE_ID" for c in r_dup_g.json()["conflicts"])

    p_dup_table = copy.deepcopy(base)
    p_dup_table["tables"].append(copy.deepcopy(p_dup_table["tables"][0]))
    r_dup_t = client.post("/api/solve", json=p_dup_table)
    assert r_dup_t.status_code == 200
    assert r_dup_t.json()["status"] == "INVALID_INPUT"
    assert any(c["category"] == "DUPLICATE_ID" for c in r_dup_t.json()["conflicts"])

    # 6. Invalid table capacity (0 and 25) -> INVALID_INPUT (SCHEMA_VIOLATION)
    for bad_cap in (0, 25):
        p_cap = copy.deepcopy(base)
        p_cap["tables"][0]["capacity"] = bad_cap
        r_cap = client.post("/api/solve", json=p_cap)
        assert r_cap.status_code == 200
        assert r_cap.json()["status"] == "INVALID_INPUT"
        assert r_cap.json()["conflicts"][0]["category"] == "SCHEMA_VIOLATION"

    # 7. Total capacity smaller than guest count -> INFEASIBLE (CAPACITY_SHORTFALL), NOT INVALID_INPUT
    p_short = copy.deepcopy(base)
    for t in p_short["tables"]:
        t["capacity"] = 2  # 3 * 2 = 6 < 10 guests
    r_short = client.post("/api/solve", json=p_short)
    assert r_short.status_code == 200
    assert r_short.json()["status"] == "INFEASIBLE"
    assert any(c["category"] == "CAPACITY_SHORTFALL" for c in r_short.json()["conflicts"])
    _assert_valid_output_schema(r_short.json())

    # 8. Unknown guest references across constraint types -> INVALID_INPUT (UNKNOWN_REFERENCE)
    for c_key, item in (
        ("must_together", {"constraint_id": "u1", "guest_a": "G1", "guest_b": "G_MISSING"}),
        ("must_separate", {"constraint_id": "u2", "guest_a": "G_MISSING", "guest_b": "G2"}),
        ("keep_together", {"constraint_id": "u3", "guest_a": "G1", "guest_b": "G_MISSING"}),
        ("avoid_together", {"constraint_id": "u4", "guest_a": "G_MISSING", "guest_b": "G2"}),
        (
            "hard_zone_preferences",
            {"constraint_id": "u5", "guest_id": "G_MISSING", "preferred_zones": ["stage_front"]},
        ),
        (
            "soft_zone_preferences",
            {"constraint_id": "u6", "guest_id": "G_MISSING", "preferred_zones": ["stage_front"]},
        ),
    ):
        p_unk = copy.deepcopy(base)
        p_unk["constraints"][c_key].append(item)
        r_unk = client.post("/api/solve", json=p_unk)
        assert r_unk.status_code == 200
        assert r_unk.json()["status"] == "INVALID_INPUT"
        assert any(c["category"] == "UNKNOWN_REFERENCE" for c in r_unk.json()["conflicts"])

    # 9. Invalid zone preferences -> INVALID_INPUT (SCHEMA_VIOLATION)
    p_bad_zone = copy.deepcopy(base)
    p_bad_zone["constraints"]["hard_zone_preferences"].append(
        {"constraint_id": "hz_bad", "guest_id": "G1", "preferred_zones": ["rooftop"]}
    )
    r_bad_zone = client.post("/api/solve", json=p_bad_zone)
    assert r_bad_zone.status_code == 200
    assert r_bad_zone.json()["status"] == "INVALID_INPUT"
    assert r_bad_zone.json()["conflicts"][0]["category"] == "SCHEMA_VIOLATION"

    p_empty_zone = copy.deepcopy(base)
    p_empty_zone["constraints"]["soft_zone_preferences"].append(
        {"constraint_id": "sz_empty", "guest_id": "G1", "preferred_zones": []}
    )
    r_empty_zone = client.post("/api/solve", json=p_empty_zone)
    assert r_empty_zone.status_code == 200
    assert r_empty_zone.json()["status"] == "INVALID_INPUT"

    # 10. Invalid numerical boundary values -> INVALID_INPUT
    for mutator in (
        lambda p: p["event"].__setitem__("max_solve_seconds", 0),
        lambda p: p["event"].__setitem__("max_solve_seconds", 26),
        lambda p: p["guests"][0].__setitem__("seats_required", 0),
        lambda p: p["guests"][0].__setitem__("seats_required", 5),
        lambda p: p["constraints"]["soft_weights"].__setitem__("family_cohesion", -1),
    ):
        p_num = copy.deepcopy(base)
        mutator(p_num)
        r_num = client.post("/api/solve", json=p_num)
        assert r_num.status_code == 200
        assert r_num.json()["status"] == "INVALID_INPUT"


def test_contradictory_must_together_and_must_separate_both_relaxation_modes() -> None:
    # A. must_together + must_separate on the same pair is a UNIT_CONTRADICTION -> INVALID_INPUT
    # regardless of allow_relaxation.
    base_unit_contra = _load_ref_10()
    base_unit_contra["constraints"]["must_together"].append(
        {"constraint_id": "mt_conflict", "guest_a": "G1", "guest_b": "G4"}
    )
    base_unit_contra["constraints"]["must_separate"].append(
        {"constraint_id": "ms_conflict", "guest_a": "G1", "guest_b": "G4"}
    )
    for relax_flag in (True, False):
        p_uc = copy.deepcopy(base_unit_contra)
        p_uc["event"]["allow_relaxation"] = relax_flag
        r_uc = client.post("/api/solve", json=p_uc)
        assert r_uc.status_code == 200
        out_uc = r_uc.json()
        _assert_valid_output_schema(out_uc)
        assert out_uc["status"] == "INVALID_INPUT"
        assert any(c["category"] == "UNIT_CONTRADICTION" for c in out_uc["conflicts"])

    # B. Relaxable separation conflict (two distinct units pinned to the same table with must_separate)
    base_sep = _load_ref_10()
    for g in base_sep["guests"]:
        if g["guest_id"] in ("G1", "G4"):
            g["pinned_table_id"] = "T1"
    base_sep["constraints"]["must_separate"].append(
        {"constraint_id": "ms_pin_conflict", "guest_a": "G1", "guest_b": "G4"}
    )

    p_relax = copy.deepcopy(base_sep)
    p_relax["event"]["allow_relaxation"] = True
    r_relax = client.post("/api/solve", json=p_relax)
    assert r_relax.status_code == 200
    out_relax = r_relax.json()
    _assert_valid_output_schema(out_relax)
    assert out_relax["status"] in ("OPTIMAL", "FEASIBLE")
    assert out_relax["relaxation_applied"] is True
    assert out_relax["metrics"]["hard_violations"] >= 1

    p_strict = copy.deepcopy(base_sep)
    p_strict["event"]["allow_relaxation"] = False
    r_strict = client.post("/api/solve", json=p_strict)
    assert r_strict.status_code == 200
    out_strict = r_strict.json()
    _assert_valid_output_schema(out_strict)
    assert out_strict["status"] == "INFEASIBLE"
    assert out_strict["relaxation_applied"] is False
    assert any(c["category"] in ("SEPARATION_CONFLICT", "STRICT_INFEASIBLE") for c in out_strict["conflicts"])
