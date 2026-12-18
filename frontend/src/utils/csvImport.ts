import type { AgeGroup, Dietary, GuestConfig, Side } from '../types/seating';

const VALID_SIDES: Set<Side> = new Set(['bride', 'groom', 'mutual']);
const VALID_AGES: Set<AgeGroup> = new Set(['child', 'adult', 'elder']);
const VALID_DIETS: Set<Dietary> = new Set(['veg', 'jain', 'non_veg', 'vegan']);

export interface CsvParseResult {
  guests: GuestConfig[];
  errors: string[];
}

export const SAMPLE_GUEST_CSV = `guest_id,name,family_group,side,age_group,vip,wheelchair_required,seats_required,dietary,party_id,pinned_table_id
G1,Dadaji Sharma,Sharma,bride,elder,true,true,1,veg,P_SHARMA,
G2,Dadi Sharma,Sharma,bride,elder,true,false,1,veg,P_SHARMA,
G3,Rohan Sharma,Sharma,bride,adult,false,false,1,veg,P_SHARMA,
G4,Meera Kapoor,Kapoor,groom,adult,false,false,1,jain,,
G5,Vikram Kapoor,Kapoor,groom,adult,false,false,1,non_veg,,`;

function parseBool(raw: string | undefined): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

export function parseGuestsCsv(csvText: string): CsvParseResult {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return { guests: [], errors: ['CSV must include a header row and at least one guest row.'] };
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const required = ['guest_id', 'name', 'family_group', 'side'];
  const missing = required.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    return { guests: [], errors: [`Missing required CSV columns: ${missing.join(', ')}`] };
  }

  const guests: GuestConfig[] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });

    const gid = row.guest_id;
    const name = row.name;
    const family = row.family_group;
    const sideRaw = (row.side || 'mutual').toLowerCase() as Side;

    if (!gid || !name || !family) {
      errors.push(`Row ${i + 1}: guest_id, name, and family_group are required.`);
      continue;
    }
    if (!VALID_SIDES.has(sideRaw)) {
      errors.push(`Row ${i + 1}: invalid side '${row.side}' (expected bride, groom, or mutual).`);
      continue;
    }

    const ageRaw = (row.age_group || 'adult').toLowerCase() as AgeGroup;
    const dietRaw = (row.dietary || 'veg').toLowerCase() as Dietary;
    const seatsNum = Number.parseInt(row.seats_required || '1', 10);

    guests.push({
      guest_id: gid,
      name,
      family_group: family,
      side: sideRaw,
      age_group: VALID_AGES.has(ageRaw) ? ageRaw : 'adult',
      vip: parseBool(row.vip),
      wheelchair_required: parseBool(row.wheelchair_required),
      seats_required: Number.isFinite(seatsNum) && seatsNum >= 1 && seatsNum <= 4 ? seatsNum : 1,
      dietary: VALID_DIETS.has(dietRaw) ? dietRaw : 'veg',
      party_id: row.party_id ? row.party_id : null,
      pinned_table_id: row.pinned_table_id ? row.pinned_table_id : null,
    });
  }

  return { guests, errors };
}
