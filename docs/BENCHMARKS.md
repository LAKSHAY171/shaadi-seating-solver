# Solver Benchmarks (Local Development Machine)

Benchmarks generated on `2026-12-19` using `backend/data_gen/generator.py` (`seed=42`) and `backend/solver.solve(payload, server_num_workers=w)`.

## Machine Environment & Methodology
- **Platform:** `macOS-27.0-arm64-arm-64bit` (`8` CPUs, `8 GiB` RAM)
- **Python:** `3.11.15` (`.venv/bin/python`, `ortools==9.15.6755`)
- **Strict Budget Policy:** `strict_budget_fraction = 0.85` (reserving `0.5s` overhead), so a `15s` request budget allocates ~`12.33s` to strict CP-SAT solving.
- **Baseline Comparability Rule:** The greedy baseline respects non-relaxable hard constraints (`capacity`, `wheelchair_accessible`, `pinned_table_id`, non-relaxable `hard_zone_preferences`), but may violate relaxable hard constraints (`must_separate`, relaxable `hard_zone_preferences`). Always compare `baseline_hard_violations` vs. solver `hard_violations` **first**; soft penalties are only directly comparable when both have `0` hard violations (or identical violation counts).
- **Peak RSS Measurement:**
  - *Section 1 (Isolated Subprocess Rerun, Recommended):* Each run executed in its own fresh `subprocess.run()` Python process, reading `resource.getrusage(resource.RUSAGE_SELF).ru_maxrss` normalized across macOS (`bytes / 1024^2` → MiB) and Linux (`KiB / 1024` → MiB).
  - *Section 2 (Initial 27-Case Matrix):* Executed sequentially in one shared Python process, so its RSS column represents the **cumulative process high-water mark**, not independent per-run memory.

---

## 1. Bounded Isolated-Subprocess Rerun (`400` Guests, `15s` Budget, `seed=42`, `3` Reps)

For this 400-guest synthetic scenario (`seed=42`), both `baseline_hard_violations` and solver `hard_violations` (relaxable hard violations) are `0` across all 9 runs, making soft penalties directly comparable:

| Workers | Rep | Status | Soft Penalty | Baseline Soft | Baseline Hard Viol. | Relaxable Hard Viol. | Wall (s) | Solve (ms) | Best Bound | Peak RSS (MiB) |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | `FEASIBLE` | 2375 | 2256 | 0 | 0 | 12.50 | 12499.1 | 0.0 | 218.5 |
| 1 | 2 | `FEASIBLE` | 2375 | 2256 | 0 | 0 | 12.53 | 12525.7 | 0.0 | 224.3 |
| 1 | 3 | `FEASIBLE` | 2375 | 2256 | 0 | 0 | 12.55 | 12545.7 | 0.0 | 168.1 |
| 2 | 1 | `FEASIBLE` | 1132 | 2256 | 0 | 0 | 12.52 | 12517.3 | 0.0 | 230.2 |
| 2 | 2 | `FEASIBLE` | 1176 | 2256 | 0 | 0 | 12.55 | 12554.0 | 0.0 | 223.8 |
| 2 | 3 | `FEASIBLE` | 1147 | 2256 | 0 | 0 | 12.54 | 12541.5 | 0.0 | 232.3 |
| 4 | 1 | `FEASIBLE` | 1050 | 2256 | 0 | 0 | 12.51 | 12510.4 | 228.0 | 324.8 |
| 4 | 2 | `FEASIBLE` | 1054 | 2256 | 0 | 0 | 12.51 | 12514.5 | 236.0 | 335.1 |
| 4 | 3 | `FEASIBLE` | 1215 | 2256 | 0 | 0 | 12.75 | 12747.9 | 220.0 | 323.3 |

---

## 2. Initial 27-Case Matrix (`seed=42`, Shared Process — Cumulative High-Water RSS)

> **Note:** `Cumulative RSS` below is the shared-process `ru_maxrss` high-water mark, not per-run memory.

