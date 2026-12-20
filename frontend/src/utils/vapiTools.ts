import type {
  HardZonePreference,
  PairConstraint,
  ShaadiSeatingInput,
  ShaadiSeatingOutput,
  SoftZonePreference,
  TableConfig,
  Zone,
} from '../types/seating';
import { recommendPackage, type PackageSelection } from './vapiPackages';

const VALID_ZONES = new Set<Zone>(['stage_front', 'main_hall', 'exit_near', 'quiet_corner']);

export type VapiToolName =
  | 'select_package'
  | 'configure_event'
  | 'configure_tables'
  | 'add_constraints'
  | 'check_csv_status'
  | 'get_review_summary'
  | 'run_seating_solver';

export interface VapiToolContext {
  getInput: () => ShaadiSeatingInput;
  getPackageSelection: () => PackageSelection | null;
  isOrganiserConfirmed: () => boolean;
  setPackageSelection: (pkg: PackageSelection | null) => void;
  updateInput: (updater: (prev: ShaadiSeatingInput) => ShaadiSeatingInput) => void;
  runSolve: () => Promise<ShaadiSeatingOutput | null>;
}

export interface VapiToolResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

function parseArgs(rawArgs: unknown): Record<string, unknown> {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return rawArgs as Record<string, unknown>;
  }
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export async function executeVapiToolCall(
  toolName: string,
  rawArgs: unknown,
  ctx: VapiToolContext,
): Promise<VapiToolResult> {
  const args = parseArgs(rawArgs);

  switch (toolName) {
    case 'select_package': {
      const count = Number(args.actual_guest_count);
      const rec = recommendPackage(count);
      if (!rec.supported) {
        return { ok: false, error: rec.message, ...rec };
      }
      ctx.setPackageSelection(rec);
      return { ok: true, ...rec };
    }

    case 'configure_event': {
      const patch: Partial<ShaadiSeatingInput['event']> = {};
      if (typeof args.name === 'string' && args.name.trim()) {
        patch.name = args.name.trim();
      }
      if (typeof args.allow_relaxation === 'boolean') {
        patch.allow_relaxation = args.allow_relaxation;
      }
      if (typeof args.max_solve_seconds === 'number' && Number.isFinite(args.max_solve_seconds)) {
        if (args.max_solve_seconds < 1 || args.max_solve_seconds > 25) {
          return { ok: false, error: 'max_solve_seconds must be between 1 and 25.' };
        }
        patch.max_solve_seconds = Math.round(args.max_solve_seconds);
      }
      if (Object.keys(patch).length === 0) {
        return { ok: false, error: 'Provide at least one valid event field (name, allow_relaxation, max_solve_seconds).' };
      }
      ctx.updateInput((prev) => ({
        ...prev,
        event: { ...prev.event, ...patch },
      }));
      return { ok: true, updated_event: { ...ctx.getInput().event, ...patch } };
    }

    case 'configure_tables': {
      if (!Array.isArray(args.tables) || args.tables.length === 0) {
        return {
          ok: false,
          error: 'Explicit table list is required (1 to 50 tables). Never invent or assume table configurations.',
        };
      }
      if (args.tables.length > 50) {
        return { ok: false, error: 'Maximum 50 tables are supported.' };
      }
      const nextTables: TableConfig[] = [];
      const seenIds = new Set<string>();
      for (let i = 0; i < args.tables.length; i += 1) {
        const raw = args.tables[i] as Record<string, unknown>;
        if (!raw || typeof raw !== 'object') {
          return { ok: false, error: `Table at index ${i} must be an object.` };
        }
        const tableId = typeof raw.table_id === 'string' && raw.table_id.trim() ? raw.table_id.trim() : `T${i + 1}`;
        if (seenIds.has(tableId)) {
          return { ok: false, error: `Duplicate table_id '${tableId}'.` };
        }
        seenIds.add(tableId);
        const cap = Number(raw.capacity);
        if (!Number.isInteger(cap) || cap < 1 || cap > 24) {
          return { ok: false, error: `Table '${tableId}' capacity must be an integer between 1 and 24.` };
        }
        const zone = raw.zone as Zone;
        if (!VALID_ZONES.has(zone)) {
          return {
            ok: false,
            error: `Table '${tableId}' has invalid zone '${String(raw.zone)}'. Allowed: stage_front, main_hall, exit_near, quiet_corner.`,
          };
        }
        nextTables.push({
          table_id: tableId,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Table ${i + 1}`,
          capacity: cap,
          zone,
          wheelchair_accessible: Boolean(raw.wheelchair_accessible),
        });
      }
      ctx.updateInput((prev) => ({ ...prev, tables: nextTables }));
      const totalCapacity = nextTables.reduce((sum, t) => sum + t.capacity, 0);
      return {
        ok: true,
        table_count: nextTables.length,
        total_table_capacity: totalCapacity,
        wheelchair_accessible_tables: nextTables.filter((t) => t.wheelchair_accessible).length,
      };
    }

    case 'add_constraints': {
      const current = ctx.getInput();
      const guestIds = new Set(current.guests.map((g) => g.guest_id));
      const hasUploadedGuests = guestIds.size > 0;

      const nextMustTogether: PairConstraint[] = [];
      const nextMustSeparate: PairConstraint[] = [];
      const nextHardZones: HardZonePreference[] = [];
      const nextSoftZones: SoftZonePreference[] = [];

      const validatePairList = (
        rawList: unknown,
        prefix: string,
        out: PairConstraint[],
      ): string | null => {
        if (rawList === undefined) return null;
        if (!Array.isArray(rawList)) return `${prefix} must be an array.`;
        for (let i = 0; i < rawList.length; i += 1) {
          const item = rawList[i] as Record<string, unknown>;
          const ga = typeof item?.guest_a === 'string' ? item.guest_a.trim() : '';
          const gb = typeof item?.guest_b === 'string' ? item.guest_b.trim() : '';
          if (!ga || !gb || ga === gb) {
            return `${prefix}[${i}] must specify two distinct guest IDs.`;
          }
          if (hasUploadedGuests && (!guestIds.has(ga) || !guestIds.has(gb))) {
            return `${prefix}[${i}] references unknown guest ID (${ga}, ${gb}).`;
          }
          out.push({
            constraint_id:
              typeof item.constraint_id === 'string' && item.constraint_id.trim()
                ? item.constraint_id.trim()
                : `${prefix}_${Date.now()}_${i}`,
            guest_a: ga,
            guest_b: gb,
          });
        }
        return null;
      };

      const mtErr = validatePairList(args.must_together, 'must_together', nextMustTogether);
      if (mtErr) return { ok: false, error: mtErr };
      const msErr = validatePairList(args.must_separate, 'must_separate', nextMustSeparate);
      if (msErr) return { ok: false, error: msErr };

      const validateZoneList = (
        rawList: unknown,
        prefix: string,
        isHard: boolean,
      ): string | null => {
        if (rawList === undefined) return null;
        if (!Array.isArray(rawList)) return `${prefix} must be an array.`;
        for (let i = 0; i < rawList.length; i += 1) {
          const item = rawList[i] as Record<string, unknown>;
          const gid = typeof item?.guest_id === 'string' ? item.guest_id.trim() : '';
          const zones = Array.isArray(item?.preferred_zones) ? (item.preferred_zones as Zone[]) : [];
          if (!gid || zones.length === 0 || zones.some((z) => !VALID_ZONES.has(z))) {
            return `${prefix}[${i}] must specify a valid guest_id and non-empty valid preferred_zones.`;
          }
          if (hasUploadedGuests && !guestIds.has(gid)) {
            return `${prefix}[${i}] references unknown guest_id '${gid}'.`;
          }
          const cid =
            typeof item.constraint_id === 'string' && item.constraint_id.trim()
              ? item.constraint_id.trim()
              : `${prefix}_${Date.now()}_${i}`;
          if (isHard) {
            nextHardZones.push({
              constraint_id: cid,
              guest_id: gid,
              preferred_zones: zones,
              relaxable: typeof item.relaxable === 'boolean' ? item.relaxable : true,
            });
          } else {
            nextSoftZones.push({
              constraint_id: cid,
              guest_id: gid,
              preferred_zones: zones,
            });
          }
        }
        return null;
      };

      const hzErr = validateZoneList(args.hard_zone_preferences, 'hard_zone_preferences', true);
      if (hzErr) return { ok: false, error: hzErr };
      const szErr = validateZoneList(args.soft_zone_preferences, 'soft_zone_preferences', false);
      if (szErr) return { ok: false, error: szErr };

      ctx.updateInput((prev) => ({
        ...prev,
        constraints: {
          ...prev.constraints,
          must_together: [...prev.constraints.must_together, ...nextMustTogether],
          must_separate: [...prev.constraints.must_separate, ...nextMustSeparate],
          hard_zone_preferences: [...prev.constraints.hard_zone_preferences, ...nextHardZones],
          soft_zone_preferences: [...prev.constraints.soft_zone_preferences, ...nextSoftZones],
        },
      }));

      return {
        ok: true,
        added: {
          must_together: nextMustTogether.length,
          must_separate: nextMustSeparate.length,
          hard_zone_preferences: nextHardZones.length,
          soft_zone_preferences: nextSoftZones.length,
        },
      };
    }

    case 'check_csv_status': {
      const input = ctx.getInput();
      const pkg = ctx.getPackageSelection();
      const uploadedCount = input.guests.length;
      const totalSeatsRequired = input.guests.reduce((s, g) => s + (g.seats_required ?? 1), 0);
      const totalTableCapacity = input.tables.reduce((s, t) => s + t.capacity, 0);
      return {
        ok: true,
        csv_uploaded: uploadedCount > 0,
        uploaded_guest_count: uploadedCount,
        actual_guest_count: pkg?.actual_guest_count ?? null,
        package_capacity: pkg?.package_capacity ?? null,
        matches_expected_count:
          pkg !== null && uploadedCount > 0 ? uploadedCount === pkg.actual_guest_count : false,
        wheelchair_guests: input.guests.filter((g) => g.wheelchair_required).length,
        elder_guests: input.guests.filter((g) => g.age_group === 'elder').length,
        vip_guests: input.guests.filter((g) => g.vip).length,
        total_seats_required: totalSeatsRequired,
        total_table_capacity: totalTableCapacity,
      };
    }

    case 'get_review_summary': {
      const input = ctx.getInput();
      const pkg = ctx.getPackageSelection();
      const confirmed = ctx.isOrganiserConfirmed();
      const totalSeats = input.guests.reduce((s, g) => s + (g.seats_required ?? 1), 0);
      const totalCapacity = input.tables.reduce((s, t) => s + t.capacity, 0);
      const blockingReasons: string[] = [];
      if (input.guests.length === 0) {
        blockingReasons.push('Guest CSV has not been uploaded yet.');
      }
      if (input.tables.length === 0) {
        blockingReasons.push('No tables configured.');
      }
      if (totalSeats > totalCapacity) {
        blockingReasons.push(`Seat demand (${totalSeats}) exceeds total table capacity (${totalCapacity}).`);
      }
      if (!confirmed) {
        blockingReasons.push(
          "Organiser has not yet ticked the confirmation checkbox on the website. Ask the organiser to tick 'I confirm the package, tables, uploaded CSV guests, and constraints are ready to solve' in the Shaadi AI Concierge panel before calling run_seating_solver.",
        );
      }
      return {
        ok: true,
        package_selection: pkg,
        event: input.event,
        table_count: input.tables.length,
        total_table_capacity: totalCapacity,
        accessible_tables: input.tables.filter((t) => t.wheelchair_accessible).length,
        uploaded_guest_count: input.guests.length,
        total_seats_required: totalSeats,
        wheelchair_guests: input.guests.filter((g) => g.wheelchair_required).length,
        elder_guests: input.guests.filter((g) => g.age_group === 'elder').length,
        vip_guests: input.guests.filter((g) => g.vip).length,
        constraint_counts: {
          must_together: input.constraints.must_together.length,
          must_separate: input.constraints.must_separate.length,
          hard_zone_preferences: input.constraints.hard_zone_preferences.length,
          soft_zone_preferences: input.constraints.soft_zone_preferences.length,
        },
        organiser_confirmed: confirmed,
        ready_to_solve: blockingReasons.length === 0,
        blocking_reasons: blockingReasons,
        next_step: confirmed
          ? 'Ready to run run_seating_solver.'
          : "Explain the summary and ask the organiser to tick the confirmation checkbox on the website before solving.",
      };
    }

    case 'run_seating_solver': {
      const input = ctx.getInput();
      if (input.guests.length === 0) {
        return {
          ok: false,
          error: 'No guest CSV has been uploaded yet. Instruct the organiser to upload their guest CSV first.',
        };
      }
      if (!ctx.isOrganiserConfirmed()) {
        return {
          ok: false,
          error:
            "Organiser confirmation is required before solving. Explain that the organiser must tick the confirmation checkbox ('I confirm the package, tables, uploaded CSV guests, and constraints are ready to solve') on the website, then try again.",
        };
      }
      if (input.tables.length === 0) {
        return { ok: false, error: 'At least one table must be configured before solving.' };
      }

      try {
        const result = await ctx.runSolve();
        if (!result) {
          return {
            ok: false,
            error: 'Solve did not complete (cancelled or superseded by a newer request).',
          };
        }
        return {
          ok: true,
          status: result.status,
          relaxation_applied: result.relaxation_applied,
          solve_time_ms: result.solve_time_ms,
          assigned_guests: result.metrics.assigned_guests,
          total_guests: result.metrics.total_guests,
          tables_used: result.metrics.tables_used,
          hard_violations: result.metrics.hard_violations,
          total_soft_penalty: result.metrics.total_soft_penalty,
          conflicts: result.conflicts,
          warnings: result.warnings,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Solver execution failed.',
        };
      }
    }

    default:
      return { ok: false, error: `Unknown Vapi tool '${toolName}'.` };
  }
}

export const VAPI_TOOL_DEFINITIONS = [
  {
    name: 'select_package',
    description: 'Select the smallest fixed commercial package (100, 200, or 400 seats) for the actual guest count.',
    parameters: {
      type: 'object',
      required: ['actual_guest_count'],
      properties: {
        actual_guest_count: { type: 'integer', minimum: 1 },
      },
    },
  },
  {
    name: 'configure_event',
    description: 'Update event name, relaxation setting, or solve time budget.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        allow_relaxation: { type: 'boolean' },
        max_solve_seconds: { type: 'integer', minimum: 1, maximum: 25 },
      },
    },
  },
  {
    name: 'configure_tables',
    description: 'Configure venue tables explicitly provided by the organiser.',
    parameters: {
      type: 'object',
      required: ['tables'],
      properties: {
        tables: {
          type: 'array',
          items: {
            type: 'object',
            required: ['capacity', 'zone'],
            properties: {
              table_id: { type: 'string' },
              name: { type: 'string' },
              capacity: { type: 'integer', minimum: 1, maximum: 24 },
              zone: { type: 'string', enum: ['stage_front', 'main_hall', 'exit_near', 'quiet_corner'] },
              wheelchair_accessible: { type: 'boolean' },
            },
          },
        },
      },
    },
  },
  {
    name: 'add_constraints',
    description: 'Add must_together, must_separate, or zone preference constraints.',
    parameters: {
      type: 'object',
      properties: {
        must_together: { type: 'array' },
        must_separate: { type: 'array' },
        hard_zone_preferences: { type: 'array' },
        soft_zone_preferences: { type: 'array' },
      },
    },
  },
  {
    name: 'check_csv_status',
    description: 'Check whether a guest CSV has been uploaded in the frontend and inspect real guest counts.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_review_summary',
    description: 'Get the current event, package, table, CSV, and confirmation summary before solving.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'run_seating_solver',
    description: 'Execute the FastAPI OR-Tools CP-SAT solver after CSV upload and organiser confirmation.',
    parameters: { type: 'object', properties: {} },
  },
] as const;
