import type {
  ConflictItem,
  GuestConfig,
  Side,
  TableAssignment,
  TableConfig,
} from '../types/seating';
import {
  DEFAULT_LENS,
  getMatchingTableIds,
  isLensActive,
  type LensCategory,
  type LensFilterState,
} from '../utils/lensFilter';

interface VenueBlueprintProps {
  tables: TableConfig[];
  guests: GuestConfig[];
  assignments: TableAssignment[] | null;
  conflicts: ConflictItem[];
  selectedTableId: string;
  lens: LensFilterState;
  solving: boolean;
  onChangeLens: (next: LensFilterState) => void;
  onSelectTable: (tableId: string) => void;
}

function RoundTablePod({
  assignment,
  accessible,
  selected,
  highlighted,
  dimmed,
  hasConflict,
  dense,
  onSelect,
}: {
  assignment: TableAssignment;
  accessible: boolean;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  hasConflict: boolean;
  dense: boolean;
  onSelect: () => void;
}) {
  const size = dense ? 88 : 108;
  const cx = size / 2;
  const cy = size / 2;
  const pipRadius = dense ? 3.2 : 4;
  const orbitR = size / 2 - (dense ? 6 : 8);
  const totalPips = Math.min(24, assignment.capacity);
  const filledPips = Math.min(totalPips, assignment.seats_used);

  const pips = Array.from({ length: totalPips }, (_, idx) => {
    const angle = (idx / totalPips) * Math.PI * 2 - Math.PI / 2;
    return {
      x: cx + orbitR * Math.cos(angle),
      y: cy + orbitR * Math.sin(angle),
      filled: idx < filledPips,
    };
  });

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      title={`${assignment.table_id}: ${assignment.table_name} (${assignment.seats_used}/${assignment.capacity} seats${
        accessible ? ', Step-Free' : ''
      })`}
      className={[
        'venue-table-pod',
        selected ? 'selected' : '',
        highlighted ? 'highlighted' : '',
        dimmed ? 'dimmed' : '',
        hasConflict ? 'has-conflict' : '',
        dense ? 'dense' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="pod-svg"
        aria-hidden="true"
      >
        <circle
          cx={cx}
          cy={cy}
          r={orbitR - (dense ? 7 : 9)}
          className="pod-inner-disc"
        />
        {pips.map((pip, idx) => (
          <circle
            key={idx}
            cx={pip.x}
            cy={pip.y}
            r={pipRadius}
            className={pip.filled ? 'pod-pip filled' : 'pod-pip empty'}
          />
        ))}
      </svg>

      <div className="pod-label">
        <span className="pod-id">{assignment.table_id}</span>
        <strong className="pod-cap">
          {assignment.seats_used}/{assignment.capacity}
        </strong>
        {accessible && (
          <span className="pod-acc" aria-label="Step-Free">
            ♿
          </span>
        )}
      </div>
    </button>
  );
}

export function VenueBlueprint({
  tables,
  guests,
  assignments,
  conflicts,
  selectedTableId,
  lens,
  solving,
  onChangeLens,
  onSelectTable,
}: VenueBlueprintProps) {
  const effectiveAssignments: TableAssignment[] =
    assignments ??
    tables.map((t) => ({
      table_id: t.table_id,
      table_name: t.name,
      zone: t.zone,
      capacity: t.capacity,
      seats_used: 0,
      guest_ids: [],
    }));

  const tableConfigMap = new Map(tables.map((t) => [t.table_id, t]));
  const families = Array.from(new Set(guests.map((g) => g.family_group))).sort();
  const conflictGuests = new Set(conflicts.flatMap((c) => c.involved_guest_ids));

  const lensActive = isLensActive(lens);
  const matchingIds = getMatchingTableIds(effectiveAssignments, guests, conflicts, lens);
  const dense = effectiveAssignments.length > 16;

  const byZone = {
    stage_front: effectiveAssignments.filter((a) => a.zone === 'stage_front'),
    main_hall: effectiveAssignments.filter((a) => a.zone === 'main_hall'),
    quiet_corner: effectiveAssignments.filter((a) => a.zone === 'quiet_corner'),
    exit_near: effectiveAssignments.filter((a) => a.zone === 'exit_near'),
  };

  const midMain = Math.ceil(byZone.main_hall.length / 2);
  const mainLeft = byZone.main_hall.slice(0, midMain);
  const mainRight = byZone.main_hall.slice(midMain);

  const renderPod = (tbl: TableAssignment) => {
    const cfg = tableConfigMap.get(tbl.table_id);
    const hasConflict = tbl.guest_ids.some((gid) => conflictGuests.has(gid));
    const isMatch = matchingIds.has(tbl.table_id);
    return (
      <RoundTablePod
        key={tbl.table_id}
        assignment={tbl}
        accessible={Boolean(cfg?.wheelchair_accessible)}
        selected={selectedTableId === tbl.table_id}
        highlighted={lensActive && isMatch}
        dimmed={lensActive && !isMatch}
        hasConflict={hasConflict}
        dense={dense}
        onSelect={() => onSelectTable(tbl.table_id)}
      />
    );
  };

  return (
    <section className="venue-studio-canvas card" aria-label="Venue Floor Plan Studio">
      {/* Lens Filter Bar */}
      <div className="lens-bar" role="region" aria-label="Floor plan lens filters">
        <div className="lens-inputs">
          <search className="lens-search">
            <label htmlFor="lens-query" className="visually-hidden">
              Search guest, family, or table
            </label>
            <input
              id="lens-query"
              type="search"
              placeholder="Find guest, family, table…"
              value={lens.query}
              onChange={(e) => onChangeLens({ ...lens, query: e.target.value })}
            />
          </search>

          <label htmlFor="lens-family" className="visually-hidden">
            Filter by family
          </label>
          <select
            id="lens-family"
            value={lens.family}
            onChange={(e) => onChangeLens({ ...lens, family: e.target.value })}
          >
            <option value="">All Families</option>
            {families.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <label htmlFor="lens-side" className="visually-hidden">
            Filter by side
          </label>
          <select
            id="lens-side"
            value={lens.side}
            onChange={(e) => onChangeLens({ ...lens, side: e.target.value as '' | Side })}
          >
            <option value="">All Sides</option>
            <option value="bride">Bride</option>
            <option value="groom">Groom</option>
            <option value="mutual">Mutual</option>
          </select>
        </div>

        <div className="lens-pills" role="group" aria-label="Guest attribute lenses">
          {(
            [
              ['all', 'All'],
              ['vip', 'VIP'],
              ['elder', 'Elder'],
              ['step_free', 'Step-Free'],
              ['conflicts', `Conflicts (${conflicts.length})`],
            ] as [LensCategory, string][]
          ).map(([cat, label]) => (
            <button
              key={cat}
              type="button"
              className={`lens-pill ${lens.category === cat ? 'active' : ''}`}
              aria-pressed={lens.category === cat}
              onClick={() => onChangeLens({ ...lens, category: cat })}
            >
              {label}
            </button>
          ))}
          {lensActive && (
            <button
              type="button"
              className="btn-link-clear"
              onClick={() => onChangeLens(DEFAULT_LENS)}
            >
              Reset ({matchingIds.size}/{effectiveAssignments.length})
            </button>
          )}
        </div>
      </div>

      {/* Non-blocking solving banner */}
      {solving && (
        <div className="solving-progress-banner" role="status" aria-live="polite">
          Running OR-Tools CP-SAT optimizer… You can continue inspecting the venue while the solver
          computes the arrangement.
        </div>
      )}

      {/* Architectural Venue Blueprint */}
      <div className="blueprint-hall">
        <div className="mandap-pavilion" role="img" aria-label="Mandap and Ceremonial Stage">
          <span className="mandap-title">Mandap &amp; Ceremonial Stage</span>
          <span className="mandap-sub">
            Occupancy pips show filled vs. available seats · Click any table to inspect
          </span>
        </div>

        {byZone.stage_front.length > 0 && (
          <div className="blueprint-zone zone-stage-front">
            <div className="bz-header">
              <h3>Stage Front</h3>
              <span>VIP &amp; Close Family</span>
            </div>
            <div className="bz-tables center-arc">{byZone.stage_front.map(renderPod)}</div>
          </div>
        )}

        {byZone.main_hall.length > 0 && (
          <div className="blueprint-zone zone-main-hall">
            <div className="bz-header">
              <h3>Main Reception Hall</h3>
              <span>Symmetrical Dining Wings</span>
            </div>
            <div className="main-hall-wings">
              <div className="hall-wing">{mainLeft.map(renderPod)}</div>
              <div className="processional-aisle" aria-hidden="true">
                <span>Processional Aisle</span>
              </div>
              <div className="hall-wing">{mainRight.map(renderPod)}</div>
            </div>
          </div>
        )}

        {(byZone.quiet_corner.length > 0 || byZone.exit_near.length > 0) && (
          <div className="lower-alcoves">
            {byZone.quiet_corner.length > 0 && (
              <div className="blueprint-zone zone-alcove">
                <div className="bz-header">
                  <h3>Quiet Corner</h3>
                  <span>Calm Elder Seating</span>
                </div>
                <div className="bz-tables">{byZone.quiet_corner.map(renderPod)}</div>
              </div>
            )}
            {byZone.exit_near.length > 0 && (
              <div className="blueprint-zone zone-alcove">
                <div className="bz-header">
                  <h3>Exit Near</h3>
                  <span>Foyer &amp; Entryway</span>
                </div>
                <div className="bz-tables">{byZone.exit_near.map(renderPod)}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
