import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * The edge between two parts of the window, which the person drags, or moves with the arrow keys once it has the focus.
 * A double-click or Enter puts it back where it was at first. While it is dragged the new size is only shown (`show`,
 * at most once a frame, without drawing anything again in React); it is kept (`keep`) when it is let go.
 */
interface SplitterProps {
  /** What the size belongs to, for a screen reader: "Width of the file panel". */
  label: string;
  /** Which way it moves: 'x' between parts side by side, 'y' between parts above each other. */
  axis: 'x' | 'y';
  /** 1 when moving it right or down makes the part larger, -1 when that makes it smaller. */
  grows: 1 | -1;
  /** The part's size on screen now, and how small and large it may get, in pixels. */
  measure: () => { size: number; min: number; max: number };
  show: (size: number) => void;
  keep: (size: number) => void;
  reset: () => void;
}

const STEP = 24;
const BIG_STEP = 96;

/** The size after moving `by` pixels, within the limits. Exported for tests. */
export const sizeAfter = ({ size, min, max }: { size: number; min: number; max: number }, by: number, grows: 1 | -1): number => Math.round(Math.max(min, Math.min(Math.max(min, max), size + by * grows)));

export function Splitter({ label, axis, grows, measure, show, keep, reset }: SplitterProps) {
  const [moving, setMoving] = useState(false);
  const drag = useRef<{ from: number; start: ReturnType<typeof measure>; size: number; frame: number } | null>(null);
  const place = (event: PointerEvent) => (axis === 'x' ? event.clientX : event.clientY);
  useEffect(() => () => cancelAnimationFrame(drag.current?.frame ?? 0), []);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); // no text is selected on the way
    // Every move comes here until it is let go, also over the chat and over a diagram's frame.
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    const now = measure();
    drag.current = { from: place(event), start: now, size: now.size, frame: 0 };
    setMoving(true);
  };
  const move = (event: PointerEvent) => {
    const at = drag.current;
    if (!at) return;
    at.size = sizeAfter(at.start, place(event) - at.from, grows);
    at.frame ||= requestAnimationFrame(() => {
      at.frame = 0;
      show(at.size);
    });
  };
  const end = () => {
    const at = drag.current;
    if (!at) return;
    drag.current = null;
    cancelAnimationFrame(at.frame);
    setMoving(false);
    if (at.size !== at.start.size) keep(at.size);
  };
  const press = (event: KeyboardEvent) => {
    const [less, more] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const now = measure();
    const step = event.shiftKey ? BIG_STEP : STEP;
    if (event.key === less) keep(sizeAfter(now, -step, grows));
    else if (event.key === more) keep(sizeAfter(now, step, grows));
    else if (event.key === 'Home') keep(now.min);
    else if (event.key === 'End') keep(sizeAfter(now, Infinity, 1));
    else if (event.key === 'Enter') reset();
    else return;
    event.preventDefault();
  };

  return (
    <div
      className={`splitter ${axis}${moving ? ' moving' : ''}`}
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      tabIndex={0}
      title="Drag to resize. Double-click for the first size."
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={reset}
      onKeyDown={press}
    />
  );
}
