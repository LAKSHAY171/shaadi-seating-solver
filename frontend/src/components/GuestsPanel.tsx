import { useEffect, useState } from 'react';
import type { AgeGroup, Dietary, GuestConfig, Side, TableConfig } from '../types/seating';
import { SAMPLE_GUEST_CSV, parseGuestsCsv } from '../utils/csvImport';

interface GuestsPanelProps {
  guests: GuestConfig[];
  tables: TableConfig[];
  initialCsvOpen?: boolean;
  onAddGuest: (guest: GuestConfig) => void;
  onRemoveGuest: (guestId: string) => void;
  onImportGuests: (guests: GuestConfig[], replace: boolean) => void;
}

export function GuestsPanel({
  guests,
  tables,
  initialCsvOpen = false,
  onAddGuest,
  onRemoveGuest,
  onImportGuests,
}: GuestsPanelProps) {
  const [search, setSearch] = useState('');
  const [guestId, setGuestId] = useState('');
  const [name, setName] = useState('');
  const [familyGroup, setFamilyGroup] = useState('');
  const [side, setSide] = useState<Side>('bride');
  const [ageGroup, setAgeGroup] = useState<AgeGroup>('adult');
  const [dietary, setDietary] = useState<Dietary>('veg');
  const [vip, setVip] = useState(false);
  const [wheelchair, setWheelchair] = useState(false);
  const [seatsRequired, setSeatsRequired] = useState(1);
  const [partyId, setPartyId] = useState('');
  const [pinnedTableId, setPinnedTableId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [csvOpen, setCsvOpen] = useState(initialCsvOpen);
  const [csvText, setCsvText] = useState(SAMPLE_GUEST_CSV);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);

  useEffect(() => {
    if (initialCsvOpen) {
      setCsvErrors([]);
      setCsvOpen(true);
    }
  }, [initialCsvOpen]);

  const filtered = guests.filter((g) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      g.guest_id.toLowerCase().includes(q) ||
      g.name.toLowerCase().includes(q) ||
      g.family_group.toLowerCase().includes(q) ||
      (g.party_id ?? '').toLowerCase().includes(q)
    );
  });

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedId = guestId.trim() || `G${guests.length + 1}`;
    if (guests.some((g) => g.guest_id === trimmedId)) {
      setFormError(`Guest ID '${trimmedId}' already exists.`);
      return;
    }
    if (!name.trim() || !familyGroup.trim()) {
      setFormError('Guest name and family group are required.');
      return;
    }
    setFormError(null);
    onAddGuest({
      guest_id: trimmedId,
      name: name.trim(),
      family_group: familyGroup.trim(),
      side,
      age_group: ageGroup,
      vip,
      wheelchair_required: wheelchair,
      seats_required: seatsRequired,
      dietary,
      party_id: partyId.trim() ? partyId.trim() : null,
      pinned_table_id: pinnedTableId || null,
    });
    setGuestId('');
    setName('');
    setPartyId('');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setCsvErrors([]);
      }
      inputEl.value = '';
    };
    reader.readAsText(file);
  };

  const handleImportConfirm = () => {
    const existingIds = replaceExisting ? undefined : new Set(guests.map((g) => g.guest_id));
    const result = parseGuestsCsv(csvText, existingIds);
    if (result.errors.length > 0) {
      setCsvErrors(result.errors);
      return;
    }
    setCsvErrors([]);
    onImportGuests(result.guests, replaceExisting);
    setCsvOpen(false);
  };

  return (
    <div className="panel-grid">
      {csvOpen && (
        <section className="card" aria-labelledby="csv-dialog-title">
          <div className="card-header">
            <h2 id="csv-dialog-title">Import Guests from CSV</h2>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setCsvOpen(false)}>
              Close Importer
            </button>
          </div>
          <p className="hint">
            Required columns: <code>guest_id, name, family_group, side</code>. Optional:{' '}
            <code>age_group, vip, wheelchair_required, seats_required, dietary, party_id, pinned_table_id</code>.
          </p>

          <div className="field">
            <label htmlFor="csv-file">Upload CSV File</label>
            <input id="csv-file" type="file" accept=".csv,text/csv" onChange={handleFileUpload} />
          </div>

          <div className="field">
            <label htmlFor="csv-paste">Or Paste CSV Content</label>
            <textarea
              id="csv-paste"
              rows={8}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
            />
          </div>

          <div className="field-checkbox">
            <input
              id="csv-replace"
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
            />
            <label htmlFor="csv-replace">Replace existing guest list (unchecked merges/appends new IDs)</label>
          </div>

          {csvErrors.length > 0 && (
            <div className="error-box" role="alert">
              {csvErrors.map((err, i) => (
                <p key={i}>{err}</p>
              ))}
            </div>
          )}

          <div className="dialog-actions">
            <button type="button" className="btn-secondary" onClick={() => setCsvOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={handleImportConfirm}>
              Import Guests
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-header">
          <h2>Add Guest</h2>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setCsvErrors([]);
              setCsvOpen((prev) => !prev);
            }}
          >
            {csvOpen ? 'Hide CSV Importer' : 'Import CSV'}
          </button>
        </div>

        <form onSubmit={handleAddSubmit} className="stack-form" aria-label="Add guest form">
          <div className="form-row-2">
            <div className="field">
              <label htmlFor="g-id">Guest ID</label>
              <input
                id="g-id"
                name="guest_id"
                type="text"
                placeholder={`Auto (G${guests.length + 1})`}
                value={guestId}
                onChange={(e) => setGuestId(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="g-name">Full Name *</label>
              <input
                id="g-name"
                name="name"
                type="text"
                required
                placeholder="e.g. Dadaji Sharma"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="g-family">Family Group *</label>
              <input
                id="g-family"
                name="family_group"
                type="text"
                required
                placeholder="e.g. Sharma"
                value={familyGroup}
                onChange={(e) => setFamilyGroup(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="g-party">Party ID (optional)</label>
              <input
                id="g-party"
                name="party_id"
                type="text"
                placeholder="e.g. P_SHARMA"
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
              />
            </div>
          </div>

          <div className="form-row-3">
            <div className="field">
              <label htmlFor="g-side">Side</label>
              <select id="g-side" value={side} onChange={(e) => setSide(e.target.value as Side)}>
                <option value="bride">Bride</option>
                <option value="groom">Groom</option>
                <option value="mutual">Mutual</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="g-age">Age Group</label>
              <select id="g-age" value={ageGroup} onChange={(e) => setAgeGroup(e.target.value as AgeGroup)}>
                <option value="adult">Adult</option>
                <option value="elder">Elder</option>
                <option value="child">Child</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="g-diet">Dietary</label>
              <select id="g-diet" value={dietary} onChange={(e) => setDietary(e.target.value as Dietary)}>
                <option value="veg">Veg</option>
                <option value="jain">Jain</option>
                <option value="non_veg">Non-Veg</option>
                <option value="vegan">Vegan</option>
              </select>
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="g-seats">Seats Required</label>
              <input
                id="g-seats"
                type="number"
                min={1}
                max={4}
                value={seatsRequired}
                onChange={(e) => setSeatsRequired(Math.min(4, Math.max(1, Number(e.target.value) || 1)))}
              />
            </div>
            <div className="field">
              <label htmlFor="g-pin">Pinned Table</label>
              <select id="g-pin" value={pinnedTableId} onChange={(e) => setPinnedTableId(e.target.value)}>
                <option value="">None</option>
                {tables.map((t) => (
                  <option key={t.table_id} value={t.table_id}>
                    {t.table_id} — {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="checkbox-row">
            <div className="field-checkbox">
              <input id="g-vip" type="checkbox" checked={vip} onChange={(e) => setVip(e.target.checked)} />
              <label htmlFor="g-vip">VIP Guest</label>
            </div>
            <div className="field-checkbox">
              <input
                id="g-wc"
                type="checkbox"
                checked={wheelchair}
                onChange={(e) => setWheelchair(e.target.checked)}
              />
              <label htmlFor="g-wc">Step-Free / Wheelchair</label>
            </div>
          </div>

          {formError && (
            <p className="error-text" role="alert">
              {formError}
            </p>
          )}

          <button type="submit" className="btn-primary">
            Add Guest to List
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 id="guest-list-heading">Guest List ({guests.length})</h2>
          <search>
            <label htmlFor="guest-search" className="visually-hidden">
              Search guests
            </label>
            <input
              id="guest-search"
              type="search"
              placeholder="Search name, family, party…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </search>
        </div>

        <div tabIndex={0} role="region" aria-labelledby="guest-list-heading" className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Family / Party</th>
                <th>Dietary</th>
                <th>Flags</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((g) => (
                <tr key={g.guest_id}>
                  <td>
                    <code>{g.guest_id}</code>
                  </td>
                  <th>{g.name}</th>
                  <td>
                    {g.family_group}
                    {g.party_id ? <span className="badge badge-neutral">{g.party_id}</span> : null}
                  </td>
                  <td>{g.dietary ?? 'veg'}</td>
                  <td>
                    {g.vip && <span className="badge badge-gold">VIP</span>}
                    {g.age_group === 'elder' && <span className="badge badge-neutral">Elder</span>}
                    {g.wheelchair_required && <span className="badge badge-accent">Step-Free</span>}
                    {g.pinned_table_id && <span className="badge badge-neutral">Pin: {g.pinned_table_id}</span>}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-link-danger"
                      onClick={() => onRemoveGuest(g.guest_id)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    No matching guests found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
