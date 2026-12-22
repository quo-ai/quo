import { useState, type ReactNode } from 'react';

/**
 * A step’s fold: what is inside is built only once it is opened. Closed steps used to build every line of their diffs and
 * outputs, so opening a long Code mode chat built hundreds of thousands of elements nobody looked at (measured: an
 * 11 MB chat, 347,000 elements and 7 seconds).
 */
export function Fold({ className, initiallyOpen = false, summary, children }: { className?: string; initiallyOpen?: boolean; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details className={className} open={initiallyOpen || undefined} onToggle={event => setOpen(event.currentTarget.open)}>
      {summary}
      {open && children}
    </details>
  );
}
