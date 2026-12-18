import type { ShaadiSeatingInput } from '../types/seating';

export type TableMutationResult =
  | { ok: true; nextInput: ShaadiSeatingInput }
  | { ok: false; error: string };

/** Remove a table while blocking last-table deletion and clearing pins to that table. */
export function removeTableFromInput(
  input: ShaadiSeatingInput,
  tableId: string,
): TableMutationResult {
  if (input.tables.length <= 1) {
    return { ok: false, error: 'Cannot delete the last remaining table.' };
  }
  const exists = input.tables.some((t) => t.table_id === tableId);
  if (!exists) {
    return { ok: false, error: `Table '${tableId}' not found.` };
  }
  return {
    ok: true,
    nextInput: {
      ...input,
      tables: input.tables.filter((t) => t.table_id !== tableId),
      guests: input.guests.map((g) =>
        g.pinned_table_id === tableId ? { ...g, pinned_table_id: null } : g,
      ),
    },
  };
}
