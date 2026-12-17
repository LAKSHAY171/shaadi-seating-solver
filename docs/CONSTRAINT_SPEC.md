# Constraint Specification — Shaadi Seating Solver (MVP)

**Verified Runtime:** `ortools == 9.15.6755` (Python 3.11)  
**Verified CP-SAT Status Constants (`ortools.sat.python.cp_model`):**
- `cp_model.OPTIMAL` (`4`) → `status = "OPTIMAL"`
- `cp_model.FEASIBLE` (`2`) → `status = "FEASIBLE"`
- `cp_model.INFEASIBLE` (`3`) → `status = "INFEASIBLE"`
- `cp_model.UNKNOWN` (`0`) → `status = "UNKNOWN"`
- `cp_model.MODEL_INVALID` (`1`) → Internal solver/model error (not `INVALID_INPUT`; handled via internal error path and logging—see Section 6)

**Verified `CpSolver.parameters` Attributes:**
- `max_time_in_seconds` (capped at `25` seconds for synchronous MVP API)
- `num_workers` (`1` for deterministic tests)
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
| Allowed tables (`allowed_table_ids`) | **Hard** | **No** | $x[u, t] = 0$ if $t \notin \bigcap_{g \in u} \text{allowed\_table\_ids}(g)$ |
| `must_together` | **Hard** | **No** | Implemented via pre-model transitive merging into $U$ |
| `must_separate` | **Hard** | **Yes** | $x[u(a), t] + x[u(b), t] \le 1 \quad \forall t \in T$ (unless relaxed) |
| `hard_zone_preferences` | **Hard** | **Yes** | $x[u(g), t] = 0$ if $z(t) \notin \text{preferred\_zones}(g)$ (unless relaxed) |
| `keep_together` | **Soft** | N/A | Penalizes assigning $u(a)$ and $u(b)$ to different tables |
| `avoid_together` | **Soft** | N/A | Penalizes assigning $u(a)$ and $u(b)$ to the same table |
| `soft_zone_preferences` | **Soft** | N/A | Penalizes assigning $u(g)$ to a table outside `preferred_zones(g)` |

---

## 3. Soft Objectives & Starting Weights

All soft penalties are **non-negative integer terms**. The solver minimizes their sum.
`metrics.total_soft_penalty` (and `metrics.baseline_total_soft_penalty`) is the **integer sum of all soft-constraint penalties independently recomputed by the validator** from the final assignment, **excluding** any big-$M$ relaxation penalty. `metrics.raw_solver_objective` preserves the raw CP-SAT objective (which includes big-$M$ terms if relaxation was applied).

### Configurable Starting Weights (Initial Product Assumptions)

| Preference | Config Key | Starting Weight |
| :--- | :--- | :---: |
| Family cohesion | `family_cohesion` | **10** |
| VIP stage proximity | `vip_stage_proximity` | **8** |
| Elder preference | `elder_preference` | **6** |
| Dietary grouping | `dietary_grouping` | **3** |
| Keep together | `keep_together` / `keep_together_default` | **8** |
| Avoid together | `avoid_together` / `avoid_together_default` | **12** |
| Soft zone preference | `soft_zone_preferences` / `soft_zone_preference_default` | **5** |
| Table balance | `table_balance` | **0** |

### S1. Family Cohesion ($w_{\text{family}} = 10$)
For each family $f$, let $U_f \subseteq U$ be the set of solver units with at least one member belonging to $f$. Skip families with $|U_f| \le 1$.
- Binary variables: $\text{used}[f, t] \in \{0, 1\} \quad \forall t \in T$
- Linking constraints: $\text{used}[f, t] \ge x[u, t] \quad \forall u \in U_f, \forall t \in T$
- Penalty:
  $$P_{\text{family}} = w_{\text{family}} \cdot \sum_{f: |U_f| \ge 2} \left( \sum_{t \in T} \text{used}[f, t] - 1 \right)$$
- **Limitation:** Counts the number of tables occupied by family $f$, not the number of people split (a 9/1 split and a 5/5 split receive the same penalty). A multi-family merged unit contributes to each relevant family.

### S2. VIP Stage Proximity ($w_{\text{vip}} = 8$)
Zone costs $c_{\text{vip}}[z]$: `stage_front: 0`, `main_hall: 1`, `quiet_corner: 2`, `exit_near: 2`.
- Penalty (one term per VIP guest $g \in G_{\text{vip}}$):
  $$P_{\text{vip}} = w_{\text{vip}} \cdot \sum_{g \in G_{\text{vip}}} \sum_{t \in T} c_{\text{vip}}[z(t)] \cdot x[u(g), t]$$
