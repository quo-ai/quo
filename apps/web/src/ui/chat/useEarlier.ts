import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Messages drawn when a chat opens, and how many more each time the person scrolls up to them. */
export const SHOW_FIRST = 40;
export const SHOW_MORE = 40;
const NEAR_TOP_PX = 800;

/** Where the drawn messages start: kept for the same chat (never past its newest SHOW_FIRST), else its newest SHOW_FIRST. */
export function shownFrom(shown: { id: string | undefined; from: number }, conversationId: string | undefined, count: number): number {
  const first = Math.max(0, count - SHOW_FIRST);
  return shown.id === conversationId ? Math.min(shown.from, first) : first;
}

/**
 * Where a chat's drawn messages start. A long chat opens with its newest SHOW_FIRST, and earlier ones are drawn when the
 * person scrolls near the top, without what is on screen moving. Drawing a whole long chat at once froze the page
 * (measured: 600 messages, one task of nearly two seconds, after closed steps and far code were already left undrawn).
 * Messages added while it is open (a reply) are always drawn.
 */
export function useEarlier(conversationId: string | undefined, count: number, scroller: RefObject<HTMLDivElement | null>) {
  const first = Math.max(0, count - SHOW_FIRST);
  const [shown, setShown] = useState({ id: conversationId, from: first });
  const same = shown.id === conversationId;
  const from = shownFrom(shown, conversationId, count);
  // Another chat: remember where it starts now, so a reply added to it doesn't move the start.
  useLayoutEffect(() => {
    if (!same) setShown({ id: conversationId, from: first });
  });

  const pending = useRef<{ height: number; top: number } | null>(null);
  const more = () => {
    const element = scroller.current;
    if (!element || from === 0 || pending.current) return;
    pending.current = { height: element.scrollHeight, top: element.scrollTop };
    setShown({ id: conversationId, from: Math.max(0, from - SHOW_MORE) });
  };
  // The earlier messages arrived above: keep what was on screen where it was (unless the browser already did).
  useLayoutEffect(() => {
    const element = scroller.current;
    const before = pending.current;
    if (!element || !before) return;
    pending.current = null;
    if (element.scrollTop === before.top) element.scrollTop = before.top + (element.scrollHeight - before.height);
  }, [from, scroller]);
  // A chat too short to scroll yet: the next earlier messages, until it can.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && from > 0 && !pending.current && element.scrollHeight <= element.clientHeight + NEAR_TOP_PX) more();
  });

  return { from, more, onScroll: (element: HTMLElement) => element.scrollTop < NEAR_TOP_PX && more() };
}
