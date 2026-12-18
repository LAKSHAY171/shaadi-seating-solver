# Constraint Specification — Shaadi Seating Solver (MVP)

**Verified Runtime:** `ortools == 9.15.6755` (Python 3.11)  
**Verified CP-SAT Status Constants (`ortools.sat.python.cp_model`):**
- `cp_model.OPTIMAL` (`4`) → `status = "OPTIMAL"`
- `cp_model.FEASIBLE` (`2`) → `status = "FEASIBLE"`
- `cp_model.INFEASIBLE` (`3`) → `status = "INFEASIBLE"`
- `cp_model.UNKNOWN` (`0`) → `status = "UNKNOWN"`
- `cp_model.MODEL_INVALID` (`1`) → Internal solver/model error (not `INVALID_INPUT`; handled via internal error path and logging—see Section 6)

**Verified `CpSolver.parameters` Attributes:**
- `max_time_in_seconds`: Wall-clock budget for the **complete `solve()` function** (capped at `25` seconds for the synchronous MVP API). Reserve explicit overhead (e.g., an illustrative `0.5s`, provisional and to be calibrated against the 400-guest benchmark) for preflight, model building, and independent validation so solver budget is `max(0.5, max_solve_seconds - overhead)`.
- `num_workers`: Default `1` is **test-oriented** for determinism; the production API must explicitly configure `num_workers` based on available compute resources.
- `random_seed`

---

## 1. Notation & Solver Units

- $G$: individual guests.
- $T$: available tables, each with `capacity(t)`, `zone` $z(t) \in \{\text{stage\_front}, \text{main\_hall}, \text{exit\_near}, \text{quiet\_corner}\}$, and `wheelchair_accessible(t)`.
- $U$: merged solver units formed by taking the **transitive closure** of:
  1. Non-null `guest.party_id` groups, and
  2. Explicit `must_together` pairs.
- $u(g) \in U$: the merged solver unit containing guest $g$.
- $\text{seats}(u) = \sum_{g \in u} \text{seats\_required}(g)$ (`seats_required` is configurable per guest; wheelchair users are **not** hardcoded to 2 seats).
- `side` (`bride | groom | mutual`) is **explicitly ignored** in the MVP objective.
- Decision variable: $x[u, t] \in \{0, 1\}$, where $x[u, t] = 1$ iff solver unit $u$ is assigned to table $t$.

---

## 2. Explicit Hardness Mapping

| Constraint | Hardness | Relaxable in MVP? | Semantics |
| :--- | :---: | :---: | :--- |
| Exactly-one table per unit | **Hard** | **No** | $\sum_{t \in T} x[u, t] = 1 \quad \forall u \in U$ |
| Table capacity | **Hard** | **No** | $\sum_{u \in U} \text{seats}(u) \cdot x[u, t] \le \text{capacity}(t) \quad \forall t \in T$ |
| Accessibility / step-free | **Hard** | **No** | $x[u, t] = 0$ if $\exists g \in u: \text{wheelchair\_required}(g) \land \neg \text{wheelchair\_accessible}(t)$ |
| Pinned table (`pinned_table_id`) | **Hard** | **No** | Applies to entire merged unit $u$; $x[u, t_{\text{pin}}] = 1$ |
| `must_together` | **Hard** | **No** | Implemented via pre-model transitive merging into $U$ |
| `must_separate` | **Hard** | **Yes** | $x[u(a), t] + x[u(b), t] \le 1 \quad \forall t \in T$ (unless relaxed) |
| `hard_zone_preferences` | **Hard** | **If `relaxable=true`** | $x[u(g), t] = 0$ if $z(t) \notin \text{preferred\_zones}(g)$ (relaxable only when `relaxable: true`, default `true`) |
| `keep_together` | **Soft** | N/A | Penalizes assigning $u(a)$ and $u(b)$ to different tables |
| `avoid_together` | **Soft** | N/A | Penalizes assigning $u(a)$ and $u(b)$ to the same table |
| `soft_zone_preferences` | **Soft** | N/A | Penalizes assigning $u(g)$ to a table outside `preferred_zones(g)` |

