export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'shaadi_seating_theme_v1';

function getStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadTheme(storage?: Storage): ThemeMode {
  const target = getStorage(storage);
  if (!target) return 'light';
  try {
    const raw = target.getItem(THEME_STORAGE_KEY);
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: ThemeMode, storage?: Storage): boolean {
  const target = getStorage(storage);
  if (!target) return false;
  try {
    target.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export function applyTheme(theme: ThemeMode, root?: HTMLElement): void {
  const target = root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!target) return;
  target.dataset.theme = theme;
  target.style.colorScheme = theme;
}
