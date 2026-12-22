import { describe, expect, it } from 'vitest';
import { CONTEXT_CHARS, fitMessageCount, TRIM_RESULTS_STEP, trimToolOutput } from '../loop';
import type { AgentMessage } from '../types';
import { user } from './script';

// What of a long conversation is sent (agent/loop.ts).

describe('keeping a long session within bounds', () => {
  const tool = (id: string, size: number): AgentMessage => ({ role: 'tool', tool_call_id: id, content: 'x'.repeat(size) });
  const assistant = (id: string): AgentMessage => ({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: '{}' } }] });

  it('leaves a short conversation alone', () => {
    const messages: AgentMessage[] = [...user, assistant('a'), tool('a', 1000)];
    expect(trimToolOutput(messages)).toBe(messages);
  });

  it('drops the oldest tool output first, keeps the calls, and keeps the latest results', () => {
    const messages: AgentMessage[] = [...user];
    for (let i = 0; i < 12; i++) messages.push(assistant(`c${i}`), tool(`c${i}`, 60_000));
    const trimmed = trimToolOutput(messages, CONTEXT_CHARS);
    expect(trimmed).toHaveLength(messages.length);
    const results = trimmed.filter(m => m.role === 'tool');
    // Five must go to fit; a group of four is the step, so eight go and the newest four stay whole.
    expect(results.slice(0, 8).every(m => m.content.startsWith('[Earlier output left out'))).toBe(true);
    expect(results.slice(-4).every(m => m.content.length === 60_000)).toBe(true);
    expect(trimmed.filter(m => m.role === 'assistant')).toEqual(messages.filter(m => m.role === 'assistant'));
    const total = trimmed.reduce((sum, m) => sum + m.content.length, 0);
    expect(total).toBeLessThanOrEqual(CONTEXT_CHARS);
  });

  it('leaves out the same old results for several steps, so the start of the session stays cached', () => {
    const messages: AgentMessage[] = [...user];
    const firstChanged: number[] = [];
    let before: AgentMessage[] | null = null;
    for (let i = 0; i < 40; i++) {
      messages.push(assistant(`c${i}`), tool(`c${i}`, 20_000));
      const sent = trimToolOutput(messages, 300_000);
      if (before) firstChanged.push(before.findIndex((m, index) => m.content !== sent[index]?.content));
      before = sent;
    }
    // A step that changes nothing already sent leaves every earlier message as it was (-1).
    const rewrites = firstChanged.filter(index => index >= 0).length;
    expect(rewrites).toBeGreaterThan(0);
    expect(rewrites).toBeLessThanOrEqual(Math.ceil(firstChanged.length / TRIM_RESULTS_STEP) + 1);
  });

  it('does not touch what it was given', () => {
    const messages: AgentMessage[] = [...user];
    for (let i = 0; i < 12; i++) messages.push(assistant(`c${i}`), tool(`c${i}`, 60_000));
    const before = JSON.stringify(messages);
    trimToolOutput(messages);
    expect(JSON.stringify(messages)).toBe(before);
  });
});

describe('dropping old output', () => {
  it('says which call each dropped result belonged to, and keeps the newest in full', () => {
    const big = 'x'.repeat(2000);
    const messages: AgentMessage[] = [
      { role: 'user', content: 'Go' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/a.ts"}' } }] },
      { role: 'tool', tool_call_id: 'a', content: big },
      { role: 'assistant', content: '', tool_calls: [{ id: 'b', type: 'function', function: { name: 'search_text', arguments: '{"pattern":"needle"}' } }] },
      { role: 'tool', tool_call_id: 'b', content: big },
    ];
    const trimmed = trimToolOutput(messages, 2500);
    expect(trimmed[2].content).toMatch(/^\[Earlier output left out to save space \(read_file \{"path":"src\/a\.ts"\}\)\. Run it again/);
    expect(trimmed[4].content).toBe(big);
    expect(trimToolOutput(trimmed, 2500)[2].content).toBe(trimmed[2].content);
  });
});

describe('keeping a request under a message cap', () => {
  const chat = (n: number): AgentMessage[] => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }) as AgentMessage);

  it('leaves a conversation that fits as it is', () => {
    const messages = chat(10);
    expect(fitMessageCount(messages, 10)).toBe(messages);
  });

  it('drops the oldest messages in steps, starting on one of the person’s', () => {
    const messages = chat(31);
    const fitted = fitMessageCount(messages, 28);
    expect(fitted).toEqual(messages.slice(8));
    expect(fitted[0].role).toBe('user');
    expect(fitMessageCount(chat(30), 28)[0]).toEqual({ role: 'user', content: 'm8' });
  });

  it('never drops the person’s last message or the work after it', () => {
    const turn: AgentMessage[] = [{ role: 'user', content: 'Fix it' }, ...Array.from({ length: 20 }, (_, i): AgentMessage => (i % 2 ? { role: 'tool', tool_call_id: `c${i}`, content: 'ok' } : { role: 'assistant', content: '', tool_calls: [{ id: `c${i + 1}`, type: 'function', function: { name: 'read_file', arguments: '{}' } }] }))];
    expect(fitMessageCount([...chat(10), ...turn], 15)).toEqual(turn);
  });
});
