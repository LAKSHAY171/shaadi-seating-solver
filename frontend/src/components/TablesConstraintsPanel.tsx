import { useState } from 'react';
import type {
  GuestConfig,
  ShaadiSeatingInput,
  SoftWeights,
  TableConfig,
  Zone,
} from '../types/seating';

interface TablesConstraintsPanelProps {
  tables: TableConfig[];
  guests: GuestConfig[];
  constraints: ShaadiSeatingInput['constraints'];
  onAddTable: (table: TableConfig) => void;
  onRemoveTable: (tableId: string) => void;
  onToggleTableAccessible: (tableId: string) => void;
  onAddPairConstraint: (
    type: 'must_together' | 'must_separate' | 'keep_together' | 'avoid_together',
    guestA: string,
    guestB: string,
    weight?: number,
  ) => void;
  onRemovePairConstraint: (
    type: 'must_together' | 'must_separate' | 'keep_together' | 'avoid_together',
    constraintId: string,
  ) => void;
  onAddZoneConstraint: (
    kind: 'hard_zone_preferences' | 'soft_zone_preferences',
    guestId: string,
    zones: Zone[],
    relaxable: boolean,
  ) => void;
  onRemoveZoneConstraint: (
    kind: 'hard_zone_preferences' | 'soft_zone_preferences',
    constraintId: string,
  ) => void;
  onUpdateWeights: (patch: Partial<SoftWeights>) => void;
}

const ALL_ZONES: { value: Zone; label: string }[] = [
  { value: 'stage_front', label: 'Stage Front' },
  { value: 'main_hall', label: 'Main Hall' },
  { value: 'quiet_corner', label: 'Quiet Corner' },
  { value: 'exit_near', label: 'Exit Near' },
];

