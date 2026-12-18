"""Performance benchmarks for H-1 (workers), M-1 (strict budget), and M-2 (greedy hint)."""

from __future__ import annotations

import os
import time

from backend.data_gen.generator import generate_wedding
from backend.solver import solve


def _gap_pct(obj: int | None, bound: float | None) -> str:
    if obj is None or bound is None:
        return "N/A"
    if obj == 0:
        return "0.00%"
    return f"{max(0.0, (obj - bound) / max(1, obj) * 100):.2f}%"


def run_worker_benchmark() -> None:
    print("=== H-1 WORKER BENCHMARK (seed=42, max_solve_seconds=10.0) ===")
    print("N | workers | status | obj | bound | gap | time_ms")
    for n in (30, 50, 100, 200, 400):
        for w in (1, 2, 4, 8):
            payload = generate_wedding(n, seed=42, max_solve_seconds=10.0, num_workers=w)
            res = solve(payload)
            print(
                f"{n} | {w} | {res['status']} | {res['objective']} | "
                f"{res['best_bound']} | {_gap_pct(res['objective'], res['best_bound'])} | {res['solve_time_ms']}"
            )


def run_budget_benchmark() -> None:
    print("\n=== M-1 STRICT BUDGET BENCHMARK (60% vs 85%, seed=42, max_solve_seconds=8.0, workers=4) ===")
    for label, force_inf in [("strict_feasible_400", False), ("strict_infeasible_60", True)]:
        n = 400 if not force_inf else 60
        for frac in (0.60, 0.85):
            payload = generate_wedding(
                n, seed=42, max_solve_seconds=8.0, num_workers=4, force_strict_infeasible=force_inf
            )
            res = solve(payload, strict_budget_fraction=frac)
            print(
                f"{label} | frac={frac:.2f} | {res['status']} | relax={res['relaxation_applied']} | "
                f"obj={res['objective']} | bound={res['best_bound']} | gap={_gap_pct(res['objective'], res['best_bound'])} | "
                f"time_ms={res['solve_time_ms']}"
            )


if __name__ == "__main__":
    run_worker_benchmark()
    run_budget_benchmark()
