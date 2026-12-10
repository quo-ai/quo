import { useState } from 'react';
import { Brain } from 'lucide-react';
import { formatElapsed, useElapsed } from '../elapsed';
import { Markdown } from '../Markdown';

/**
 * The model's thinking, above its answer. While it thinks it is one line: what it is thinking about now (the newest line
 * of what the provider sends) and for how long. A click opens the whole of it, and it stays open until closed. Once the
 * answer starts it is "Thought process", folded as before. A long think used to fill the chat with a wall of text;
 * OpenCode folds thinking the same way.
 */

const NOW_CHARS = 160;

/** The newest line of the thinking, as plain words: its last paragraph, without the marks Markdown is written with. */
export function newestLine(text: string): string {
  const paragraphs = text.trim().split(/\n\s*\n/).map(part => part.trim()).filter(Boolean);
  const last = (paragraphs.at(-1) ?? '').replace(/```[\s\S]*$/, '').replace(/[*_`#>]+/g, '').replace(/^\s*[-•]\s+/, '').replace(/\s+/g, ' ').trim();
  return last.length > NOW_CHARS ? `${last.slice(0, NOW_CHARS).trimEnd()}…` : last;
}

export function Thinking({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  const elapsed = useElapsed(live);
  const now = live && !open ? newestLine(text) : '';
  return (
    <details className={`reasoning${live ? ' thinking' : ''}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary title={open ? undefined : 'Show the thinking'}>
        <Brain size={14} />
        <span className="reasoning-label">{live ? 'Thinking' : 'Thought process'}</span>
        {elapsed !== null && <span className="reasoning-time">{formatElapsed(elapsed)}</span>}
        {now && <span className="reasoning-now">{now}</span>}
      </summary>
      {/* Only drawn when open: a long think isn't laid out again with every word that arrives. */}
      {open && <Markdown text={text} muted live={live} />}
    </details>
  );
}
