"""Local FastAPI server wrapping the Shaadi Seating Solver."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend.data_gen.generator import generate_wedding
from backend.solver import solve
from backend.solver.input_validation import validate_and_normalize
from backend.solver.preflight import run_preflight
from backend.solver.validator import validate_and_score_assignment

_REF_FIXTURE = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "reference_10_guest.json"

app = FastAPI(title="Shaadi Seating Solver API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ValidateAssignmentRequest(BaseModel):
    """Payload for validating a manually adjusted seating assignment."""

    input: dict[str, Any]
    assignments: list[dict[str, Any]]


@app.get("/api/health")
def health() -> dict[str, str]:
    """Liveness check."""
    return {"status": "ok"}


@app.get("/api/sample")
def get_sample(guests: int = Query(default=10, ge=10, le=400)) -> dict[str, Any]:
    """Return the 10-guest reference fixture or a generated synthetic dataset."""
    if guests == 10:
        return json.loads(_REF_FIXTURE.read_text(encoding="utf-8"))
    return generate_wedding(guests, seed=42, max_solve_seconds=15.0, num_workers=4)


@app.post("/api/solve")
def solve_seating(payload: dict[str, Any]) -> dict[str, Any]:
    """Run the CP-SAT solver with server-configured worker count."""
    workers = int(os.environ.get("SHAADI_SOLVER_NUM_WORKERS", "4"))
    return solve(payload, server_num_workers=workers)


@app.post("/api/validate-assignment")
def validate_manual_assignment(req: ValidateAssignmentRequest) -> dict[str, Any]:
    """Independently validate a manually modified assignment against all constraints."""
    data, schema_conflicts = validate_and_normalize(req.input)
    if data is None:
        raise HTTPException(status_code=400, detail=schema_conflicts[0]["description"])

    preflight = run_preflight(data)
    if preflight.early_status == "INVALID_INPUT":
        raise HTTPException(status_code=400, detail=preflight.conflicts[0]["description"])

    try:
        metrics = validate_and_score_assignment(
            data, preflight, req.assignments, enforce_non_relaxable=True
        )
    except RuntimeError as exc:
        return {
            "valid": False,
            "error": str(exc),
            "hard_violations": None,
            "total_soft_penalty": None,
            "conflicts": [],
        }

    return {
        "valid": True,
        "error": None,
        "assigned_guests": metrics.assigned_guests,
        "tables_used": metrics.tables_used,
        "hard_violations": metrics.hard_violations,
        "total_soft_penalty": metrics.total_soft_penalty,
        "conflicts": metrics.conflicts,
    }
