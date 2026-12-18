"""Main public solve(wedding_input) -> SeatingResult entrypoint."""

from __future__ import annotations

import os
import time
from typing import Any

from ortools.sat.python import cp_model

from backend.solver.input_validation import validate_and_normalize
from backend.solver.model import compute_greedy_baseline, run_cpsat_phase
from backend.solver.preflight import run_preflight
from backend.solver.validator import validate_and_score_assignment, verify_objective_semantics

SCHEMA_VERSION = "1.0.0"
PROVISIONAL_OVERHEAD_SECONDS = 0.5


def _elapsed_ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000.0, 3)


def _no_assignment_result(
    event_id: str,
    status: str,
    total_guests: int,
    solve_time_ms: float,
    conflicts: list[dict[str, Any]],
    warnings: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "event_id": event_id,
        "status": status,
        "relaxation_applied": False,
        "solve_time_ms": solve_time_ms,
        "objective": None,
        "best_bound": None,
        "metrics": {
            "total_guests": total_guests,
            "assigned_guests": 0,
            "tables_used": 0,
            "hard_violations": None,
            "total_soft_penalty": None,
            "baseline_hard_violations": None,
            "baseline_total_soft_penalty": None,
        },
        "assignments": [],
        "conflicts": conflicts,
        "warnings": warnings,
    }