---

## 3. Soft Objectives & Starting Weights

All soft penalties are **non-negative integer terms**. The solver minimizes their sum.
The CP-SAT objective must include **every** soft penalty, including constant penalties that do not require decision variables (such as an `avoid_together` pair inside the same merged unit).
`metrics.total_soft_penalty` (and `metrics.baseline_total_soft_penalty`) is the **integer sum of all soft-constraint penalties independently recomputed by the validator** from the final assignment, **excluding** any big-$M$ relaxation penalty. Top-level `objective` preserves the raw CP-SAT objective, and `best_bound` records the solver's best objective bound (both `null` when no solution/bound exists).

**Objective-to-Metric Semantics (Required Test Assertions):**
`total_soft_penalty` and `hard_violations` are independently recomputed from the final assignment, whereas the raw CP-SAT `objective` can include non-tight auxiliary variables (`used`, pair indicators, relaxation indicators, and occupancy variables) before optimality is proven. All constant soft penalties (such as in-unit `avoid_together`) are still included in the CP-SAT `objective`.
- For `OPTIMAL`:
  - `relaxation_applied == false`: `objective == total_soft_penalty`
  - `relaxation_applied == true`: `objective == total_soft_penalty + M * hard_violations`
- For `FEASIBLE`:
  - `relaxation_applied == false`: `objective >= total_soft_penalty` *(do not assert equality)*
  - `relaxation_applied == true`: `objective >= total_soft_penalty + M * hard_violations` *(do not assert equality)*

### Configurable Starting Weights (Initial Product Assumptions)

All soft weights in `soft_weights` and individual entries are integers in `[0, 1000]` (`table_balance` fixed at `const: 0` for MVP).
**Weight precedence:** For `keep_together`, `avoid_together`, and `soft_zone_preferences`, an entry's `weight` is used if present; otherwise it falls back to `soft_weights.keep_together_default`, `soft_weights.avoid_together_default`, or `soft_weights.soft_zone_preference_default`.

| Preference | Schema Key(s) | Notation | Starting Weight |
| :--- | :--- | :---: | :---: |
| Family cohesion | `family_cohesion` | $w_{\text{fam}}$ | **10** |
| VIP stage proximity | `vip_stage_proximity` | $w_{\text{vip}}$ | **8** |
| Elder preference | `elder_preference` | $w_{\text{eld}}$ | **6** |
| Dietary grouping | `dietary_grouping` | $w_{\text{diet}}$ | **3** |
| Keep together | `keep_together[].weight` / `keep_together_default` | $w_{\text{keep}}$ | **8** |
| Avoid together | `avoid_together[].weight` / `avoid_together_default` | $w_{\text{avoid}}$ | **12** |
| Soft zone preference | `soft_zone_preferences[].weight` / `soft_zone_preference_default` | $w_{\text{zone}}$ | **5** |
| Table balance | `table_balance` (`const: 0`) | $w_{\text{bal}}$ | **0** |

### S1. Family Cohesion ($w_{\text{fam}} = 10$)
For each family $f$, let $U_f \subseteq U$ be the set of solver units with at least one member belonging to $f$. Skip families with $|U_f| \le 1$.
- Binary variables: $\text{used}[f, t] \in \{0, 1\} \quad \forall t \in T$
- Linking constraints: $\text{used}[f, t] \ge x[u, t] \quad \forall u \in U_f, \forall t \in T$
- Penalty:
  $$P_{\text{fam}} = w_{\text{fam}} \cdot \sum_{f: |U_f| \ge 2} \left( \sum_{t \in T} \text{used}[f, t] - 1 \right)$$
- **Limitation:** Counts the number of tables occupied by family $f$, not the number of people split (a 9/1 split and a 5/5 split receive the same penalty). A multi-family merged unit contributes to each relevant family.