- If total VIP seat demand exceeds `stage_front` capacity, emit a preflight warning that some soft penalty is unavoidable (do **not** mark infeasible).

### S3. Elder Preference ($w_{\text{elder}} = 6$)
Zone costs $c_{\text{elder}}[z]$: `stage_front: 0`, `quiet_corner: 0`, `main_hall: 1`, `exit_near: 2`.
- Penalty (one term per guest $g \in G_{\text{elder}}$):
  $$P_{\text{elder}} = w_{\text{elder}} \cdot \sum_{g \in G_{\text{elder}}} \sum_{t \in T} c_{\text{elder}}[z(t)] \cdot x[u(g), t]$$
- *Product assumption:* Preferring `stage_front`/`quiet_corner` over `exit_near` is an MVP assumption, not a universal accessibility rule. A guest who is both VIP and elder incurs both S2 and S3.

### S4. Dietary Grouping ($w_{\text{diet}} = 3$)
For each diet $d \in \{\text{veg}, \text{jain}, \text{non\_veg}, \text{vegan}\}$, let $U_d \subseteq U$ be units with at least one member of diet $d$. Let $D_{\text{present}} = \{d : |U_d| \ge 1\}$.
- Binary variables: $\text{used}[d, t] \in \{0, 1\} \quad \forall d \in D_{\text{present}}, \forall t \in T$
- Linking constraints: $\text{used}[d, t] \ge x[u, t] \quad \forall u \in U_d, \forall t \in T$
- Penalty:
  $$P_{\text{diet}} = w_{\text{diet}} \cdot \left( \sum_{d \in D_{\text{present}}} \sum_{t \in T} \text{used}[d, t] - |D_{\text{present}}| \right)$$
- *Note:* Mixed-diet families may make zero penalty impossible; this is acceptable. Dietary grouping does **not** forbid different diets from sharing a table.

### S5. Pairwise Preferences (`keep_together`: 8, `avoid_together`: 12)
For each active pair $c = (u(a), u(b), w_c)$ with $w_c > 0$ (skip auxiliary variables when $w_c = 0$):
- **`keep_together`:** For each table $t \in T$, binary $d_{c, t} \in \{0, 1\}$ with:
  $$d_{c, t} \ge x[u(a), t] - x[u(b), t]$$
  Penalty: $w_c \cdot \sum_{t \in T} d_{c, t}$ (equals $w_c$ when $u(a)$ and $u(b)$ sit at different tables, $0$ when at the same table).
- **`avoid_together`:** For each table $t \in T$, binary $q_{c, t} \in \{0, 1\}$ with:
  $$q_{c, t} \ge x[u(a), t] + x[u(b), t] - 1$$
  Penalty: $w_c \cdot \sum_{t \in T} q_{c, t}$ (equals $w_c$ when $u(a)$ and $u(b)$ share a table, $0$ otherwise).
- Preflight handles self-pairs, reversed duplicate pairs, and pairs collapsed into the same merged unit.

### S6. Soft Zone Preferences ($w_{\text{zone}} = 5$)
Input: `constraints.soft_zone_preferences[]`, each `{constraint_id, guest_id, preferred_zones, weight}`.
For each entry $c = (g, Z_c, w_c)$ with $w_c > 0$:
- Penalty:
  $$P_{\text{zone}, c} = w_c \cdot \sum_{t \in T: z(t) \notin Z_c} x[u(g), t]$$
  (No extra auxiliary variable required—linear directly in $x[u(g), t]$.)

### S7. Table Balance ($w_{\text{balance}} = 0$)
Disabled (`0`) by default in MVP so it does not conflict with family cohesion.

---

## 4. Relaxation & Big-$M$ Derivation

Relaxation is triggered **only** after a strict solve returns `INFEASIBLE` (never on `UNKNOWN`).
- **Time budget split:** 60% strict phase / 40% relaxed phase (tunable starting policy, not a proven optimum).
- **Relaxable hard constraints:** Only `must_separate` (binary slack $r_c \in \{0, 1\}$: $x[u(a), t] + x[u(b), t] \le 1 + r_c$) and `hard_zone_preferences` (binary slack $r_c \in \{0, 1\}$: $\sum_{t: z(t) \notin Z_c} x[u(g), t] \le r_c$).
- **Non-relaxable hard constraints:** Exactly-one assignment, capacity, accessibility, pinned tables, `allowed_table_ids`, and `must_together`.