def solve(
    wedding_input: dict[str, Any],
    *,
    server_num_workers: int | None = None,
    strict_budget_fraction: float = 0.85,
) -> dict[str, Any]:
    """Solve the wedding seating problem according to docs/CONSTRAINT_SPEC.md."""
    if not (0.0 < strict_budget_fraction <= 1.0):
        raise ValueError(
            f"strict_budget_fraction must be in (0.0, 1.0], got {strict_budget_fraction!r}."
        )
    start_time = time.perf_counter()

    data, schema_conflicts = validate_and_normalize(wedding_input)
    if data is None:
        raw_event_id = (
            str(wedding_input["event"]["event_id"])
            if isinstance(wedding_input, dict)
            and isinstance(wedding_input.get("event"), dict)
            and wedding_input["event"].get("event_id")
            else "unknown"
        )
        raw_total_guests = (
            len(wedding_input["guests"])
            if isinstance(wedding_input, dict) and isinstance(wedding_input.get("guests"), list)
            else 0
        )
        return _no_assignment_result(
            raw_event_id, "INVALID_INPUT", raw_total_guests, _elapsed_ms(start_time), schema_conflicts, []
        )

    event = data["event"]
    event_id = event["event_id"]
    total_guests = len(data["guests"])

    # H-1: Allow server-side worker override (env or kwarg), clamped to [1, 16]
    env_workers = os.environ.get("SHAADI_SOLVER_NUM_WORKERS")
    if server_num_workers is not None:
        event["num_workers"] = max(1, min(16, int(server_num_workers)))
    elif env_workers is not None:
        event["num_workers"] = max(1, min(16, int(env_workers)))

    preflight = run_preflight(data)
    if preflight.early_status is not None:
        return _no_assignment_result(
            event_id,
            preflight.early_status,
            total_guests,
            _elapsed_ms(start_time),
            preflight.conflicts,
            preflight.warnings,
        )

    # Greedy baseline (non-relaxable hard constraints only)
    baseline_assignments = compute_greedy_baseline(data, preflight)
    baseline_hv: int | None = None
    baseline_soft: int | None = None
    if baseline_assignments is not None:
        b_metrics = validate_and_score_assignment(data, preflight, baseline_assignments, enforce_non_relaxable=True)
        baseline_hv = b_metrics.hard_violations
        baseline_soft = b_metrics.total_soft_penalty

    # Time budget allocation
    total_budget = max(0.5, float(event["max_solve_seconds"]) - PROVISIONAL_OVERHEAD_SECONDS)
    allow_relaxation = bool(event["allow_relaxation"])

    relaxation_applied = False
    cp_result = None

    if preflight.skip_strict_to_relaxed:
        # Preflight separation conflict proved strict infeasibility; proceed directly to relaxed
        cp_result = run_cpsat_phase(data, preflight, total_budget, relaxed=True)
        if cp_result.cp_status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            relaxation_applied = True
        elif cp_result.cp_status == cp_model.INFEASIBLE:
            return _no_assignment_result(
                event_id,
                "INFEASIBLE",
                total_guests,
                _elapsed_ms(start_time),
                [
                    {
                        "conflict_id": "relaxed_infeasible",
                        "constraint_ids": [],
                        "severity": "hard",
                        "category": "RELAXED_INFEASIBLE",
                        "description": "Preflight proved strict infeasibility and relaxed model also proved infeasible.",
                        "involved_guest_ids": [],
                        "suggested_relaxation": None,
                    }
                ],
                preflight.warnings,
            )
        elif cp_result.cp_status == cp_model.UNKNOWN:
            return _no_assignment_result(
                event_id,
                "UNKNOWN",
                total_guests,
                _elapsed_ms(start_time),
                [
                    {
                        "conflict_id": "strict_infeasible_relax_timeout",
                        "constraint_ids": [],
                        "severity": "hard",
                        "category": "STRICT_INFEASIBLE_RELAX_TIMEOUT",
                        "description": "Preflight proved strict infeasibility, and relaxed phase timed out without a solution.",
                        "involved_guest_ids": [],
                        "suggested_relaxation": None,
                    }
                ],
                preflight.warnings,
            )
        else:
            raise RuntimeError(f"Unexpected CP-SAT status {cp_result.cp_status} in relaxed phase.")
    else:
        strict_budget = total_budget * strict_budget_fraction if (allow_relaxation and preflight.num_relaxable > 0) else total_budget
        strict_start = time.perf_counter()
        strict_res = run_cpsat_phase(data, preflight, strict_budget, relaxed=False)
        strict_elapsed = time.perf_counter() - strict_start

        if strict_res.cp_status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            cp_result = strict_res
        elif strict_res.cp_status == cp_model.UNKNOWN:
            return _no_assignment_result(
                event_id,
                "UNKNOWN",
                total_guests,
                _elapsed_ms(start_time),
                [
                    {
                        "conflict_id": "solver_timeout",
                        "constraint_ids": [],
                        "severity": "hard",
                        "category": "SOLVER_TIMEOUT",
                        "description": "Strict solve timed out without finding a valid assignment or proving infeasibility.",
                        "involved_guest_ids": [],
                        "suggested_relaxation": None,
                    }
                ],
                preflight.warnings,
            )
        elif strict_res.cp_status == cp_model.INFEASIBLE:
            if not allow_relaxation or preflight.num_relaxable == 0:
                return _no_assignment_result(
                    event_id,
                    "INFEASIBLE",
                    total_guests,
                    _elapsed_ms(start_time),
                    [
                        {
                            "conflict_id": "strict_infeasible",
                            "constraint_ids": [],
                            "severity": "hard",
                            "category": "STRICT_INFEASIBLE",
                            "description": "Strict solve proved infeasible and relaxation is disabled or no relaxable constraints exist.",
                            "involved_guest_ids": [],
                            "suggested_relaxation": "Enable allow_relaxation or loosen hard constraints.",
                        }
                    ],
                    preflight.warnings,
                )

            remaining_budget = max(0.1, total_budget - strict_elapsed)
            relaxed_res = run_cpsat_phase(data, preflight, remaining_budget, relaxed=True)
            if relaxed_res.cp_status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                cp_result = relaxed_res
                relaxation_applied = True
            elif relaxed_res.cp_status == cp_model.INFEASIBLE:
                return _no_assignment_result(
                    event_id,
                    "INFEASIBLE",
                    total_guests,
                    _elapsed_ms(start_time),
                    [
                        {
                            "conflict_id": "relaxed_infeasible",
                            "constraint_ids": [],
                            "severity": "hard",
                            "category": "RELAXED_INFEASIBLE",
                            "description": "Strict solve proved infeasible and relaxed solve also proved infeasible.",
                            "involved_guest_ids": [],
                            "suggested_relaxation": None,
                        }
                    ],
                    preflight.warnings,
                )
            elif relaxed_res.cp_status == cp_model.UNKNOWN:
                return _no_assignment_result(
                    event_id,
                    "UNKNOWN",
                    total_guests,
                    _elapsed_ms(start_time),
                    [
                        {
                            "conflict_id": "strict_infeasible_relax_timeout",
                            "constraint_ids": [],
                            "severity": "hard",
                            "category": "STRICT_INFEASIBLE_RELAX_TIMEOUT",
                            "description": "Strict solve proved infeasible, and relaxed solve timed out without finding a solution.",
                            "involved_guest_ids": [],
                            "suggested_relaxation": None,
                        }
                    ],
                    preflight.warnings,
                )
            else:
                raise RuntimeError(f"Unexpected CP-SAT status {relaxed_res.cp_status} in relaxed phase.")
        else:
            raise RuntimeError(f"Unexpected CP-SAT status {strict_res.cp_status} in strict phase.")

    assert cp_result is not None and cp_result.raw_objective is not None
    status_str = "OPTIMAL" if cp_result.cp_status == cp_model.OPTIMAL else "FEASIBLE"

    val_metrics = validate_and_score_assignment(
        data, preflight, cp_result.assignments, enforce_non_relaxable=True
    )
    if not relaxation_applied and val_metrics.hard_violations != 0:
        raise RuntimeError(
            f"Strict solve produced {val_metrics.hard_violations} hard violations."
        )
    if relaxation_applied and val_metrics.hard_violations < 1:
        raise RuntimeError("Relaxed solve succeeded after strict INFEASIBLE but had 0 hard violations.")

    verify_objective_semantics(
        status_str,
        relaxation_applied,
        cp_result.raw_objective,
        preflight.big_m,
        val_metrics.hard_violations,
        val_metrics.total_soft_penalty,
    )

    return {
        "schema_version": SCHEMA_VERSION,
        "event_id": event_id,
        "status": status_str,
        "relaxation_applied": relaxation_applied,
        "solve_time_ms": _elapsed_ms(start_time),
        "objective": cp_result.raw_objective,
        "best_bound": cp_result.best_bound,
        "metrics": {
            "total_guests": total_guests,
            "assigned_guests": val_metrics.assigned_guests,
            "tables_used": val_metrics.tables_used,
            "hard_violations": val_metrics.hard_violations,
            "total_soft_penalty": val_metrics.total_soft_penalty,
            "baseline_hard_violations": baseline_hv,
            "baseline_total_soft_penalty": baseline_soft,
        },
        "assignments": cp_result.assignments,
        "conflicts": val_metrics.conflicts,
        "warnings": preflight.warnings,
    }
