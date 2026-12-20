"""Local and serverless FastAPI server wrapping the Shaadi Seating Solver."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from backend.data_gen.generator import generate_wedding
from backend.solver import solve
from backend.solver.input_validation import validate_and_normalize
from backend.solver.preflight import run_preflight
from backend.solver.validator import validate_and_score_assignment

_REF_FIXTURE = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "reference_10_guest.json"

_LOCAL_DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]


def _is_production_runtime() -> bool:
    """Return True when running in AWS Lambda or explicitly configured for production."""
    return bool(os.environ.get("AWS_LAMBDA_FUNCTION_NAME")) or (
        os.environ.get("SHAADI_ENV", "").strip().lower() == "production"
    )


def get_allowed_origins() -> list[str]:
    """Build CORS allow-origins, omitting localhost defaults in production."""
    extra_origins = [
        o.strip()
        for o in os.environ.get("SHAADI_CORS_ORIGINS", "").split(",")
        if o.strip()
    ]
    if _is_production_runtime():
        return list(dict.fromkeys(extra_origins))
    return list(dict.fromkeys([*_LOCAL_DEV_ORIGINS, *extra_origins]))


def build_cors_kwargs() -> dict[str, Any]:
    """Return CORS middleware options aligned with API Gateway HTTP API."""
    return {
        "allow_origins": get_allowed_origins(),
        "allow_credentials": False,
        "allow_methods": ["GET", "POST", "OPTIONS"],
        "allow_headers": ["Content-Type", "Authorization"],
    }


DEFAULT_MAX_BODY_BYTES = 1_048_576  # 1 MiB
DEFAULT_SERVER_SOLVE_CAP_SECONDS = 15.0
DEFAULT_SOLVER_NUM_WORKERS = 4


def _get_max_body_bytes() -> int:
    """Parse SHAADI_MAX_BODY_BYTES safely, falling back to DEFAULT_MAX_BODY_BYTES."""
    raw = os.environ.get("SHAADI_MAX_BODY_BYTES")
    if raw is None:
        return DEFAULT_MAX_BODY_BYTES
    try:
        parsed = int(raw)
    except ValueError:
        return DEFAULT_MAX_BODY_BYTES
    return parsed if parsed >= 1 else DEFAULT_MAX_BODY_BYTES


def _get_solver_num_workers() -> int:
    """Parse SHAADI_SOLVER_NUM_WORKERS safely, clamped to [1, 16]."""
    raw = os.environ.get("SHAADI_SOLVER_NUM_WORKERS")
    if raw is None:
        return DEFAULT_SOLVER_NUM_WORKERS
    try:
        parsed = int(raw)
    except ValueError:
        return DEFAULT_SOLVER_NUM_WORKERS
    return max(1, min(16, parsed))

app = FastAPI(title="Shaadi Seating Solver API", version="1.0.0")

app.add_middleware(CORSMiddleware, **build_cors_kwargs())


@app.middleware("http")
async def enforce_request_size_limit(request: Request, call_next: Any) -> Any:
    """Reject oversized request bodies with HTTP 413 instead of unbounded memory reads."""
    max_bytes = _get_max_body_bytes()
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            if int(content_length) > max_bytes:
                return JSONResponse(
                    status_code=413,
                    content={"detail": f"Request body exceeds maximum allowed size ({max_bytes} bytes)."},
                )
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})

    if request.method in {"POST", "PUT", "PATCH"}:
        chunks: list[bytes] = []
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > max_bytes:
                return JSONResponse(
                    status_code=413,
                    content={"detail": f"Request body exceeds maximum allowed size ({max_bytes} bytes)."},
                )
            chunks.append(chunk)
        request._body = b"".join(chunks)

    return await call_next(request)


class AssignmentItem(BaseModel):
    """Strict structure for one table assignment submitted for manual validation."""

    model_config = ConfigDict(extra="forbid")

    table_id: str = Field(min_length=1)
    table_name: str = Field(min_length=1)
    zone: str = Field(min_length=1)
    capacity: int = Field(ge=1)
    seats_used: int = Field(ge=0)
    guest_ids: list[str]


class ValidateAssignmentRequest(BaseModel):
    """Payload for validating a manually adjusted seating assignment."""

    model_config = ConfigDict(extra="forbid")

    input: dict[str, Any]
    assignments: list[AssignmentItem]


def _get_server_solve_cap() -> float:
    raw = os.environ.get("SHAADI_MAX_SOLVE_SECONDS", str(DEFAULT_SERVER_SOLVE_CAP_SECONDS))
    try:
        cap = float(raw)
    except ValueError:
        cap = DEFAULT_SERVER_SOLVE_CAP_SECONDS
    return max(1.0, min(25.0, cap))


def _apply_server_solve_cap(payload: dict[str, Any]) -> dict[str, Any]:
    """Clamp event.max_solve_seconds to the server-side production cap when valid."""
    cap = _get_server_solve_cap()
    event = payload.get("event")
    if not isinstance(event, dict):
        return payload

    requested = event.get("max_solve_seconds")
    if requested is None:
        return {**payload, "event": {**event, "max_solve_seconds": cap}}

    if isinstance(requested, (int, float)) and not isinstance(requested, bool) and 1 <= requested <= 25:
        return {**payload, "event": {**event, "max_solve_seconds": min(float(requested), cap)}}

    return payload


@app.get("/api/health")
def health() -> dict[str, Any]:
    """Liveness check and effective server runtime configuration."""
    return {
        "status": "ok",
        "max_solve_seconds_cap": _get_server_solve_cap(),
        "environment": "production" if _is_production_runtime() else "local",
    }


@app.get("/api/sample")
def get_sample(guests: int = Query(default=10, ge=10, le=400)) -> dict[str, Any]:
    """Return the 10-guest reference fixture or a generated synthetic dataset."""
    if guests == 10:
        return json.loads(_REF_FIXTURE.read_text(encoding="utf-8"))
    cap = _get_server_solve_cap()
    return generate_wedding(guests, seed=42, max_solve_seconds=cap, num_workers=4)


@app.post("/api/solve")
def solve_seating(payload: dict[str, Any]) -> dict[str, Any]:
    """Run the CP-SAT solver with server-configured worker count and solve-time cap."""
    workers = _get_solver_num_workers()
    capped_payload = _apply_server_solve_cap(payload)
    return solve(capped_payload, server_num_workers=workers)


@app.post("/api/validate-assignment")
def validate_manual_assignment(req: ValidateAssignmentRequest) -> dict[str, Any]:
    """Independently validate a manually modified assignment against all constraints.

    Semantics:
    - `valid` (`non_relaxable_valid`): True iff the assignment is structurally valid and
      satisfies all non-relaxable hard constraints (capacity, accessibility, pins,
      must_together, and non-relaxable hard_zone_preferences).
    - `hard_violations` (`relaxable_hard_violations`): Count of violated relaxable hard
      constraint IDs (must_separate and relaxable hard_zone_preferences).
    """
    data, schema_conflicts = validate_and_normalize(req.input)
    if data is None:
        raise HTTPException(status_code=400, detail=schema_conflicts[0]["description"])

    preflight = run_preflight(data)
    if preflight.early_status == "INVALID_INPUT":
        raise HTTPException(status_code=400, detail=preflight.conflicts[0]["description"])

    assignment_dicts = [item.model_dump() for item in req.assignments]
    try:
        metrics = validate_and_score_assignment(
            data, preflight, assignment_dicts, enforce_non_relaxable=True
        )
    except RuntimeError as exc:
        return {
            "valid": False,
            "non_relaxable_valid": False,
            "error": str(exc),
            "hard_violations": None,
            "relaxable_hard_violations": None,
            "total_soft_penalty": None,
            "conflicts": [],
            "validation_summary": f"Rejected: {exc}",
        }
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Malformed assignment payload: {exc}") from exc

    summary = (
        "All non-relaxable and relaxable hard constraints satisfied."
        if metrics.hard_violations == 0
        else (
            f"All non-relaxable hard constraints satisfied, but {metrics.hard_violations} "
            "relaxable hard constraint(s) are violated."
        )
    )
    return {
        "valid": True,
        "non_relaxable_valid": True,
        "error": None,
        "assigned_guests": metrics.assigned_guests,
        "tables_used": metrics.tables_used,
        "hard_violations": metrics.hard_violations,
        "relaxable_hard_violations": metrics.hard_violations,
        "total_soft_penalty": metrics.total_soft_penalty,
        "conflicts": metrics.conflicts,
        "validation_summary": summary,
    }
