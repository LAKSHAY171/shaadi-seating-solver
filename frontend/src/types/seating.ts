export type Zone = 'stage_front' | 'main_hall' | 'exit_near' | 'quiet_corner';
export type Side = 'bride' | 'groom' | 'mutual';
export type AgeGroup = 'child' | 'adult' | 'elder';
export type Dietary = 'veg' | 'jain' | 'non_veg' | 'vegan';

export interface TableConfig {
  table_id: string;
  name: string;
  capacity: number;
  zone: Zone;
  wheelchair_accessible: boolean;
}

export interface GuestConfig {
  guest_id: string;
  name: string;
  family_group: string;
  side: Side;
  age_group?: AgeGroup;
  vip?: boolean;
  wheelchair_required?: boolean;
  seats_required?: number;
  dietary?: Dietary;
  party_id?: string | null;
  pinned_table_id?: string | null;
}

export interface PairConstraint {
  constraint_id: string;
  guest_a: string;
  guest_b: string;
  weight?: number;
}

export interface HardZonePreference {
  constraint_id: string;
  guest_id: string;
  preferred_zones: Zone[];
  relaxable?: boolean;
}

export interface SoftZonePreference {
  constraint_id: string;
  guest_id: string;
  preferred_zones: Zone[];
  weight?: number;
}

export interface SoftWeights {
  family_cohesion: number;
  vip_stage_proximity: number;
  elder_preference: number;
  dietary_grouping: number;
  keep_together_default: number;
  avoid_together_default: number;
  soft_zone_preference_default: number;
  table_balance: 0;
}

export interface ShaadiSeatingInput {
  schema_version: '1.0.0';
  event: {
    event_id: string;
    name: string;
    max_solve_seconds?: number;
    random_seed?: number;
    num_workers?: number;
    allow_relaxation?: boolean;
  };
  tables: TableConfig[];
  guests: GuestConfig[];
  constraints: {
    must_together: PairConstraint[];
    must_separate: PairConstraint[];
    keep_together: PairConstraint[];
    avoid_together: PairConstraint[];
    hard_zone_preferences: HardZonePreference[];
    soft_zone_preferences: SoftZonePreference[];
    soft_weights: SoftWeights;
  };
}

export type SolverStatus = 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'UNKNOWN' | 'INVALID_INPUT';

export interface TableAssignment {
  table_id: string;
  table_name: string;
  zone: Zone;
  capacity: number;
  seats_used: number;
  guest_ids: string[];
}

export interface ConflictItem {
  conflict_id: string;
  constraint_ids: string[];
  severity: 'hard' | 'soft';
  category: string;
  description: string;
  involved_guest_ids: string[];
  suggested_relaxation: string | null;
}

export interface WarningItem {
  code: string;
  message: string;
  constraint_ids: string[];
  guest_ids: string[];
}

export interface ShaadiSeatingOutput {
  schema_version: '1.0.0';
  event_id: string;
  status: SolverStatus;
  relaxation_applied: boolean;
  solve_time_ms: number;
  objective: number | null;
  best_bound: number | null;
  metrics: {
    total_guests: number;
    assigned_guests: number;
    tables_used: number;
    hard_violations: number | null;
    total_soft_penalty: number | null;
    baseline_hard_violations: number | null;
    baseline_total_soft_penalty: number | null;
  };
  assignments: TableAssignment[];
  conflicts: ConflictItem[];
  warnings: WarningItem[];
}

export interface ManualValidationResult {
  valid: boolean;
  non_relaxable_valid?: boolean;
  error: string | null;
  assigned_guests?: number;
  tables_used?: number;
  hard_violations: number | null;
  relaxable_hard_violations?: number | null;
  total_soft_penalty: number | null;
  conflicts: ConflictItem[];
  validation_summary?: string;
}

export interface ManualEditState {
  assignments: TableAssignment[];
  validation: ManualValidationResult;
  editedAt: string;
}
