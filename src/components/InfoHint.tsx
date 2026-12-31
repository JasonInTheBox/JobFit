import { useEffect, useId, useRef, useState } from 'react';
import { HelpCircleIcon } from './Icons';

interface InfoHintProps {
  label: string;
  children: React.ReactNode;
  align?: 'left' | 'right';
}

/**
 * Subtle `?` icon button that reveals concise guidance in a floating popover
 * on click, keeping settings uncluttered while preserving full transparency.
 */
export function InfoHint({ label, children, align = 'left' }: InfoHintProps) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span ref={containerRef} className="relative inline-flex items-center align-middle">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="jf-muted inline-flex h-5 w-5 items-center justify-center rounded-full transition-colors hover:bg-[var(--jf-surface-subtle)] hover:text-[var(--jf-fg)]"
      >
        <HelpCircleIcon className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={label}
          className={`jf-group-padded absolute top-full z-40 mt-1.5 w-72 max-w-[85vw] text-xs font-normal leading-relaxed shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {children}
        </div>
      )}
    </span>
  );
}