### S2. VIP Stage Proximity ($w_{\text{vip}} = 8$)
Zone costs $c_{\text{vip}}[z]$: `stage_front: 0`, `main_hall: 1`, `quiet_corner: 2`, `exit_near: 2`.  
Maximum zone cost: $c_{\max} = 2$ *(must be updated whenever the fixed zone-cost tables change)*.
- Penalty (one term per VIP guest $g \in G_{\text{vip}}$):
  $$P_{\text{vip}} = w_{\text{vip}} \cdot \sum_{g \in G_{\text{vip}}} \sum_{t \in T} c_{\text{vip}}[z(t)] \cdot x[u(g), t]$$
- If total VIP seat demand exceeds `stage_front` capacity, emit a preflight warning that some soft penalty is unavoidable (do **not** mark infeasible).

### S3. Elder Preference ($w_{\text{eld}} = 6$)
Zone costs $c_{\text{eld}}[z]$: `stage_front: 0`, `quiet_corner: 0`, `main_hall: 1`, `exit_near: 2`.  
Maximum zone cost: $c_{\max} = 2$ *(must be updated whenever the fixed zone-cost tables change)*.
- Penalty (one term per guest $g \in G_{\text{elder}}$):
  $$P_{\text{eld}} = w_{\text{eld}} \cdot \sum_{g \in G_{\text{elder}}} \sum_{t \in T} c_{\text{eld}}[z(t)] \cdot x[u(g), t]$$
- *Product assumption:* Preferring `stage_front`/`quiet_corner` over `exit_near` is an MVP assumption, not a universal accessibility rule. A guest who is both VIP and elder incurs both S2 and S3.

### S4. Dietary Grouping ($w_{\text{diet}} = 3$) — Mixed-Table Penalty
Missing `guest.dietary` must be interpreted as `"veg"` identically in the solver, model builder, and independent validator.  
For each diet $d \in \{\text{veg}, \text{jain}, \text{non\_veg}, \text{vegan}\}$, let $U_d \subseteq U$ be units with at least one member of diet $d$, and $D_{\text{present}} = \{d : |U_d| \ge 1\}$.
- **Skip auxiliary variables** when $|D_{\text{present}}| \le 1$ or $w_{\text{diet}} = 0$ (penalty is identically `0`).
- When $|D_{\text{present}}| \ge 2$ and $w_{\text{diet}} > 0$, for each table $t \in T$:
  - Table occupancy binary variable: $\text{occ}[t] \in \{0, 1\}$ with $\text{occ}[t] \le \sum_{u \in U} x[u, t]$ (do **not** add a redundant lower-bound constraint; the negative $-w_{\text{diet}} \cdot \text{occ}[t]$ term in the minimized objective drives $\text{occ}[t] = 1$ for every occupied table and forces $\text{occ}[t] = 0$ for empty tables).
  - Diet presence binary variable: $\text{used}[d, t] \in \{0, 1\}$ with $\text{used}[d, t] \ge x[u, t] \quad \forall u \in U_d$.
- Penalty:
  $$P_{\text{diet}} = w_{\text{diet}} \cdot \sum_{t \in T} \left( \sum_{d \in D_{\text{present}}} \text{used}[d, t] - \text{occ}[t] \right)$$
- **Properties:** An all-vegetarian input ($|D_{\text{present}}| = 1$) has `0` dietary penalty regardless of occupied table count. A table containing a single diet has `0` penalty; a table containing $k$ distinct diets incurs $(k - 1) \cdot w_{\text{diet}}$. Dietary grouping does **not** forbid different diets from sharing a table.
- **Required tests:** All-vegetarian, mixed-diet, and mixed-diet merged-unit cases.

### S5. Pairwise Preferences (`keep_together`: 8, `avoid_together`: 12)
For each active pair $c = (u(a), u(b), w_c)$ with $w_c > 0$ (skip auxiliary variables when $w_c = 0$):
- **`keep_together`:** For each table $t \in T$, binary $d_{c, t} \in \{0, 1\}$ with:
  $$d_{c, t} \ge x[u(a), t] - x[u(b), t]$$
  Penalty: $w_c \cdot \sum_{t \in T} d_{c, t}$ (equals $w_c$ when $u(a)$ and $u(b)$ sit at different tables, $0$ when at the same table).
