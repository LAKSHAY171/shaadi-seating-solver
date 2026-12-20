export type PackageId = 'PACKAGE_A' | 'PACKAGE_B' | 'PACKAGE_C';

export interface PackageOption {
  package_id: PackageId;
  package_name: string;
  package_capacity: 100 | 200 | 400;
  min_guests: number;
  max_guests: number;
}

export const COMMERCIAL_PACKAGES: readonly PackageOption[] = [
  {
    package_id: 'PACKAGE_A',
    package_name: 'Package A (100 Seats)',
    package_capacity: 100,
    min_guests: 1,
    max_guests: 100,
  },
  {
    package_id: 'PACKAGE_B',
    package_name: 'Package B (200 Seats)',
    package_capacity: 200,
    min_guests: 101,
    max_guests: 200,
  },
  {
    package_id: 'PACKAGE_C',
    package_name: 'Package C (400 Seats)',
    package_capacity: 400,
    min_guests: 201,
    max_guests: 400,
  },
];

export interface PackageSelection {
  supported: true;
  package_id: PackageId;
  package_name: string;
  actual_guest_count: number;
  package_capacity: 100 | 200 | 400;
  unused_package_capacity: number;
  message: string;
}

export interface UnsupportedPackageResult {
  supported: false;
  actual_guest_count: number;
  max_supported_guests: 400;
  message: string;
}

export type PackageRecommendation = PackageSelection | UnsupportedPackageResult;

/**
 * Select the smallest fixed commercial package (100 / 200 / 400) for actual_guest_count.
 * Never fabricates guests to fill unused package capacity.
 */
export function recommendPackage(actualGuestCount: number): PackageRecommendation {
  if (!Number.isInteger(actualGuestCount) || actualGuestCount < 1) {
    return {
      supported: false,
      actual_guest_count: actualGuestCount,
      max_supported_guests: 400,
      message: 'Actual guest count must be a whole number of at least 1.',
    };
  }
  if (actualGuestCount > 400) {
    return {
      supported: false,
      actual_guest_count: actualGuestCount,
      max_supported_guests: 400,
      message:
        `Events with ${actualGuestCount} guests exceed our maximum fixed offering of 400 seats (Package C). ` +
        'We cannot accommodate events above 400 guests.',
    };
  }

  const pkg = COMMERCIAL_PACKAGES.find(
    (p) => actualGuestCount >= p.min_guests && actualGuestCount <= p.max_guests,
  )!;

  return {
    supported: true,
    package_id: pkg.package_id,
    package_name: pkg.package_name,
    actual_guest_count: actualGuestCount,
    package_capacity: pkg.package_capacity,
    unused_package_capacity: pkg.package_capacity - actualGuestCount,
    message:
      `${pkg.package_name} selected for ${actualGuestCount} actual guests ` +
      `(fixed capacity: ${pkg.package_capacity} seats; solver will process only the ${actualGuestCount} real guests).`,
  };
}

export const PACKAGE_STORAGE_KEY = 'shaadi_seating_package_v1';

function getBrowserStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function savePackageSelection(
  pkg: PackageSelection | null,
  storage?: Storage,
): boolean {
  const target = getBrowserStorage(storage);
  if (!target) return false;
  try {
    if (pkg === null) {
      target.removeItem(PACKAGE_STORAGE_KEY);
    } else {
      target.setItem(PACKAGE_STORAGE_KEY, JSON.stringify({ version: 1, packageSelection: pkg }));
    }
    return true;
  } catch {
    return false;
  }
}

export function loadPackageSelection(storage?: Storage): PackageSelection | null {
  const target = getBrowserStorage(storage);
  if (!target) return null;
  try {
    const raw = target.getItem(PACKAGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
    const pkg = parsed.packageSelection as Record<string, unknown> | undefined;
    if (!pkg || typeof pkg !== 'object' || pkg.supported !== true) return null;

    const count = pkg.actual_guest_count;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 400) {
      return null;
    }
    const expected = recommendPackage(count);
    if (!expected.supported) return null;
    if (
      pkg.package_id !== expected.package_id ||
      pkg.package_capacity !== expected.package_capacity ||
      pkg.unused_package_capacity !== expected.unused_package_capacity
    ) {
      return null;
    }
    return expected;
  } catch {
    return null;
  }
}
