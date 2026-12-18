# Architecture Overview — Shaadi Seating Solver (MVP)

## Stack & Responsibilities
- **Frontend:** React + TypeScript + Vite (deployed on AWS Amplify)
- **Backend:** Python 3.11 (FastAPI locally / AWS Lambda via AWS SAM)
- **Solver:** Google OR-Tools `9.15.6755` CP-SAT (`backend/solver/`), kept strictly independent of AWS-specific code behind `solve(wedding_input) -> SeatingResult` so it is 100% testable locally before deployment.
- **Storage:** Amazon S3 (uploaded CSVs/exports) + Amazon DynamoDB (events, constraints, solutions)
- **API:** Amazon API Gateway (HTTP API, 25s max synchronous solve budget)

## Canonical Data Contracts
- Input contract: `schemas/seating_input.schema.json`
- Output contract: `schemas/seating_output.schema.json`

## Solver Execution & Validation Pipeline
1. **Preflight Validation:** Runs structural and capacity checks (duplicate IDs, unknown references, empty `party_id`, merged-unit contradictions, pin conflicts, oversized units, capacity/accessibility shortfalls, 2,000 soft-pair / 5,000 total-pair caps, and `maximum_objective < 2**62` overflow check). Structural errors return `INVALID_INPUT`; impossible capacity/accessibility shortfalls return `INFEASIBLE`; unavoidable soft penalties populate `warnings[]`.
2. **Greedy Baseline:** Computes a fast greedy arrangement used both as a benchmark (`baseline_hard_violations`, `baseline_total_soft_penalty`) and as a potential CP-SAT solver hint.
3. **Primary CP-SAT Solve (60% of remaining time budget when `allow_relaxation=true`, 100% when `false`):** Runs CP-SAT (`num_workers=1` default for tests; production API configures `num_workers` explicitly) within `event.max_solve_seconds` (wall-clock budget for complete `solve()` minus reserved overhead).
4. **Infeasibility Relaxation (40% of remaining time budget, only when `allow_relaxation=true` and strict returns `INFEASIBLE`):** Relaxes per-`constraint_id` `must_separate` and `hard_zone_preferences` (`relaxable=true`) using the complete big-$M$ upper bound. Sets `relaxation_applied: true` and reports relaxed constraint IDs in `conflicts[]` (`RELAXED_CONSTRAINT`). `UNKNOWN` never triggers relaxation; if the relaxed phase proves `INFEASIBLE`, returns `INFEASIBLE`; if it times out, returns `UNKNOWN` with `relaxation_applied: false` and explains both outcomes in `conflicts[]` (`STRICT_INFEASIBLE_RELAX_TIMEOUT`).
5. **Independent Validator:** Recomputes `hard_violations` and `total_soft_penalty` directly from `assignments[]` (excluding big-$M$), while preserving top-level `objective` and `best_bound` (both `null` when no assignment/bound exists).

## Benchmarking & Performance Plan
- Benchmark datasets: **30, 50, 100, 200, and 400 guests**.
- Recorded metrics: time to first solution, final objective, best bound, optimality gap, total runtime, and comparison against greedy baseline.
- Expect `FEASIBLE` rather than guaranteed `OPTIMAL` for 400 guests under the 25s API cap.
- Apply symmetry breaking only for genuinely identical table classes, and benchmark before enabling.
