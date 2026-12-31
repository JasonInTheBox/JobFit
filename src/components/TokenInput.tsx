import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { XIcon } from './Icons';

interface TokenInputProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  values: readonly string[];
  suggestions?: readonly string[];
  onChange: (nextValues: string[]) => void;
}

/**
 * Auto-growing Capsule / Token Input with floating typeahead suggestions (Q3).
 *
 * - Displays selected items as removable capsules (`Label ×`) inside a wrapping
 *   container that grows vertically as items are added (zero overflow/clipping).
 * - Suggestions only appear in a floating dropdown when the user focuses/types.
 * - Supports `Enter` or `,` to commit custom text, `ArrowUp`/`ArrowDown` for
 *   dropdown navigation, `Escape` to close, and `Backspace` on an empty input
 *   to delete the last capsule.
 */
export function TokenInput({
  id,
  ariaLabel,
  placeholder = 'Type to add...',
  values,
  suggestions = [],
  onChange,
}: TokenInputProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const existingLower = useMemo(() => new Set(values.map((v) => v.trim().toLowerCase())), [values]);

  const filteredSuggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suggestions
      .filter((s) => !existingLower.has(s.toLowerCase()))
      .filter((s) => (q.length === 0 ? true : s.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [suggestions, existingLower, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, filteredSuggestions.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const commitValue = (raw: string) => {
    const trimmed = raw.trim().replace(/,+$/, '').trim();
    if (!trimmed) return;
    if (existingLower.has(trimmed.toLowerCase())) {
      setQuery('');
      return;
    }
    onChange([...values, trimmed]);
    setQuery('');
  };

  const removeValue = (target: string) => {
    onChange(values.filter((v) => v !== target));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && filteredSuggestions.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActiveIndex((prev) => (prev + 1) % filteredSuggestions.length);
      return;
    }
    if (e.key === 'ArrowUp' && filteredSuggestions.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActiveIndex(
        (prev) => (prev - 1 + filteredSuggestions.length) % filteredSuggestions.length,
      );
      return;
    }
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const trimmed = query.trim();
      if (open && trimmed.length > 0 && filteredSuggestions[activeIndex]) {
        const picked = filteredSuggestions[activeIndex]!;
        // If user typed something that matches a suggestion, prefer exact typed text if exact, else highlighted suggestion.
        const exact = filteredSuggestions.find((s) => s.toLowerCase() === trimmed.toLowerCase());
        commitValue(exact ?? (trimmed.length >= 2 ? picked : trimmed));
      } else if (trimmed.length > 0) {
        commitValue(trimmed);
      }
      return;
    }
    if (e.key === 'Backspace' && query === '' && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  };

  const showDropdown = open && query.trim().length > 0 && filteredSuggestions.length > 0;

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="jf-token-box cursor-text" onClick={() => inputRef.current?.focus()}>
        {values.map((val) => (
          <span key={val} className="jf-capsule">
            <span className="break-words">{val}</span>
            <button
              type="button"
              aria-label={`Remove ${val}`}
              onClick={(e) => {
                e.stopPropagation();
                removeValue(val);
              }}
              className="jf-muted inline-flex h-4 w-4 items-center justify-center rounded-full transition-colors hover:bg-[var(--jf-surface-subtle)] hover:text-[var(--jf-fg)]"
            >
              <XIcon className="h-3 w-3" />
            </button>
          </span>
        ))}

        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={showDropdown}
          aria-controls={showDropdown ? listboxId : undefined}
          aria-autocomplete="list"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onBlur={() => {
            // Commit dangling typed text softly only if user didn't click a dropdown item
            setTimeout(() => {
              if (containerRef.current && !containerRef.current.contains(document.activeElement)) {
                setOpen(false);
              }
            }, 120);
          }}
          onKeyDown={handleKeyDown}
          placeholder={values.length === 0 ? placeholder : 'Add another...'}
          className="min-w-[120px] flex-1 bg-transparent py-0.5 text-sm text-[var(--jf-fg)] placeholder:text-[var(--jf-fg-muted)]/75 focus:outline-none"
        />
      </div>

      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          className="jf-group absolute left-0 right-0 top-full z-40 mt-1.5 max-h-52 overflow-y-auto py-1 shadow-lg"
        >
          {filteredSuggestions.map((item, idx) => {
            const highlighted = idx === activeIndex;
            return (
              <li key={item} role="option" aria-selected={highlighted}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitValue(item);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors ${
                    highlighted
                      ? 'bg-[var(--jf-accent-soft)] font-semibold text-[var(--jf-accent-text)]'
                      : 'text-[var(--jf-fg)] hover:bg-[var(--jf-surface-subtle)]'
                  }`}
                >
                  <span>{item}</span>
                  <span className="jf-muted text-xs">Add</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
