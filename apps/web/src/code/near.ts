import { useEffect, useState, type RefObject } from 'react';

/**
 * Whether an element has come near the screen: within NEAR_PX of what its scrolling area shows. Code is coloured only
 * once it has (CodeBlock in ui/Markdown.tsx), and stays coloured: opening a long chat used to colour every code block in
 * it at once (measured: a fifth of the time to open an 11 MB chat, for blocks far off screen). Where the browser can't
 * tell (no IntersectionObserver), everything counts as near.
 */
const NEAR_PX = 1200;

const observers = new WeakMap<Element, IntersectionObserver>();
let viewport: IntersectionObserver | null = null;
const waiting = new WeakMap<Element, () => void>();

function observerFor(root: Element | null): IntersectionObserver {
  const existing = root ? observers.get(root) : viewport;
  if (existing) return existing;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      waiting.get(entry.target)?.();
      waiting.delete(entry.target);
      observer.unobserve(entry.target);
    }
  }, { root, rootMargin: `${NEAR_PX}px 0px` });
  if (root) observers.set(root, observer);
  else viewport = observer;
  return observer;
}

export function useNear(ref: RefObject<HTMLElement | null>, scroller = '.messages'): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const observer = observerFor(element.closest(scroller));
    waiting.set(element, () => setNear(true));
    observer.observe(element);
    return () => {
      waiting.delete(element);
      observer.unobserve(element);
    };
  }, [near, ref, scroller]);
  return near;
}
