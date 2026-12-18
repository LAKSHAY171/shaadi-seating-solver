"""Tests for the FastAPI wrapper endpoints."""

from __future__ import annotations

import copy

from fastapi.testclient import TestClient

from backend.app.main import app

client = TestClient(app)


def test_health_and_sample():
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json() == {"status": "ok"}

    r_sample = client.get("/api/sample?guests=10")
    assert r_sample.status_code == 200
    assert len(r_sample.json()["guests"]) == 10


def test_solve_and_validate_manual_reassignment():
    sample = client.get("/api/sample?guests=10").json()
    r_solve = client.post("/api/solve", json=sample)
    assert r_solve.status_code == 200
    solved = r_solve.json()
    assert solved["status"] == "OPTIMAL"

    # Valid manual reassignment: actually move G7 and G8 from whichever table they are on to the other non-T1 table
    moved_assign = copy.deepcopy(solved["assignments"])
    src_idx = next(i for i, a in enumerate(moved_assign) if "G7" in a["guest_ids"])
    dst_idx = 2 if src_idx == 1 else 1
    for gid in ("G7", "G8"):
        moved_assign[src_idx]["guest_ids"].remove(gid)
        moved_assign[src_idx]["seats_used"] -= 1
        moved_assign[dst_idx]["guest_ids"].append(gid)
        moved_assign[dst_idx]["seats_used"] += 1

    r_val_ok = client.post("/api/validate-assignment", json={"input": sample, "assignments": moved_assign})
    assert r_val_ok.status_code == 200
    body_ok = r_val_ok.json()
    assert body_ok["valid"] is True
    assert body_ok["hard_violations"] == 0
    assert body_ok["total_soft_penalty"] == 0
    assert body_ok["tables_used"] == 3

    # Invalid manual reassignment: move G4 (wheelchair) to T3 (not accessible, has space) -> valid: False
    bad_assign = copy.deepcopy(solved["assignments"])
    bad_assign[0]["guest_ids"].remove("G4")
    bad_assign[0]["seats_used"] -= 1
    bad_assign[2]["guest_ids"].append("G4")
    bad_assign[2]["seats_used"] += 1
    r_val_bad = client.post("/api/validate-assignment", json={"input": sample, "assignments": bad_assign})
    assert r_val_bad.status_code == 200
    assert r_val_bad.json()["valid"] is False
    assert "non-accessible" in r_val_bad.json()["error"]


def test_merged_unit_movement_and_invalid_reference_edge_cases():
    sample = client.get("/api/sample?guests=10").json()
    # Add a must_together between G7 and G8 and an empty T3 (moving G6/G10 to T2? No, make T3 cap 6)
    sample["tables"][2]["capacity"] = 6
    sample["constraints"]["must_together"] = [{"constraint_id": "mt_7_8", "guest_a": "G7", "guest_b": "G8"}]
    solved = client.post("/api/solve", json=sample).json()
    assert solved["status"] == "OPTIMAL"

    # Splitting a merged unit (move only G1 out of P1={G1,G2,G3} to T3) -> valid: False
    split_assign = copy.deepcopy(solved["assignments"])
    split_assign[0]["guest_ids"].remove("G1")
    split_assign[0]["seats_used"] -= 1
    split_assign[2]["guest_ids"].append("G1")
    split_assign[2]["seats_used"] += 1
    r_split = client.post("/api/validate-assignment", json={"input": sample, "assignments": split_assign})
    assert r_split.status_code == 200
    assert r_split.json()["valid"] is False
    assert "split across tables" in r_split.json()["error"]

    # Moving entire merged unit {G7, G8} together -> valid: True
    src_idx = next(i for i, a in enumerate(solved["assignments"]) if "G7" in a["guest_ids"])
    dst_idx = 2 if src_idx == 1 else 1
    if solved["assignments"][dst_idx]["seats_used"] + 2 <= solved["assignments"][dst_idx]["capacity"]:
        unit_assign = copy.deepcopy(solved["assignments"])
        for gid in ("G7", "G8"):
            unit_assign[src_idx]["guest_ids"].remove(gid)
            unit_assign[src_idx]["seats_used"] -= 1
            unit_assign[dst_idx]["guest_ids"].append(gid)
            unit_assign[dst_idx]["seats_used"] += 1
        r_unit = client.post("/api/validate-assignment", json={"input": sample, "assignments": unit_assign})
        assert r_unit.status_code == 200
        assert r_unit.json()["valid"] is True

    # Invalid reference after uncleaned deletion -> HTTP 400
    broken = copy.deepcopy(sample)
    broken["guests"] = [g for g in broken["guests"] if g["guest_id"] != "G7"]
    r_broken = client.post("/api/validate-assignment", json={"input": broken, "assignments": solved["assignments"]})
    assert r_broken.status_code == 400


def test_malformed_manual_assignment_returns_422_not_500():
    sample = client.get("/api/sample?guests=10").json()
    malformed_cases = [
        [{"table_id": "T1"}],  # missing required fields
        [{"table_id": "T1", "table_name": "T1", "zone": "main_hall", "capacity": 4, "seats_used": -1, "guest_ids": []}],
        [{"table_id": "T1", "table_name": "T1", "zone": "main_hall", "capacity": 0, "seats_used": 0, "guest_ids": []}],
        [{"table_id": "T1", "table_name": "T1", "zone": "main_hall", "capacity": 4, "seats_used": 0, "guest_ids": "G1"}],
        [{"table_id": "T1", "table_name": "T1", "zone": "main_hall", "capacity": 4, "seats_used": 0, "guest_ids": [], "extra": 1}],
    ]
    for bad_assignments in malformed_cases:
        res = client.post("/api/validate-assignment", json={"input": sample, "assignments": bad_assignments})
        assert res.status_code == 422


def test_request_body_size_limit_returns_413(monkeypatch):
    monkeypatch.setenv("SHAADI_MAX_BODY_BYTES", "256")
    sample = client.get("/api/sample?guests=10").json()
    res = client.post("/api/solve", json=sample)
    assert res.status_code == 413
    assert "exceeds maximum allowed size" in res.json()["detail"]


def test_server_solve_cap_and_validation_semantics(monkeypatch):
    monkeypatch.setenv("SHAADI_MAX_SOLVE_SECONDS", "15")
    sample = client.get("/api/sample?guests=10").json()
    sample["event"]["max_solve_seconds"] = 25
    res = client.post("/api/solve", json=sample)
    assert res.status_code == 200
    solved = res.json()
    assert solved["status"] == "OPTIMAL"

    # Violate relaxable must_separate (G5, G6) by moving G5 from T2 to T3 -> valid=True, hard_violations=1
    moved = copy.deepcopy(solved["assignments"])
    t2 = next(a for a in moved if a["table_id"] == "T2")
    t3 = next(a for a in moved if a["table_id"] == "T3")
    t2["guest_ids"].remove("G5")
    t2["seats_used"] -= 1
    t3["guest_ids"].append("G5")
    t3["seats_used"] += 1

    r_val = client.post("/api/validate-assignment", json={"input": sample, "assignments": moved})
    assert r_val.status_code == 200
    body = r_val.json()
    assert body["valid"] is True
    assert body["non_relaxable_valid"] is True
    assert body["hard_violations"] == 1
    assert body["relaxable_hard_violations"] == 1
    assert "relaxable hard constraint" in body["validation_summary"]
