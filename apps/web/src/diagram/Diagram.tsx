import { useEffect, useId, useMemo, useRef, useState } from 'react';
import mermaidUrl from '@mermaid-js/tiny/dist/mermaid.tiny.js?url';
import { useAppearance } from '../theme';
import { MAX_DIAGRAM_HEIGHT, embeddable, frameDocument, type DiagramColours } from './frame';

/**
 * A Mermaid diagram from a reply, drawn in a frame of its own (frame.ts says why). The frame only tells the app how
 * tall the drawing is, or that it couldn't be drawn, and then `onFail` lets the reply show the code instead.
 */

const role = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim();

/** The appearance's colours for a diagram, as the page has them now. */
function coloursNow(): DiagramColours {
  const style = getComputedStyle(document.documentElement);
  return { ink: role(style, '--ink'), ink2: role(style, '--ink-2'), line: role(style, '--ink-3'), node: role(style, '--sheet'), nodeLine: role(style, '--rule-strong'), group: role(style, '--sheet-2'), accent: role(style, '--indigo') };
}

let library: Promise<string> | null = null;
/** Mermaid's file as text: the app's own copy, read once (the service worker keeps it for offline use after that). */
function loadLibrary(): Promise<string> {
  library ??= fetch(mermaidUrl)
    .then(response => (response.ok ? response.text() : Promise.reject(new Error('not found'))))
    .then(text => (embeddable(text) ? text : Promise.reject(new Error('not embeddable'))));
  library.catch(() => {
    library = null; // offline before it was ever cached: the next diagram tries again
  });
  return library;
}

export function Diagram({ code, onFail }: { code: string; onFail: () => void }) {
  const id = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [text, setText] = useState<string | null>(null);
  // Each frame holds its own copy of Mermaid, so only the diagrams on screen (or near it) have a frame: one scrolled
  // away keeps its place and is drawn again when it comes back.
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!holder.current || typeof IntersectionObserver === 'undefined') return setNear(true);
    const observer = new IntersectionObserver(entries => setNear(entries.some(entry => entry.isIntersecting)), { rootMargin: '600px 0px' });
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);
  // Drawn again when the appearance changes: the colours are fixed in the frame's document.
  const { look } = useAppearance();

  useEffect(() => {
    let current = true;
    loadLibrary().then(loaded => current && setText(loaded), () => current && onFail());
    return () => {
      current = false;
    };
  }, [onFail]);

  const page = useMemo(() => {
    if (!text) return null;
    const root = getComputedStyle(document.documentElement);
    return frameDocument({ id, code, library: text, colours: coloursNow(), textSize: parseFloat(root.fontSize) || 16, scheme: /dark/.test(root.colorScheme) ? 'dark' : 'light' });
  }, [id, code, text, look]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Only this diagram's own frame, and only the two things it may say.
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { quoDiagram?: unknown; ok?: unknown; height?: unknown } | null;
      if (!data || data.quoDiagram !== id) return;
      if (data.ok !== true) return onFail();
      if (typeof data.height === 'number' && Number.isFinite(data.height)) setHeight(Math.min(MAX_DIAGRAM_HEIGHT, Math.max(40, Math.ceil(data.height))));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [id, onFail]);

  return (
    <div ref={holder} className="diagram-holder" style={{ height: height || 120 }}>
      {page && near && <iframe ref={frame} className="diagram" title="Diagram" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={page} />}
    </div>
  );
}

export default Diagram;
