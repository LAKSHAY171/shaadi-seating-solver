import type { AgeGroup, Dietary, GuestConfig, Side } from '../types/seating';

const VALID_SIDES: Set<string> = new Set(['bride', 'groom', 'mutual']);
const VALID_AGES: Set<string> = new Set(['child', 'adult', 'elder']);
const VALID_DIETS: Set<string> = new Set(['veg', 'jain', 'non_veg', 'vegan']);
const VALID_BOOLS: Set<string> = new Set(['true', 'false', '1', '0', 'yes', 'no', '']);

export interface CsvParseResult {
  guests: GuestConfig[];
  errors: string[];
}

export const SAMPLE_GUEST_CSV = `guest_id,name,family_group,side,age_group,vip,wheelchair_required,seats_required,dietary,party_id,pinned_table_id
G1,"Dadaji Sharma, Sr.",Sharma,bride,elder,true,true,1,veg,P_SHARMA,
G2,Dadi Sharma,Sharma,bride,elder,true,false,1,veg,P_SHARMA,
G3,Rohan Sharma,Sharma,bride,adult,false,false,1,veg,P_SHARMA,
G4,Meera Kapoor,Kapoor,groom,adult,false,false,1,jain,,
G5,Vikram Kapoor,Kapoor,groom,adult,false,false,1,non_veg,,`;

interface RawCsvResult {
  rows: string[][];
  errors: string[];
}

/** Strict RFC-4180 CSV parser rejecting unterminated quotes and malformed quote placement. */
function parseCsvRows(text: string): RawCsvResult {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let justClosedQuote = false;
  let rowNum = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        if (ch === '\n') rowNum++;
        field += ch;
      }
    } else if (justClosedQuote) {
      if (ch === ',') {
        row.push(field.trim());
        field = '';
        justClosedQuote = false;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field.trim());
        if (row.some((cell) => cell.length > 0)) rows.push(row);
        row = [];
        field = '';
        justClosedQuote = false;
        rowNum++;
      } else if (ch === ' ' || ch === '\t') {
        // Allow trailing whitespace after closing quote before delimiter
        continue;
      } else {
        return {
          rows: [],
          errors: [`Row ${rowNum}: unexpected character '${ch}' after closing quote.`],
        };
      }
    } else if (ch === '"') {
      if (field.trim().length > 0) {
        return {
          rows: [],
          errors: [`Row ${rowNum}: unexpected quote inside unquoted field.`],
        };
      }
      field = '';
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
      rowNum++;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    return {
      rows: [],
      errors: [`Row ${rowNum}: unterminated quoted field.`],
    };
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return { rows, errors: [] };
}

function parseBoolStrict(raw: string | undefined): boolean | null {
  const v = (raw ?? '').trim().toLowerCase();
  if (!VALID_BOOLS.has(v)) return null;
  return v === 'true' || v === '1' || v === 'yes';
}

export function parseGuestsCsv(
  csvText: string,
  existingGuestIds?: Set<string>,
): CsvParseResult {
  const { rows, errors: syntaxErrors } = parseCsvRows(csvText);
  if (syntaxErrors.length > 0) {
    return { guests: [], errors: syntaxErrors };
  }
  if (rows.length < 2) {
    return { guests: [], errors: ['CSV must include a header row and at least one guest row.'] };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const required = ['guest_id', 'name', 'family_group', 'side'];
  const missing = required.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    return { guests: [], errors: [`Missing required CSV columns: ${missing.join(', ')}`] };
  }

  const guests: GuestConfig[] = [];
  const errors: string[] = [];
  const seenIds = new Set<string>();

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const rowNum = i + 1;
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });

    const gid = row.guest_id;
    const name = row.name;
    const family = row.family_group;
    const sideRaw = row.side.toLowerCase();

    if (!gid || !name || !family) {
      errors.push(`Row ${rowNum}: guest_id, name, and family_group are required.`);
      continue;
    }
    if (seenIds.has(gid)) {
      errors.push(`Row ${rowNum}: duplicate guest_id '${gid}' in CSV.`);
      continue;
    }
    if (existingGuestIds && existingGuestIds.has(gid)) {
      errors.push(`Row ${rowNum}: guest_id '${gid}' already exists in the current guest list.`);
      continue;
    }
    seenIds.add(gid);

    if (!VALID_SIDES.has(sideRaw)) {
      errors.push(`Row ${rowNum}: invalid side '${row.side}' (expected bride, groom, or mutual).`);
      continue;
    }

    const ageRaw = (row.age_group || 'adult').toLowerCase();
    if (!VALID_AGES.has(ageRaw)) {
      errors.push(`Row ${rowNum}: invalid age_group '${row.age_group}' (expected child, adult, or elder).`);
      continue;
    }

    const dietRaw = (row.dietary || 'veg').toLowerCase();
    if (!VALID_DIETS.has(dietRaw)) {
      errors.push(`Row ${rowNum}: invalid dietary '${row.dietary}' (expected veg, jain, non_veg, or vegan).`);
      continue;
    }

    const vipVal = parseBoolStrict(row.vip);
    if (vipVal === null) {
      errors.push(`Row ${rowNum}: invalid vip boolean '${row.vip}'.`);
      continue;
    }

    const wcVal = parseBoolStrict(row.wheelchair_required);
    if (wcVal === null) {
      errors.push(`Row ${rowNum}: invalid wheelchair_required boolean '${row.wheelchair_required}'.`);
      continue;
    }

    const seatsRaw = row.seats_required || '1';
    const seatsNum = Number(seatsRaw);
    if (!Number.isInteger(seatsNum) || seatsNum < 1 || seatsNum > 4) {
      errors.push(`Row ${rowNum}: invalid seats_required '${seatsRaw}' (expected integer 1–4).`);
      continue;
    }

    guests.push({
      guest_id: gid,
      name,
      family_group: family,
      side: sideRaw as Side,
      age_group: ageRaw as AgeGroup,
      vip: vipVal,
      wheelchair_required: wcVal,
      seats_required: seatsNum,
      dietary: dietRaw as Dietary,
      party_id: row.party_id ? row.party_id : null,
      pinned_table_id: row.pinned_table_id ? row.pinned_table_id : null,
    });
  }

  if (errors.length > 0) {
    return { guests: [], errors };
  }
  return { guests, errors: [] };
}
