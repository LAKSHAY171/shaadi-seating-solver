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

    # Valid manual reassignment: swap G7+G8 from T2 to T3 (stays valid, 0 violations)
    valid_assign = copy.deepcopy(solved["assignments"])
    r_val_ok = client.post("/api/validate-assignment", json={"input": sample, "assignments": valid_assign})
    assert r_val_ok.status_code == 200
    assert r_val_ok.json()["valid"] is True
    assert r_val_ok.json()["hard_violations"] == 0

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