### Complete Big-$M$ Upper Bound Derivation
To guarantee that relaxing **any single** hard constraint costs strictly more than all possible soft-penalty improvements combined, set:
$$M = 1 + U_{\text{soft}}$$
where $U_{\text{soft}}$ sums the worst-case upper bound of every active soft objective term:
1. **Family cohesion:** $U_{\text{family}} = w_{\text{family}} \cdot \sum_{f: |U_f| \ge 2} \big(\min(|U_f|, |T|) - 1\big)$
2. **VIP proximity:** $U_{\text{vip}} = w_{\text{vip}} \cdot |G_{\text{vip}}| \cdot \max_{t \in T} c_{\text{vip}}[z(t)]$
3. **Elder preference:** $U_{\text{elder}} = w_{\text{elder}} \cdot |G_{\text{elder}}| \cdot \max_{t \in T} c_{\text{elder}}[z(t)]$
4. **Dietary grouping:** $U_{\text{diet}} = w_{\text{diet}} \cdot \sum_{d \in D_{\text{present}}} \big(\min(|U_d|, |T|) - 1\big)$
5. **Pairwise `keep_together`:** $U_{\text{keep}} = \sum_{c \in C_{\text{keep}}} w_c$
6. **Pairwise `avoid_together`:** $U_{\text{avoid}} = \sum_{c \in C_{\text{avoid}}} w_c$
7. **Soft zone preferences:** $U_{\text{zone}} = \sum_{c \in C_{\text{soft\_zone}}} w_c$
8. **Table balance:** $U_{\text{balance}} = 0$ (or $w_{\text{balance}} \cdot \sum_{t \in T} \text{capacity}(t)$ if enabled)

$$M = 1 + U_{\text{family}} + U_{\text{vip}} + U_{\text{elder}} + U_{\text{diet}} + U_{\text{keep}} + U_{\text{avoid}} + U_{\text{zone}} + U_{\text{balance}}$$

Relaxed objective: $\min \left( M \cdot \sum_{c \in C_{\text{relaxable}}} r_c + P_{\text{soft}} \right)$.  
An independent validator recomputes all hard/soft violations from the final `assignments[]` rather than trusting solver auxiliary variables.

---

## 5. Preflight Validation Checks

1. Duplicate `guest_id` / `table_id` and malformed fields → `INVALID_INPUT`
2. Unknown `guest_id` / `table_id` references → `INVALID_INPUT`
3. Duplicate `constraint_id` across **all** constraint arrays → `INVALID_INPUT`
4. Empty `party_id` (`""`) or invalid party data (`null` allowed) → `INVALID_INPUT`
5. Transitive merging of `party_id` and `must_together` into solver units $U$
6. Merged unit $\text{seats}(u) > \max_{t \in T} \text{capacity}(t)$ → `INFEASIBLE` (preflight)
7. Merged unit with `wheelchair_required` having $\text{seats}(u) > \max_{t \in T_{\text{acc}}} \text{capacity}(t)$ → `INFEASIBLE` (preflight)
8. `must_separate` pair inside the same merged unit → `INVALID_INPUT`
9. Contradictory `pinned_table_id` across members of the same merged unit → `INVALID_INPUT`
10. Pinned unit assigned to an inaccessible or disallowed table → `INVALID_INPUT`
11. Pinned units collectively exceeding a table's capacity → `INFEASIBLE` (preflight)
12. Total seat demand exceeding total table capacity → `INFEASIBLE` (preflight)
13. Step-free seat demand exceeding total accessible table capacity → `INFEASIBLE` (preflight, `ACCESSIBILITY_SHORTFALL`). *(Note: passing this check does not guarantee feasibility; packing constraints can still cause strict `INFEASIBLE`.)*
14. Separation graph clique/component requiring more mutually separated units than $|T|$ → `INFEASIBLE` (preflight)
15. Self-pairs (`guest_a == guest_b`) and duplicate/reversed pairs (normalized/deduplicated or flagged)
16. Unavoidable soft penalties (e.g., `keep_together` + `must_separate` on same pair, or `keep_together` pair exceeding max table capacity, or VIP demand exceeding `stage_front` capacity) → `severity: "warning"` in `conflicts[]`
17. Explicit soft-pair cap: max **2,000** explicit pairwise soft constraints (`keep_together` + `avoid_together`) → `INVALID_INPUT` if exceeded.