- **`avoid_together`:** For each table $t \in T$, binary $q_{c, t} \in \{0, 1\}$ with:
  $$q_{c, t} \ge x[u(a), t] + x[u(b), t] - 1$$
  Penalty: $w_c \cdot \sum_{t \in T} q_{c, t}$ (equals $w_c$ when $u(a)$ and $u(b)$ share a table, $0$ otherwise).
- Deduplicate pairs at the **merged-unit level** first (including self-pairs and reversed pairs).
- Pairs where $u(a) = u(b)$ (both guests belong to the same merged unit) are **constants** (no auxiliary variables):
  - `keep_together` inside one merged unit has constant penalty `0`.
  - `avoid_together` inside one merged unit has unavoidable constant penalty `weight` (included in `total_soft_penalty`, `warnings[]`, and the big-$M$ bound).

### S6. Soft Zone Preferences ($w_{\text{zone}} = 5$)
Input: `constraints.soft_zone_preferences[]`, each `{constraint_id, guest_id, preferred_zones, weight}`.
For each entry $c = (g, Z_c, w_c)$ with $w_c > 0$:
- Penalty:
  $$P_{\text{zone}, c} = w_c \cdot \sum_{t \in T: z(t) \notin Z_c} x[u(g), t]$$
- Maximum penalty for a single soft zone preference equals its `weight` $w_c$ (incurred iff $u(g)$ is placed at a table outside $Z_c$).
- Hard zone preferences (`constraints.hard_zone_preferences[]`) remain strictly separate and prohibit assignments outside `preferred_zones` ($x[u(g), t] = 0$ for $z(t) \notin Z_c$).

### S7. Table Balance ($w_{\text{balance}} = 0$)
Disabled (`0`) by default in MVP so it does not conflict with family cohesion.

---

## 4. Relaxation & Big-$M$ Derivation

Relaxation is controlled by `event.allow_relaxation` (boolean, default `true`):
- When `allow_relaxation == false`: strict solving receives **100%** of the remaining solver budget; if strict returns `INFEASIBLE`, return `INFEASIBLE` immediately (`relaxation_applied = false`) with `STRICT_INFEASIBLE` in `conflicts[]`.
- When `allow_relaxation == true`:
  - If $|C_{\text{relaxable}}| = 0$, **skip** the relaxed phase and return strict `INFEASIBLE` with the appropriate conflict category (`STRICT_INFEASIBLE` or preflight category).
  - Otherwise, strict solving gets up to **85%** of the solver budget (updated from 60% after M-1 benchmarks showed improved 400-guest objective/bound without hurting relaxed-phase convergence). If strict proves `INFEASIBLE`, relaxed solving receives **all remaining solver time**.
  - If preflight proves strict infeasibility via a relaxable separation conflict (`SEPARATION_CONFLICT`), skip the strict solve and proceed **directly** to the relaxed model using 100% of the available solver budget.
  - Relaxation is never triggered on `UNKNOWN` (`SOLVER_TIMEOUT`).
- **Relaxed-phase outcomes:**
  - If strict solving proves `INFEASIBLE` and relaxed solving **proves `INFEASIBLE`**, return `status = "INFEASIBLE"`, `relaxation_applied = false`, `assignments = []`, `objective = null`, `best_bound = null`, and report `RELAXED_INFEASIBLE` in `conflicts[]`.
  - If strict solving proves `INFEASIBLE` and relaxed solving **times out (`UNKNOWN`)**, return `status = "UNKNOWN"`, `relaxation_applied = false`, `objective = null`, `best_bound = null`, and report `STRICT_INFEASIBLE_RELAX_TIMEOUT` in `conflicts[]` explaining both outcomes.
