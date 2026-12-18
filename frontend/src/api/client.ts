import type {
  ManualValidationResult,
  ShaadiSeatingInput,
  ShaadiSeatingOutput,
  TableAssignment,
} from '../types/seating';

export async function fetchSampleEvent(guests = 10): Promise<ShaadiSeatingInput> {
  const res = await fetch(`/api/sample?guests=${guests}`);
  if (!res.ok) {
    throw new Error(`Failed to load sample (${res.status})`);
  }
  return res.json();
}

export async function solveSeating(payload: ShaadiSeatingInput): Promise<ShaadiSeatingOutput> {
  const res = await fetch('/api/solve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Solver API error (${res.status}): ${text}`);
  }
  return res.json();
}

export async function validateManualAssignment(
  input: ShaadiSeatingInput,
  assignments: TableAssignment[],
): Promise<ManualValidationResult> {
  const res = await fetch('/api/validate-assignment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, assignments }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Validation API error (${res.status}): ${text}`);
  }
  return res.json();
}
