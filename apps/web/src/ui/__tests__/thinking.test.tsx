import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Message } from '../../chat/types';
import { Thinking, newestLine } from '../chat/Thinking';
import { replyFacts } from '../chat/Where';

const LONG = Array.from({ length: 12 }, (_, i) => `I'm looking at part ${i + 1} of the code, where the path is checked before it is resolved.`).join('\n\n');

describe('the model’s thinking in the chat', () => {
  it('is one line while it thinks: the newest of its thinking, not the whole of it', () => {
    const html = renderToStaticMarkup(createElement(Thinking, { text: LONG, live: true }));
    expect(html).toContain('Thinking');
    expect(html).toContain('part 12 of the code');
    expect(html).not.toContain('part 3 of the code');
    expect(html).not.toMatch(/<details[^>]* open/);
  });

  it('is "Thought process", folded and with nothing of it showing, once the answer has started', () => {
    const html = renderToStaticMarkup(createElement(Thinking, { text: LONG, live: false }));
    expect(html).toContain('Thought process');
    expect(html).not.toContain('part 12');
  });

  it('shows the newest line as plain words, cut short', () => {
    expect(newestLine('**Checking the tests**\n\nFirst I read `loop.ts`.\n\n**Reading the config**')).toBe('Reading the config');
    expect(newestLine('One.\n\n- a list item with `code` and *stress*')).toBe('a list item with code and stress');
    const long = newestLine(`Start.\n\n${'word '.repeat(80)}`);
    expect(long).toMatch(/^word word .*word…$/);
    expect(long.length).toBeLessThanOrEqual(161);
    expect(newestLine('Before\n\n```ts\nconst unfinished =')).toBe('');
    expect(newestLine('')).toBe('');
  });
});

describe('a reply that stopped at the model’s output limit', () => {
  const reply = (patch: Partial<Message>): Message => ({ id: 'r', role: 'assistant', content: 'Half an ans', ...patch });

  it('says so first, beside the usual facts, and a reply the person stopped only says that', () => {
    expect(replyFacts(reply({ cut: true, own: 'Anthropic', usage: { input: 900, output: 100 } }))).toEqual(['Stopped at the model’s output limit', '1.0k tokens']);
    expect(replyFacts(reply({ cut: true, stopped: true }))).toEqual(['Stopped']);
    expect(replyFacts(reply({ cloud: true, charged: 2 }))).toEqual(['2 credits']);
  });
});