- **Relaxable hard constraints (per `constraint_id`, NOT deduplicated at merged-unit level):**
  Create one binary violation variable $r_c \in \{0, 1\}$ for every individual `constraint_id` in:
  - `must_separate` (always relaxable): $x[u(a), t] + x[u(b), t] \le 1 + r_c \quad \forall t \in T$
  - `hard_zone_preferences` with `relaxable == true` (default `true`): $\sum_{t: z(t) \notin Z_c} x[u(g), t] \le r_c$
  If multiple distinct `constraint_id`s refer to the same unit-level pair, each retains its own $r_c$ and the independent validator reports every violated `constraint_id`.
- **Non-relaxable hard constraints:** Exactly-one assignment, capacity, accessibility, pinned tables (never relaxed or moved), `must_together`, and `hard_zone_preferences` with `relaxable == false`.

### Complete Big-$M$ Upper Bound Derivation
Let $c_{\max} = 2$ (maximum value across fixed VIP/elder zone-cost tables; update whenever zone-cost tables change).
To guarantee that relaxing **any single** hard constraint costs strictly more than all possible soft-penalty improvements combined:
$$B_{\text{soft}} = B_{\text{fam}} + B_{\text{vip}} + B_{\text{eld}} + B_{\text{diet}} + B_{\text{keep}} + B_{\text{avoid}} + B_{\text{zone}} + B_{\text{bal}}$$
$$M = 1 + B_{\text{soft}}$$
where:
1. $B_{\text{fam}} = w_{\text{fam}} \cdot \sum_{f: n_f \ge 2} \big(\min(n_f, |T|) - 1\big)$ ($n_f = |U_f|$)
2. $B_{\text{vip}} = w_{\text{vip}} \cdot c_{\max} \cdot |G_{\text{vip}}|$
3. $B_{\text{eld}} = w_{\text{eld}} \cdot c_{\max} \cdot |G_{\text{elder}}|$
4. $B_{\text{diet}} = w_{\text{diet}} \cdot |T| \cdot (|D_{\text{present}}| - 1)$ when $|D_{\text{present}}| \ge 2$ and $w_{\text{diet}} > 0$, else $0$
5. $B_{\text{keep}} = \sum \text{active } \text{keep\_together} \text{ pair weights}$ (post unit-deduplication)
6. $B_{\text{avoid}} = \sum \text{active } \text{avoid\_together} \text{ pair weights}$ (including unavoidable in-unit constant penalties)
7. $B_{\text{zone}} = \sum \text{active } \text{soft\_zone\_preferences} \text{ weights}$
8. $B_{\text{bal}} = 0$ (for MVP)

**Signed 64-bit CP-SAT Integer Overflow Assertion:**  
Compute in exact integer arithmetic before building the CP-SAT model:
$$\text{maximum\_objective} = M \cdot |C_{\text{relaxable}}| + B_{\text{soft}}$$
Assert:
$$\text{maximum\_objective} < 2^{62} \quad (= 4{,}611{,}686{,}018{,}427{,}387{,}904)$$
If this assertion fails, reject the input safely with `status = "INVALID_INPUT"` before building the CP-SAT model.

Relaxed objective: $\min \left( M \cdot \sum_{c \in C_{\text{relaxable}}} r_c + P_{\text{soft}} \right)$.  
An independent validator recomputes all hard/soft violations from the final `assignments[]` rather than trusting solver auxiliary variables.

---

## 5. Preflight Validation Checks