| Guests | Workers | Budget (s) | Wall (s) | Status | Solve (ms) | Soft Penalty | Baseline Penalty | Best Bound | Cumulative RSS (MiB) |
|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|
| 100 | 1 | 5 | 3.85 | `FEASIBLE` | 3846.3 | 416 | 569 | 0.0 | 110.2 |
| 100 | 1 | 10 | 8.09 | `FEASIBLE` | 8093.8 | 412 | 569 | 0.0 | 112.5 |
| 100 | 1 | 15 | 12.34 | `FEASIBLE` | 12341.7 | 330 | 569 | 0.0 | 112.5 |
| 100 | 2 | 5 | 3.84 | `FEASIBLE` | 3841.8 | 254 | 569 | 0.0 | 112.5 |
| 100 | 2 | 10 | 8.09 | `FEASIBLE` | 8092.1 | 242 | 569 | 0.0 | 112.5 |
| 100 | 2 | 15 | 12.35 | `FEASIBLE` | 12351.5 | 241 | 569 | 0.0 | 112.5 |
| 100 | 4 | 5 | 3.86 | `FEASIBLE` | 3861.7 | 238 | 569 | 100.0 | 112.5 |
| 100 | 4 | 10 | 8.18 | `FEASIBLE` | 8178.2 | 238 | 569 | 106.0 | 112.5 |
| 100 | 4 | 15 | 12.37 | `FEASIBLE` | 12371.8 | 232 | 569 | 106.0 | 112.5 |
| 200 | 1 | 5 | 3.95 | `FEASIBLE` | 3947.1 | 889 | 1100 | 0.0 | 112.5 |
| 200 | 1 | 10 | 8.12 | `FEASIBLE` | 8121.4 | 859 | 1100 | 0.0 | 112.5 |
| 200 | 1 | 15 | 12.38 | `FEASIBLE` | 12375.4 | 852 | 1100 | 0.0 | 112.5 |
| 200 | 2 | 5 | 3.88 | `FEASIBLE` | 3877.4 | 555 | 1100 | 0.0 | 112.5 |
| 200 | 2 | 10 | 8.07 | `FEASIBLE` | 8070.3 | 512 | 1100 | 0.0 | 124.6 |
| 200 | 2 | 15 | 12.37 | `FEASIBLE` | 12374.6 | 482 | 1100 | 0.0 | 131.5 |
| 200 | 4 | 5 | 3.89 | `FEASIBLE` | 3888.7 | 519 | 1100 | 129.0 | 183.0 |
| 200 | 4 | 10 | 8.13 | `FEASIBLE` | 8127.2 | 501 | 1100 | 137.0 | 183.0 |
| 200 | 4 | 15 | 12.50 | `FEASIBLE` | 12497.2 | 485 | 1100 | 137.0 | 183.0 |
| 400 | 1 | 5 | 3.98 | `UNKNOWN` | 3980.8 | — | — | — | 220.1 |
| 400 | 1 | 10 | 8.27 | `FEASIBLE` | 8273.7 | 2375 | 2256 | 0.0 | 220.1 |
| 400 | 1 | 15 | 12.49 | `FEASIBLE` | 12492.4 | 2375 | 2256 | 0.0 | 220.1 |
| 400 | 2 | 5 | 3.99 | `FEASIBLE` | 3986.1 | 1448 | 2256 | 0.0 | 242.8 |
| 400 | 2 | 10 | 8.45 | `FEASIBLE` | 8451.2 | 1199 | 2256 | 0.0 | 289.3 |
| 400 | 2 | 15 | 12.49 | `FEASIBLE` | 12488.2 | 1126 | 2256 | 0.0 | 289.3 |
| 400 | 4 | 5 | 3.99 | `FEASIBLE` | 3988.8 | 1394 | 2256 | 0.0 | 297.5 |
| 400 | 4 | 10 | 8.24 | `FEASIBLE` | 8241.7 | 1168 | 2256 | 172.0 | 298.7 |
| 400 | 4 | 15 | 12.49 | `FEASIBLE` | 12486.4 | 1042 | 2256 | 228.0 | 374.2 |

## Key Takeaways & Provisional Lambda Configuration
1. **Do not use `workers=1` in production:** On 400 guests, `workers=1` returns `UNKNOWN` at `5s` and `2375` (`> 2256` baseline with `0` hard violations) at `10s` and `15s`.
2. **`workers=2` captures most of the multi-worker gain at low memory (`~224–232 MiB` isolated peak RSS):** Improves 400-guest penalty from `2375` to `1132–1176` at `15s` (~50% better than the `2256` greedy baseline).
3. **Provisional Lambda Settings (`infra/template.yaml`):**
   - **Architecture:** `arm64` (Graviton2; matches `public.ecr.aws/lambda/python:3.11` `glibc 2.26` with official `ortools==9.15.6755` `manylinux_2_26_aarch64` + `numpy<2.3` `manylinux_2_17_aarch64` wheels)
   - **MemorySize:** `3008 MB` (~`1.7` vCPUs on AWS Lambda)
   - **`SHAADI_SOLVER_NUM_WORKERS`:** `2`
   - **`SHAADI_MAX_SOLVE_SECONDS`:** `15` (`~12.5s` actual wall-clock time)
   - **Lambda Timeout:** `25` seconds (provisional)
   - **Reserved Concurrency:** `5` (provisional)
4. **Honesty Caveat:** All 100, 200, and 400-guest synthetic runs return `FEASIBLE` (not proven `OPTIMAL`) within `5–15s`.
