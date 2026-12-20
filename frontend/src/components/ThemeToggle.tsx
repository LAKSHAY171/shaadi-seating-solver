import type { ThemeMode } from '../utils/theme';

interface ThemeToggleProps {
  theme: ThemeMode;
  onToggle: () => void;
}

export function ThemeToggle({ theme, onToggle }: ThemeToggleProps) {
  const isDark = theme === 'dark';
  const nextLabel = isDark ? 'Switch to Light mode' : 'Switch to Dark mode';

  return (
    <button
      type="button"
      className="theme-toggle-btn"
      aria-pressed={isDark}
      aria-label={nextLabel}
      title={nextLabel}
      onClick={onToggle}
    >
      {isDark ? (
        <svg className="theme-icon" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path
            fill="currentColor"
            d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z"
          />
        </svg>
      ) : (
        <svg className="theme-icon" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"
          />
        </svg>
      )}
      <span>{isDark ? 'Dark' : 'Light'}</span>
    </button>
  );
}
