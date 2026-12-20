"""Tests for the FastAPI wrapper endpoints."""

from __future__ import annotations

import copy

from fastapi.testclient import TestClient

from backend.app.main import app

client = TestClient(app)


def test_health_and_sample():
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    health_data = r_health.json()
    assert health_data["status"] == "ok"
    assert health_data["max_solve_seconds_cap"] == 15.0
    assert health_data["environment"] in {"local", "production"}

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

    # With Content-Length header
    res = client.post("/api/solve", json=sample)
    assert res.status_code == 413
    assert "exceeds maximum allowed size" in res.json()["detail"]

    # Streaming body without Content-Length header (chunked abort during stream read)
    def oversized_stream():
        yield b'{"event":'
        yield b'"' + (b"a" * 300) + b'"}'

    res_stream = client.post(
        "/api/solve",
        content=oversized_stream(),
        headers={"Content-Type": "application/json"},
    )
    assert res_stream.status_code == 413
    assert "exceeds maximum allowed size" in res_stream.json()["detail"]


def test_server_solve_cap_clamps_and_handles_invalid_env(monkeypatch):
    import backend.app.main as main_mod

    monkeypatch.setenv("SHAADI_MAX_SOLVE_SECONDS", "15")
    sample = client.get("/api/sample?guests=10").json()

    captured: list[float | None] = []

    def fake_solve(payload, server_num_workers=None):
        captured.append(payload["event"].get("max_solve_seconds"))
        return {"status": "OPTIMAL"}

    monkeypatch.setattr(main_mod, "solve", fake_solve)

    # Requested 25s with cap 15s -> clamped to 15.0
    p25 = copy.deepcopy(sample)
    p25["event"]["max_solve_seconds"] = 25
    assert client.post("/api/solve", json=p25).status_code == 200
    assert captured[-1] == 15.0

    # Requested 10s with cap 15s -> preserved as 10.0
    p10 = copy.deepcopy(sample)
    p10["event"]["max_solve_seconds"] = 10
    assert client.post("/api/solve", json=p10).status_code == 200
    assert captured[-1] == 10.0

    # Missing max_solve_seconds with cap 15s -> defaulted to 15.0
    p_missing = copy.deepcopy(sample)
    p_missing["event"].pop("max_solve_seconds", None)
    assert client.post("/api/solve", json=p_missing).status_code == 200
    assert captured[-1] == 15.0

    # Invalid server environment value -> falls back to default 15.0s cap
    monkeypatch.setenv("SHAADI_MAX_SOLVE_SECONDS", "not-a-number")
    assert main_mod._get_server_solve_cap() == 15.0
    assert main_mod._apply_server_solve_cap(p25)["event"]["max_solve_seconds"] == 15.0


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