1. Schema/malformed-field validation failure → `INVALID_INPUT` (`SCHEMA_VIOLATION`); duplicate `guest_id` / `table_id` → `INVALID_INPUT` (`DUPLICATE_ID`)
2. Unknown `guest_id` / `table_id` references → `INVALID_INPUT` (`UNKNOWN_REFERENCE`)
3. Duplicate `constraint_id` across **all** constraint arrays → `INVALID_INPUT` (`DUPLICATE_ID`)
4. Empty `party_id` (`""`) or invalid party data (`null` allowed) → `INVALID_INPUT` (`INVALID_PARTY`)
5. Transitive merging of `party_id` and `must_together` into solver units $U$
6. Merged unit $\text{seats}(u) > \max_{t \in T} \text{capacity}(t)$ → `INFEASIBLE` (preflight, `OVERSIZED_UNIT`)
7. Merged unit with `wheelchair_required` having $\text{seats}(u) > \max_{t \in T_{\text{acc}}} \text{capacity}(t)$ (where $\max$ accessible capacity is defined as `0` if there are no accessible tables) → `INFEASIBLE` (preflight, `ACCESSIBILITY_SHORTFALL`)
8. `must_separate` pair inside the same merged unit → `INVALID_INPUT` (`UNIT_CONTRADICTION`)
9. **Pin-conflict classification (pins are never relaxed or moved):**
   - Step-free unit pinned to a non-step-free table → `INVALID_INPUT` (`PIN_CONTRADICTION`)
   - Contradictory `pinned_table_id` among members of the same merged unit → `INVALID_INPUT` (`PIN_CONTRADICTION`)
   - Pin conflicting with a relaxable `hard_zone_preferences` → pass to solver (`hard_zone_preferences` may be relaxed if `relaxable=true`, or strict `INFEASIBLE` with `STRICT_INFEASIBLE` if `relaxable=false`)
   - Two pinned units violating `must_separate` → pass to solver (`must_separate` may be relaxed)
   - Pinned units collectively exceeding a table's capacity → `INFEASIBLE` (preflight, `CAPACITY_SHORTFALL`)
10. Total seat demand exceeding total table capacity → `INFEASIBLE` (preflight, `CAPACITY_SHORTFALL`)
11. Step-free seat demand exceeding total accessible table capacity → `INFEASIBLE` (preflight, `ACCESSIBILITY_SHORTFALL`). *(Note: passing this check does not guarantee feasibility; packing constraints can still cause strict `INFEASIBLE`.)*
12. Cheap separation-conflict checks only (e.g., $|T| < 2$ with any `must_separate`, or simple degree/triangle check where mutually separated units exceed $|T|$) → proves strict infeasibility (`SEPARATION_CONFLICT`):
    - If `allow_relaxation == false`: return `INFEASIBLE` immediately with `SEPARATION_CONFLICT`.
    - If `allow_relaxation == true`: **do not** return `INFEASIBLE` in preflight; skip the strict solve and proceed directly to the relaxed model (returning `OPTIMAL`/`FEASIBLE` if resolved, `INFEASIBLE` with `RELAXED_INFEASIBLE` if relaxed proves infeasible, or `UNKNOWN` with `STRICT_INFEASIBLE_RELAX_TIMEOUT` if relaxed times out).
    - *Do not attempt exhaustive maximum-clique computation; let CP-SAT handle general cases.*
13. Self-pairs (`guest_a == guest_b`) in **any** constraint type → `INVALID_INPUT` (`SELF_PAIR`). Duplicate/reversed soft pairs are deduplicated at merged-unit level (in-unit soft pairs treated as constants; relaxable `must_separate` constraints are NOT deduplicated).
14. Unavoidable soft penalties (e.g., `keep_together` + `must_separate` on same pair → `KEEP_SEPARATE_CONFLICT`, `avoid_together` inside one merged unit → `AVOID_IN_UNIT`, VIP demand exceeding `stage_front` capacity → `VIP_OVER_STAGE_CAPACITY`, or general unavoidable penalty → `UNAVOIDABLE_SOFT_PENALTY`) → emitted in `warnings[]` (`code`, `message`, `constraint_ids`, `guest_ids`).
15. Pair-count limits (never silently truncate):
    - Explicit soft pairs (`keep_together` + `avoid_together`) $> 2{,}000$ → `INVALID_INPUT` (`PAIR_LIMIT_EXCEEDED`)
    - Total pair constraints (`must_together` + `must_separate` + `keep_together` + `avoid_together`) $> 5{,}000$ → `INVALID_INPUT` (`PAIR_LIMIT_EXCEEDED`)
16. Overflow safety assertion: `maximum_objective < 2**62` → `INVALID_INPUT` (`OBJECTIVE_OVERFLOW`) if violated.

---

## 6. Solver Status & Output-Field Semantics