---

## 6. Solver Status & Internal Error Handling

- **Public statuses:** `OPTIMAL | FEASIBLE | INFEASIBLE | UNKNOWN | INVALID_INPUT`.
- `OPTIMAL` with `relaxation_applied: true` means optimal for the **relaxed** objective only.
- `UNKNOWN` never triggers relaxation.
- `MODEL_INVALID` (`1`) is an internal solver/model bug (logged internally and raised/returned as an internal 500 error, never masked as `INVALID_INPUT`).

---

## 7. Hand-Checkable Reference Example (10 Guests, 3 Tables)

### Setup
- **Tables:** `T1` (cap 4, `main_hall`, `wheelchair_accessible: true`), `T2` (cap 4, `main_hall`, `wheelchair_accessible: false`), `T3` (cap 4, `quiet_corner`, `wheelchair_accessible: false`).
- **Guests:**
  - `P1 = {G1, G2, G3}`, family `FA`, party of 3.
  - `G4`: family `FA`, `wheelchair_required: true` (step-free).
  - `G5`, `G9`: family `FB`.
  - `G6`, `G10`: family `FC`.
  - `G7`, `G8`: family `FD`.
- **Constraints:** `must_separate(G5, G6)`, `keep_together(G7, G8, weight=8)`.
- **Weights:** `family_cohesion = 10`, `keep_together = 8`, all other weights `0`.

### Expected Optimum
- `status = "OPTIMAL"`, `relaxation_applied = false`, `total_soft_penalty = 0`.
- `T1` always contains `{G1, G2, G3, G4}` (`P1` size 3 + `G4` step-free = 4/4 seats; `G4` must be at `T1` because only `T1` is step-free, and `P1` fills the remaining 3 seats for 0 `FA` split penalty).
- `FB = {G5, G9}` and `FC = {G6, G10}` occupy `T2` and `T3` (one family per table, satisfying `must_separate(G5, G6)` with 0 split penalty).
- `FD = {G7, G8}` joins either `T2` or `T3` together (satisfying both `keep_together` and `FD` cohesion).
- **4 equivalent optimal arrangements:** `(FB@T2, FC@T3)` or `(FC@T2, FB@T3)` × `(FD@T2 or FD@T3)`.

### Required Test Variants
- **(a) `T1` is not step-free:** Preflight returns `status = "INFEASIBLE"`, `conflicts[]` contains `category = "ACCESSIBILITY_SHORTFALL"`.
- **(b) Add `must_separate(G1, G2)`:** `G1, G2 ∈ P1` → preflight returns `status = "INVALID_INPUT"` (merged-party contradiction).
- **(c) Add `must_separate(G7, G8)`:** Strict solve returns `status = "OPTIMAL"`, `relaxation_applied = false`, `total_soft_penalty = 18` (`keep_together` penalty `8` + `FD` split penalty `10`), 4 equivalent optimal arrangements, plus a preflight warning for unavoidable soft penalty.
- **(d) Add `must_separate(G1, G4)` and `hard_zone_preferences(G1, ["main_hall"])` (assuming `T1` is the only accessible table, and `G1` is forced with `P1` to `T1` with `G4`):** Strict solve is `INFEASIBLE` (`G4` requires `T1` for step-free access, `P1` of size 3 must fill the remaining 3 seats of `T1` since `T2`/`T3` only have 4 seats and `G1` is in `P1` + `G4` takes `T1`? Wait: `P1` size 3 could sit at `T2` if `G1` is in `main_hall` (`T2` is `main_hall`), leaving `G4` alone at `T1` and splitting `FA`—unless `T1` is the only `main_hall` table! Notice Claude's variant (d) explicitly states `main_hall (T1 only)`, i.e., `T2` is NOT `main_hall`, e.g., `T2` is `exit_near`). With `T1` as the only `main_hall` and only step-free table, strict solve is `INFEASIBLE`; relaxed solve returns `status = "OPTIMAL"`, `relaxation_applied = true`, relaxing `must_separate(G1, G4)` in `conflicts[]`, `total_soft_penalty = 0`, `raw_solver_objective = M`.
