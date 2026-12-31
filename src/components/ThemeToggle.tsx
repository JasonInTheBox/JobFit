import type { ThemePreference } from '../application/settings-service';
import { MoonIcon, SunIcon } from './Icons';

interface ThemeToggleProps {
  theme: ThemePreference;
  onChange: (next: ThemePreference) => void;
}

const OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dim / Dark' },
];

/**
 * Full macOS-style 3-way segmented theme mode selector (used in Dashboard -> Appearance).
 */
export function ThemeToggle({ theme, onChange }: ThemeToggleProps) {
  return (
    <div role="group" aria-label="Theme preference" className="jf-segmented inline-flex text-xs">
      {OPTIONS.map((option) => {
        const active = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`jf-segmented-item px-2.5 py-1 ${active ? 'jf-segmented-item-active' : ''}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Smart Day / Dim 1-click toggle button for Popup & Side Panel headers (Q11=A).
 * Flips cleanly between the user's preferred daylight theme and their preferred
 * dim/dark theme in a single click.
 */
export function ThemeDayDimButton({
  effectiveMode,
  onToggle,
}: {
  effectiveMode: 'light' | 'dark';
  onToggle: () => void;
}) {
  const label =
    effectiveMode === 'dark'
      ? 'Switch to preferred daylight theme'
      : 'Switch to preferred dim / dark theme';

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onToggle}
      className="jf-icon-btn"
    >
      {effectiveMode === 'dark' ? (
        <SunIcon className="h-4 w-4" />
      ) : (
        <MoonIcon className="h-4 w-4" />
      )}
    </button>
  );
}
