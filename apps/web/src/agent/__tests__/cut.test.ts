import { describe, expect, it } from 'vitest';
import { runAgent, type AgentDeps } from '../loop';
import type { AgentMessage, StepReply, ToolResult } from '../types';

// A reply the provider ended at the model's output limit (agent/loop.ts: carried, CONTINUES_ALLOWED, CUT_CALL).
const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 0, balance: null, ...patch });
const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) });
const user: AgentMessage[] = [{ role: 'user', content: 'Fix the bug' }];

function script(replies: StepReply[]) {
  const asked: AgentMessage[][] = [];
  const ran: { name: string }[] = [];
  const updates: { text: string }[] = [];
  const deps: AgentDeps = {
    signal: new AbortController().signal,
    askModel: async (messages, onText) => {
      asked.push(messages);
      const next = replies[asked.length - 1] ?? reply();
      if (next.content) onText(next.content);
      return next;
    },
    runTool: async (name): Promise<ToolResult> => (ran.push({ name }), { ok: true, text: `${name} done`, display: { kind: 'list', entries: 3 } }),
    onUpdate: state => updates.push(state),
  };
  return { deps, asked, ran, updates };
}

describe('a reply that stops at the model’s output limit', () => {
  it('carries on from where it stopped, and the person sees one answer', async () => {
    const run = script([reply({ content: 'The first half, ', cut: true, finish: 'length' }), reply({ content: 'and the second.' })]);
    const outcome = await runAgent(user, run.deps);
    expect(outcome.text).toBe('The first half, and the second.');
    expect(outcome.cut).toBeUndefined();
    // The model is given what it wrote and told to go on, without repeating.
    expect(run.asked[1].slice(-2)).toEqual([{ role: 'assistant', content: 'The first half, ' }, { role: 'user', content: expect.stringMatching(/stopped at the output limit.*Carry on/s) }]);
    // What it wrote before the cut stays on screen while the rest arrives.
    expect(run.updates.at(-1)!.text).toBe('The first half, and the second.');
  });

  it('gives up after a few tries and says the answer is cut, and never carries on from nothing', async () => {
    const endless = script(Array.from({ length: 6 }, (_, i) => reply({ content: `part ${i} `, cut: true })));
    const outcome = await runAgent(user, endless.deps);
    expect(endless.asked).toHaveLength(3);
    expect(outcome).toMatchObject({ text: 'part 0 part 1 part 2 ', cut: true });
    const empty = script([reply({ content: '', cut: true })]);
    expect(await runAgent(user, empty.deps)).toMatchObject({ text: '', cut: true });
    expect(empty.asked).toHaveLength(1);
  });

  it('tells the model a cut tool call did not run and to make it smaller, and keeps the words before the cut with the next step', async () => {
    const run = script([
      reply({ content: 'Writing the file. ', cut: true }),
      reply({ content: 'Now the rest.', cut: true, toolCalls: [call('c1', 'read_file', { path: 'a.ts' }), call('c2', 'write_file', '{"path":"big.ts","content":"half')] }),
      reply({ content: 'Done.' }),
    ]);
    const outcome = await runAgent(user, run.deps);
    // The whole call runs; the cut one doesn't, and its result says why.
    expect(run.ran.map(r => r.name)).toEqual(['read_file']);
    const results = run.asked[2].filter(m => m.role === 'tool');
    expect(results[1].content).toMatch(/stopped at the output limit before this call was complete.*smaller/s);
    expect(outcome.steps[0].text).toBe('Writing the file. Now the rest.');
    expect(outcome.text).toBe('Done.');
  });

  it('still says plain bad arguments are bad arguments', async () => {
    const run = script([reply({ toolCalls: [call('c1', 'read_file', '{oops')] }), reply({ content: 'ok' })]);
    await runAgent(user, run.deps);
    expect(run.asked[1].at(-1)!.content).toMatch(/weren’t valid JSON/);
  });
});
