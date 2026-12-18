# Architecture Overview — Shaadi Seating Solver (MVP)

## Stack & Responsibilities
- **Frontend:** React + TypeScript + Vite (planned AWS Amplify deployment; currently runs locally via Vite)
- **Backend:** Python 3.11 (FastAPI locally; AWS Lambda via AWS SAM is planned deployment infrastructure, not yet deployed)
- **Solver:** Google OR-Tools `9.15.6755` CP-SAT (`backend/solver/`), kept strictly independent of AWS-specific code behind `solve(wedding_input) -> SeatingResult` so it is 100% testable locally before deployment.
- **Storage (Planned):** Amazon S3 (uploaded CSVs/exports) + Amazon DynamoDB (events, constraints, solutions) — not yet deployed; browser drafts currently use browser-local `localStorage` only.
- **API (Planned):** Amazon API Gateway (HTTP API) — not yet deployed; local development calls FastAPI directly.

## Canonical Data Contracts
- Input contract: `schemas/seating_input.schema.json`
- Output contract: `schemas/seating_output.schema.json`

## Solver Execution & Validation Pipeline
1. **Preflight Validation:** Runs structural and capacity checks (`SCHEMA_VIOLATION`, `DUPLICATE_ID`, `UNKNOWN_REFERENCE`, `INVALID_PARTY`, `UNIT_CONTRADICTION`, `PIN_CONTRADICTION`, `SELF_PAIR`, `PAIR_LIMIT_EXCEEDED`, `OBJECTIVE_OVERFLOW`, `OVERSIZED_UNIT`, `CAPACITY_SHORTFALL`, `ACCESSIBILITY_SHORTFALL`, and cheap `SEPARATION_CONFLICT`). Structural errors return `INVALID_INPUT`; non-relaxable shortfalls return `INFEASIBLE`. If `SEPARATION_CONFLICT` proves strict infeasibility and `allow_relaxation=true`, skip the strict solve and proceed directly to relaxation. Unavoidable soft penalties populate `warnings[]`.
2. **Greedy Baseline:** Computes a fast greedy arrangement used both as a benchmark (`baseline_hard_violations`, `baseline_total_soft_penalty`) and as a potential CP-SAT solver hint.
3. **Time Budget & Primary CP-SAT Solve:** Reserve overhead (e.g., provisional `0.5s`, to be calibrated against the 400-guest benchmark) from `event.max_solve_seconds`. With `allow_relaxation=false`, strict solving gets 100% of the remaining solver budget; with `allow_relaxation=true`, strict solving gets up to 85% of the remaining solver budget.
4. **Infeasibility Relaxation:** Skipped if `allow_relaxation=false`, `|C_relaxable| == 0`, or strict returns `UNKNOWN` (`SOLVER_TIMEOUT`). When triggered after strict `INFEASIBLE` (or preflight `SEPARATION_CONFLICT`), relaxed solving receives **all remaining solver time** (including unused strict budget). Sets `relaxation_applied: true` and reports `RELAXED_CONSTRAINT` in `conflicts[]`. If relaxed solving proves `INFEASIBLE`, returns `INFEASIBLE` (`RELAXED_INFEASIBLE`); if it times out, returns `UNKNOWN` (`STRICT_INFEASIBLE_RELAX_TIMEOUT`, `relaxation_applied: false`).
5. **Independent Validator:** Recomputes `hard_violations` and `total_soft_penalty` directly from `assignments[]` (excluding big-$M$), ensuring for `OPTIMAL` that `objective == total_soft_penalty` (unrelaxed) or `objective == total_soft_penalty + M * hard_violations` (relaxed), and for `FEASIBLE` that `objective >= total_soft_penalty` (unrelaxed) or `objective >= total_soft_penalty + M * hard_violations` (relaxed). Every table is listed in `assignments[]`, including empty tables with `seats_used: 0`.

## Benchmarking & Performance Plan
- Benchmark datasets: **30, 50, 100, 200, and 400 guests**.
- Recorded metrics: time to first solution, final objective, best bound, optimality gap, total runtime, and comparison against greedy baseline.
- Expect `FEASIBLE` rather than guaranteed `OPTIMAL` for 400 guests under the 25s API cap.
- Apply symmetry breaking only for genuinely identical table classes, and benchmark before enabling.