def test_400_guest_csv_25_table_end_to_end_solve_and_validate():
    import csv
    from collections import Counter
    from pathlib import Path

    csv_path = Path(__file__).resolve().parent / "fixtures" / "shaadi_400_guests.csv"
    with csv_path.open("r", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    assert len(rows) == 400
    assert len({r["guest_id"] for r in rows}) == 400
    assert len(Counter(r["party_id"] for r in rows)) == 100
    assert set(Counter(r["party_id"] for r in rows).values()) == {4}
    assert len(Counter(r["family_group"] for r in rows)) == 20
    assert sum(1 for r in rows if r["wheelchair_required"].lower() == "true") == 6

    guests = [
        {
            "guest_id": r["guest_id"],
            "name": r["name"],
            "family_group": r["family_group"],
            "side": r["side"],
            "age_group": r["age_group"],
            "vip": r["vip"].lower() == "true",
            "wheelchair_required": r["wheelchair_required"].lower() == "true",
            "seats_required": int(r["seats_required"]),
            "dietary": r["dietary"],
            "party_id": r["party_id"] or None,
            "pinned_table_id": r["pinned_table_id"] or None,
        }
        for r in rows
    ]

    zones = ["stage_front"] * 5 + ["main_hall"] * 10 + ["quiet_corner"] * 5 + ["exit_near"] * 5
    tables = [
        {
            "table_id": f"T{101 + i}",
            "name": f"Table {101 + i}",
            "capacity": 16,
            "zone": zones[i],
            "wheelchair_accessible": i < 2,
        }
        for i in range(25)
    ]

    payload = {
        "schema_version": "1.0.0",
        "event": {
            "event_id": "grand-400-regression",
            "name": "Grand 400-Guest Wedding",
            "max_solve_seconds": 15,
            "random_seed": 42,
            "num_workers": 4,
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
            "soft_weights": {
                "family_cohesion": 10,
                "vip_stage_proximity": 8,
                "elder_preference": 6,
                "dietary_grouping": 3,
                "keep_together_default": 8,
                "avoid_together_default": 12,
                "soft_zone_preference_default": 5,
                "table_balance": 0,
            },
        },
    }

    r_solve = client.post("/api/solve", json=payload)
    assert r_solve.status_code == 200
    out = r_solve.json()
    assert out["status"] in ("OPTIMAL", "FEASIBLE")
    assert out["relaxation_applied"] is False
    assert out["metrics"]["assigned_guests"] == 400
    assert out["metrics"]["tables_used"] == 25
    assert out["metrics"]["hard_violations"] == 0

    guest_to_table = {}
    for a in out["assignments"]:
        assert a["seats_used"] == 16
        for gid in a["guest_ids"]:
            guest_to_table[gid] = a["table_id"]
    assert len(guest_to_table) == 400

    party_tables = {}
    for g in guests:
        party_tables.setdefault(g["party_id"], set()).add(guest_to_table[g["guest_id"]])
    assert all(len(ts) == 1 for ts in party_tables.values())

    acc_tables = {t["table_id"] for t in tables if t["wheelchair_accessible"]}
    for g in guests:
        if g["wheelchair_required"]:
            assert guest_to_table[g["guest_id"]] in acc_tables

    r_val = client.post("/api/validate-assignment", json={"input": payload, "assignments": out["assignments"]})
    assert r_val.status_code == 200
    v = r_val.json()
    assert v["valid"] is True
    assert v["non_relaxable_valid"] is True
    assert v["hard_violations"] == 0
    assert v["assigned_guests"] == 400
    assert v["tables_used"] == 25


def test_cors_origins_local_vs_production(monkeypatch):
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from backend.app.main import build_cors_kwargs, get_allowed_origins

    monkeypatch.delenv("AWS_LAMBDA_FUNCTION_NAME", raising=False)
    monkeypatch.delenv("SHAADI_ENV", raising=False)
    monkeypatch.setenv("SHAADI_CORS_ORIGINS", "https://main.d3immsh481egrm.amplifyapp.com")

    local_origins = get_allowed_origins()
    assert "http://localhost:5173" in local_origins
    assert "http://127.0.0.1:5173" in local_origins
    assert "https://main.d3immsh481egrm.amplifyapp.com" in local_origins

    local_app = FastAPI()
    local_app.add_middleware(CORSMiddleware, **build_cors_kwargs())

    @local_app.get("/api/health")
    def _lh():
        return {"status": "ok"}

    local_client = TestClient(local_app)
    r_local_ok = local_client.options(
        "/api/health",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert r_local_ok.headers.get("access-control-allow-origin") == "http://localhost:5173"

    r_local_evil = local_client.options(
        "/api/health",
        headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in r_local_evil.headers

    monkeypatch.setenv("AWS_LAMBDA_FUNCTION_NAME", "shaadi-seating-solver-solver")
    prod_origins = get_allowed_origins()
    assert prod_origins == ["https://main.d3immsh481egrm.amplifyapp.com"]

    cors_kwargs = build_cors_kwargs()
    assert cors_kwargs["allow_credentials"] is False
    assert cors_kwargs["allow_methods"] == ["GET", "POST", "OPTIONS"]
    assert cors_kwargs["allow_headers"] == ["Content-Type", "Authorization"]

    test_app = FastAPI()
    test_app.add_middleware(CORSMiddleware, **cors_kwargs)

    @test_app.get("/api/health")
    def _h():
        return {"status": "ok"}

    prod_client = TestClient(test_app)
    r_local = prod_client.options(
        "/api/health",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in r_local.headers

    r_amp = prod_client.options(
        "/api/health",
        headers={
            "Origin": "https://main.d3immsh481egrm.amplifyapp.com",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert r_amp.headers.get("access-control-allow-origin") == "https://main.d3immsh481egrm.amplifyapp.com"


def test_health_reflects_configured_cap_and_environment(monkeypatch):
    monkeypatch.setenv("SHAADI_MAX_SOLVE_SECONDS", "12")
    monkeypatch.setenv("AWS_LAMBDA_FUNCTION_NAME", "shaadi-seating-solver-solver")
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {
        "status": "ok",
        "max_solve_seconds_cap": 12.0,
        "environment": "production",
    }