- **Public statuses:** `OPTIMAL | FEASIBLE | INFEASIBLE | UNKNOWN | INVALID_INPUT`.
- **`UNKNOWN`:** No valid assignment was produced within the time limit. Strict infeasibility may or may not have been proven. Consult `conflicts[]` to understand which phase completed and what was established (`SOLVER_TIMEOUT` vs `STRICT_INFEASIBLE_RELAX_TIMEOUT`).
- **`OPTIMAL` with `relaxation_applied: true`:** Optimal for the **relaxed** objective only.
- **`MODEL_INVALID` (`1`):** Internal solver/model bug (logged internally and raised/returned as an internal 500 error, never masked as `INVALID_INPUT`).
- **Table & Guest Metrics:**
  - For no-assignment statuses (`INFEASIBLE`, `UNKNOWN`, `INVALID_INPUT`), `assigned_guests = 0` and `tables_used = 0`. `total_guests = 0` if the input payload could not be parsed; otherwise retain the known guest count.
  - `OPTIMAL` and `FEASIBLE` responses must list **every** table in `assignments[]`, including empty tables with `seats_used: 0` and `guest_ids: []`.
- **`hard_violations` & `baseline_hard_violations`:** Number of violated hard constraint IDs independently recomputed from the final assignment (`0` for strict assignment; actual violated hard constraint count for relaxed assignment; independently recomputed count for baseline; `null` when no corresponding assignment exists).
- **`conflicts[]` categories & `severity`:**
  - Allowed `category` enum (18 values):
    - Preflight structural (`INVALID_INPUT` / `severity: "hard"`): `SCHEMA_VIOLATION`, `DUPLICATE_ID`, `UNKNOWN_REFERENCE`, `INVALID_PARTY`, `UNIT_CONTRADICTION`, `PIN_CONTRADICTION`, `PAIR_LIMIT_EXCEEDED`, `SELF_PAIR`, `OBJECTIVE_OVERFLOW`.
    - Preflight infeasibility (`INFEASIBLE` / `severity: "hard"`): `CAPACITY_SHORTFALL`, `ACCESSIBILITY_SHORTFALL`, `OVERSIZED_UNIT`, `SEPARATION_CONFLICT`.
    - Solver outcomes (`severity: "hard"`): `STRICT_INFEASIBLE`, `RELAXED_INFEASIBLE`, `SOLVER_TIMEOUT`, `STRICT_INFEASIBLE_RELAX_TIMEOUT`, `RELAXED_CONSTRAINT`.
  - `severity: "soft"` is reserved exclusively for optional informational reporting of violated soft constraints in a feasible/optimal assignment (preflight unavoidable-soft-penalty notices go in `warnings[]`).
- **`warnings[]` codes:** `UNAVOIDABLE_SOFT_PENALTY`, `VIP_OVER_STAGE_CAPACITY`, `KEEP_SEPARATE_CONFLICT`, `AVOID_IN_UNIT`.

| Status | `relaxation_applied` | `assignments` | `objective` / `best_bound` | `hard_violations` / `baseline_hard_violations` | `total_soft_penalty` / `baseline_total_soft_penalty` |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `OPTIMAL` | `false` or `true` | Non-empty | Integer / Number | Integer / Integer (or `null` if no baseline) | Integer / Integer (or `null` if no baseline) |
| `FEASIBLE` | `false` or `true` | Non-empty | Integer / Number (or `null`) | Integer / Integer (or `null` if no baseline) | Integer / Integer (or `null` if no baseline) |
| `INFEASIBLE` | `false` | `[]` | `null` / `null` | `null` / `null` | `null` / `null` |
| `UNKNOWN` | `false` | `[]` | `null` / `null` | `null` / `null` | `null` / `null` |
| `INVALID_INPUT` | `false` | `[]` | `null` / `null` | `null` / `null` | `null` / `null` |

---

## 7. Hand-Checkable Reference Example (10 Guests, 3 Tables)

*(All mathematical test fixtures must explicitly set every soft weight in `soft_weights`.)*