export function TablesConstraintsPanel({
  tables,
  guests,
  constraints,
  onAddTable,
  onRemoveTable,
  onToggleTableAccessible,
  onAddPairConstraint,
  onRemovePairConstraint,
  onAddZoneConstraint,
  onRemoveZoneConstraint,
  onUpdateWeights,
}: TablesConstraintsPanelProps) {
  const [tableId, setTableId] = useState('');
  const [tableName, setTableName] = useState('');
  const [capacity, setCapacity] = useState(8);
  const [zone, setZone] = useState<Zone>('main_hall');
  const [accessible, setAccessible] = useState(false);

  const [pairType, setPairType] = useState<
    'must_together' | 'must_separate' | 'keep_together' | 'avoid_together'
  >('must_separate');
  const [guestA, setGuestA] = useState(guests[0]?.guest_id ?? '');
  const [guestB, setGuestB] = useState(guests[1]?.guest_id ?? '');
  const [pairError, setPairError] = useState<string | null>(null);

  const [zoneKind, setZoneKind] = useState<'hard_zone_preferences' | 'soft_zone_preferences'>(
    'hard_zone_preferences',
  );
  const [zoneGuest, setZoneGuest] = useState(guests[0]?.guest_id ?? '');
  const [prefZone, setPrefZone] = useState<Zone>('stage_front');
  const [relaxable, setRelaxable] = useState(true);

  const handleAddTable = (e: React.FormEvent) => {
    e.preventDefault();
    const tid = tableId.trim() || `T${tables.length + 1}`;
    if (tables.some((t) => t.table_id === tid)) return;
    onAddTable({
      table_id: tid,
      name: tableName.trim() || `Table ${tables.length + 1}`,
      capacity,
      zone,
      wheelchair_accessible: accessible,
    });
    setTableId('');
    setTableName('');
  };

  const handleAddPair = (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestA || !guestB) {
      setPairError('Select two guests first.');
      return;
    }
    if (guestA === guestB) {
      setPairError('Self-pairs are invalid; select two different guests.');
      return;
    }
    setPairError(null);
    onAddPairConstraint(pairType, guestA, guestB);
  };

  const handleAddZone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!zoneGuest) return;
    onAddZoneConstraint(zoneKind, zoneGuest, [prefZone], relaxable);
  };

  const totalCap = tables.reduce((s, t) => s + t.capacity, 0);
  const accCap = tables.filter((t) => t.wheelchair_accessible).reduce((s, t) => s + t.capacity, 0);

  return (
    <div className="panel-grid">
      <section className="card">
        <div className="card-header">
          <h2>Tables ({tables.length})</h2>
          <span className="muted-meta">
            Total Cap: {totalCap} · Step-Free Cap: {accCap}
          </span>
        </div>

        <form onSubmit={handleAddTable} className="stack-form">
          <div className="form-row-3">
            <div className="field">
              <label htmlFor="t-id">Table ID</label>
              <input
                id="t-id"
                type="text"
                placeholder={`Auto (T${tables.length + 1})`}
                value={tableId}
                onChange={(e) => setTableId(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="t-name">Table Name</label>
              <input
                id="t-name"
                type="text"
                placeholder="e.g. Stage VIP 1"
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="t-cap">Capacity</label>
              <input
                id="t-cap"
                type="number"
                min={1}
                max={24}
                value={capacity}
                onChange={(e) => setCapacity(Math.min(24, Math.max(1, Number(e.target.value) || 8)))}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="t-zone">Hall Zone</label>
              <select id="t-zone" value={zone} onChange={(e) => setZone(e.target.value as Zone)}>
                {ALL_ZONES.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-checkbox align-end">
              <input
                id="t-acc"
                type="checkbox"
                checked={accessible}
                onChange={(e) => setAccessible(e.target.checked)}
              />
              <label htmlFor="t-acc">Step-Free / Wheelchair Accessible</label>
            </div>
          </div>

          <button type="submit" className="btn-primary">
            Add Table
          </button>
        </form>

        <div tabIndex={0} role="region" aria-label="Configured tables" className="table-wrapper compact-table">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Zone</th>
                <th>Cap</th>
                <th>Step-Free</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {tables.map((t) => (
                <tr key={t.table_id}>
                  <td>
                    <code>{t.table_id}</code>
                  </td>
                  <th>{t.name}</th>
                  <td>{t.zone}</td>
                  <td>{t.capacity}</td>
                  <td>
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => onToggleTableAccessible(t.table_id)}
                    >
                      {t.wheelchair_accessible ? 'Yes' : 'No'}
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-link-danger"
                      disabled={tables.length <= 1}
                      title={tables.length <= 1 ? 'Cannot delete the last remaining table' : undefined}
                      onClick={() => onRemoveTable(t.table_id)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2>Seating Constraints & Weights</h2>
        </div>

        <form onSubmit={handleAddPair} className="stack-form">
          <h3>Pairwise Constraint</h3>
          <div className="form-row-3">
            <div className="field">
              <label htmlFor="c-type">Type</label>
              <select
                id="c-type"
                value={pairType}
                onChange={(e) =>
                  setPairType(
                    e.target.value as 'must_together' | 'must_separate' | 'keep_together' | 'avoid_together',
                  )
                }
              >
                <option value="must_together">Must Together (Hard)</option>
                <option value="must_separate">Must Separate (Hard)</option>
                <option value="keep_together">Keep Together (Soft)</option>
                <option value="avoid_together">Avoid Together (Soft)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="c-ga">Guest A</label>
              <select id="c-ga" value={guestA} onChange={(e) => setGuestA(e.target.value)}>
                {guests.map((g) => (
                  <option key={g.guest_id} value={g.guest_id}>
                    {g.guest_id} — {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="c-gb">Guest B</label>
              <select id="c-gb" value={guestB} onChange={(e) => setGuestB(e.target.value)}>
                {guests.map((g) => (
                  <option key={g.guest_id} value={g.guest_id}>
                    {g.guest_id} — {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {pairError && (
            <p className="error-text" role="alert">
              {pairError}
            </p>
          )}
          <button type="submit" className="btn-secondary">
            Add Pair Constraint
          </button>
        </form>

        <form onSubmit={handleAddZone} className="stack-form divider-top">
          <h3>Zone Preference</h3>
          <div className="form-row-3">
            <div className="field">
              <label htmlFor="z-kind">Hardness</label>
              <select
                id="z-kind"
                value={zoneKind}
                onChange={(e) =>
                  setZoneKind(e.target.value as 'hard_zone_preferences' | 'soft_zone_preferences')
                }
              >
                <option value="hard_zone_preferences">Hard Zone</option>
                <option value="soft_zone_preferences">Soft Zone</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="z-guest">Guest</label>
              <select id="z-guest" value={zoneGuest} onChange={(e) => setZoneGuest(e.target.value)}>
                {guests.map((g) => (
                  <option key={g.guest_id} value={g.guest_id}>
                    {g.guest_id} — {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="z-zone">Preferred Zone</label>
              <select id="z-zone" value={prefZone} onChange={(e) => setPrefZone(e.target.value as Zone)}>
                {ALL_ZONES.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {zoneKind === 'hard_zone_preferences' && (
            <div className="field-checkbox">
              <input
                id="z-relaxable"
                type="checkbox"
                checked={relaxable}
                onChange={(e) => setRelaxable(e.target.checked)}
              />
              <label htmlFor="z-relaxable">Relaxable if strict solve is infeasible</label>
            </div>
          )}
          <button type="submit" className="btn-secondary">
            Add Zone Preference
          </button>
        </form>

        <div className="constraints-list divider-top">
          <h3>Active Constraints</h3>
          <ul className="chip-list">
            {constraints.must_together.map((c) => (
              <li key={c.constraint_id} className="constraint-chip hard">
                <span>
                  <strong>must_together</strong>: {c.guest_a} + {c.guest_b}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.constraint_id}`}
                  onClick={() => onRemovePairConstraint('must_together', c.constraint_id)}
                >
                  ×
                </button>
              </li>
            ))}
            {constraints.must_separate.map((c) => (
              <li key={c.constraint_id} className="constraint-chip hard">
                <span>
                  <strong>must_separate</strong>: {c.guest_a} ≠ {c.guest_b}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.constraint_id}`}
                  onClick={() => onRemovePairConstraint('must_separate', c.constraint_id)}
                >
                  ×
                </button>
              </li>
            ))}
            {constraints.keep_together.map((c) => (
              <li key={c.constraint_id} className="constraint-chip soft">
                <span>
                  <strong>keep_together</strong>: {c.guest_a} & {c.guest_b}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.constraint_id}`}
                  onClick={() => onRemovePairConstraint('keep_together', c.constraint_id)}
                >
                  ×
                </button>
              </li>
            ))}
            {constraints.avoid_together.map((c) => (
              <li key={c.constraint_id} className="constraint-chip soft">
                <span>
                  <strong>avoid_together</strong>: {c.guest_a} / {c.guest_b}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.constraint_id}`}
                  onClick={() => onRemovePairConstraint('avoid_together', c.constraint_id)}
                >
                  ×
                </button>
              </li>
            ))}
            {constraints.hard_zone_preferences.map((c) => (
              <li key={c.constraint_id} className="constraint-chip hard">
                <span>
                  <strong>hard_zone</strong>: {c.guest_id} → {c.preferred_zones.join(', ')}{' '}
                  {c.relaxable === false ? '(locked)' : ''}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.constraint_id}`}
                  onClick={() => onRemoveZoneConstraint('hard_zone_preferences', c.constraint_id)}
                >
                  ×
                </button>
              </li>
            ))}
            {constraints.soft_zone_preferences.map((c) => (
              <li key={c.constraint_id} className="constraint-chip soft">
                <span>
                  <strong>soft_zone</strong>: {c.guest_id} → {c.preferred_zones.join(', ')}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.constraint_id}`}
                  onClick={() => onRemoveZoneConstraint('soft_zone_preferences', c.constraint_id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="weights-grid divider-top">
          <h3>Soft Objective Weights</h3>
          <div className="form-row-3">
            {(
              [
                ['family_cohesion', 'Family'],
                ['vip_stage_proximity', 'VIP Stage'],
                ['elder_preference', 'Elder'],
                ['dietary_grouping', 'Dietary'],
                ['keep_together_default', 'Keep Default'],
                ['avoid_together_default', 'Avoid Default'],
              ] as [keyof SoftWeights, string][]
            ).map(([k, label]) => (
              <div key={k} className="field">
                <label htmlFor={`w-${k}`}>{label}</label>
                <input
                  id={`w-${k}`}
                  type="number"
                  min={0}
                  max={1000}
                  value={constraints.soft_weights[k]}
                  onChange={(e) =>
                    onUpdateWeights({
                      [k]: Math.min(1000, Math.max(0, Number(e.target.value) || 0)),
                    })
                  }
                />
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
