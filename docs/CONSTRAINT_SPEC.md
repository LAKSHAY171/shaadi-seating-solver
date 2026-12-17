# Constraint Specification (Pending Lead Algorithm Engineer Formulation)

*Awaiting Claude's mathematical formulation for:*
1. Decision variables (`x[g, t]` guest-to-table assignment)
2. Hard constraints:
   - Every guest assigned to exactly 1 table
   - Table capacity (`sum_g x[g, t] <= capacity[t]`)
   - Wheelchair accessibility (`wheelchair_required[g] => wheelchair_accessible[t]`)
   - `must_sit_together` pairs (same table)
   - `must_separate` pairs (different tables)
   - Hard `zone_preferences` (if `hard: true`)
3. Soft objectives & weights:
   - Family / `party_id` cohesion
   - VIP `stage_front` proximity
   - Elder `stage_front` or `quiet_corner` preference
   - Dietary grouping
   - Soft `zone_preferences`
4. Infeasibility handling & minimal relaxation strategy (how to identify conflicting constraints and return actionable `conflicts[]` entries).