### Setup
- **Tables:** `T1` (cap 4, `main_hall`, `wheelchair_accessible: true`), `T2` (cap 4, `main_hall`, `wheelchair_accessible: false`), `T3` (cap 4, `quiet_corner`, `wheelchair_accessible: false`).
- **Guests:**
  - `P1 = {G1, G2, G3}`, family `FA`, party of 3.
  - `G4`: family `FA`, `wheelchair_required: true` (step-free).
  - `G5`, `G9`: family `FB`.
  - `G6`, `G10`: family `FC`.
  - `G7`, `G8`: family `FD`.
- **Constraints:** `must_separate(G5, G6)`, `keep_together(G7, G8, weight=8)`.
- **Explicit Weights:** `family_cohesion: 10`, `keep_together_default: 8`, `vip_stage_proximity: 0`, `elder_preference: 0`, `dietary_grouping: 0`, `avoid_together_default: 0`, `soft_zone_preference_default: 0`, `table_balance: 0`.

### Expected Optimum
- `status = "OPTIMAL"`, `relaxation_applied = false`, `hard_violations = 0`, `total_soft_penalty = 0`.
- `T1` always contains `{G1, G2, G3, G4}` (`P1` size 3 + `G4` step-free = 4/4 seats; `G4` must be at `T1` because only `T1` is step-free, and `P1` fills the remaining 3 seats for 0 `FA` split penalty).
- `FB = {G5, G9}` and `FC = {G6, G10}` occupy `T2` and `T3` (one family per table, satisfying `must_separate(G5, G6)` with 0 split penalty).
- `FD = {G7, G8}` joins either `T2` or `T3` together (satisfying both `keep_together` and `FD` cohesion).
- **4 equivalent optimal arrangements:** `(FB@T2, FC@T3)` or `(FC@T2, FB@T3)` × `(FD@T2 or FD@T3)`.

### Required Test Variants
- **(a) `T1` is not step-free:** Preflight returns `status = "INFEASIBLE"`, `conflicts[]` contains `category = "ACCESSIBILITY_SHORTFALL"`.
- **(b) Add `must_separate(G1, G2)`:** `G1, G2 ∈ P1` → preflight returns `status = "INVALID_INPUT"` (`UNIT_CONTRADICTION`).
- **(c) Add `must_separate(G7, G8)`:** Strict solve returns `status = "OPTIMAL"`, `relaxation_applied = false`, `hard_violations = 0`, `total_soft_penalty = 18` (`keep_together` penalty `8` + `FD` split penalty `10`), 4 equivalent optimal arrangements, plus `KEEP_SEPARATE_CONFLICT` in `warnings[]`.
- **(d) Add `must_separate(G1, G4)` and `hard_zone_preferences(G1, ["main_hall"])` with `T1` (`main_hall`, step-free), `T2` (`exit_near`, non-step-free), `T3` (`quiet_corner`, non-step-free):**
  - Bounds: $B_{\text{fam}} = 10 \times (1+1+1+1) = 40$, $B_{\text{keep}} = 8$, all others `0` → $B_{\text{soft}} = 48$, $M = 1 + 48 = 49$.
  - With `allow_relaxation = false`: strict solve returns `status = "INFEASIBLE"`, `relaxation_applied = false`, `assignments = []`, `objective = null`, `best_bound = null`, `hard_violations = null`, `total_soft_penalty = null`, `baseline_hard_violations = null`, `baseline_total_soft_penalty = null`, and `conflicts[]` reports `STRICT_INFEASIBLE`.
  - With `allow_relaxation = true`: strict solve is `INFEASIBLE`; relaxed solve returns `status = "OPTIMAL"`, `relaxation_applied = true`, `objective = 49`, `hard_violations = 1`, `total_soft_penalty = 0`, `must_separate(G1, G4)` reported in `conflicts[]` (`RELAXED_CONSTRAINT`), and **4 optimal arrangements** (`(FB@T2, FC@T3)` or `(FC@T2, FB@T3)` × `(FD@T2 or FD@T3)` with `P1 + G4` at `T1`).
