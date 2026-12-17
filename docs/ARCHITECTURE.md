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
1. **Preflight Validation:** Runs all structural and capacity checks (duplicate IDs, unknown references, empty `party_id`, merged-unit contradictions, oversized units, capacity/accessibility shortfalls, and unavoidable soft-penalty warnings). Structural errors return `INVALID_INPUT`; impossible capacity/accessibility shortfalls return `INFEASIBLE`.
2. **Greedy Baseline:** Computes a fast greedy arrangement used both as a benchmark (`baseline_hard_violations`, `baseline_total_soft_penalty`) and as a potential CP-SAT solver hint.
3. **Primary CP-SAT Solve (60% time budget):** Runs deterministic CP-SAT (`num_workers=1` in tests) within `event.max_solve_seconds` (max 25s).
4. **Infeasibility Relaxation (40% time budget, only on strict `INFEASIBLE`):** Relaxes only `must_separate` and `hard_zone_preferences` using a complete big-$M$ upper bound ($M = 1 + U_{\text{soft}}$). Sets `relaxation_applied: true` and reports relaxed constraint IDs in `conflicts[]`. `UNKNOWN` never triggers relaxation.
5. **Independent Validator:** Recomputes `hard_violations` and `total_soft_penalty` directly from `assignments[]` (excluding big-$M$), while preserving `raw_solver_objective`.

## Benchmarking & Performance Plan
- Benchmark datasets: **30, 50, 100, 200, and 400 guests**.
- Recorded metrics: time to first solution, final objective, best bound, optimality gap, total runtime, and comparison against greedy baseline.
- Expect `FEASIBLE` rather than guaranteed `OPTIMAL` for 400 guests under the 25s API cap.
- Apply symmetry breaking only for genuinely identical table classes, and benchmark before enabling.
