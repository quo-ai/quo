import { describe, expect, it } from 'vitest';
import { runAgent, type AgentDeps } from '../loop';
import type { AgentMessage, StepReply, ToolResult } from '../types';

// Words the person queues while the agent works (chat/queue.ts → agent/loop.ts: steer).
const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 0, balance: null, ...patch });
const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: JSON.stringify(args) });
const user: AgentMessage[] = [{ role: 'user', content: 'Fix the bug' }];

function script(replies: StepReply[]) {
  const asked: AgentMessage[][] = [];
  const deps: AgentDeps = {
    signal: new AbortController().signal,
    askModel: async messages => (asked.push(messages), replies[asked.length - 1] ?? reply()),
    runTool: async (name): Promise<ToolResult> => ({ ok: true, text: `${name} done`, display: { kind: 'list', entries: 3 } }),
    onUpdate: () => {},
  };
  return { deps, asked };
}

describe('words the person queues while the agent works', () => {
  it('reach the model after the tools running now, inside the same reply, as their message, and show where they came in', async () => {
    const { deps, asked } = script([
      reply({ toolCalls: [call('c1', 'read_file', { path: 'a.ts' })], finish: 'tool_calls' }),
      reply({ toolCalls: [call('c2', 'read_file', { path: 'b.ts' })], finish: 'tool_calls' }),
      reply({ content: 'Done, with pnpm.' }),
    ]);
    const waiting = ['use pnpm, not npm'];
    deps.steer = () => waiting.shift() ?? null;
    const outcome = await runAgent(user, deps);
    expect(asked[1].at(-1)).toEqual({ role: 'user', content: 'use pnpm, not npm' }); // after the result, with no mark of Quo's
    expect(asked[1].at(-2)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
    expect(asked[2].filter(m => m.role === 'user')).toHaveLength(2);
    expect(outcome.steps.map(step => step.tool)).toEqual(['read_file', 'user', 'read_file']);
    expect(outcome.steps[1]).toMatchObject({ title: 'You', text: 'use pnpm, not npm', status: 'done' });
    expect(outcome.text).toBe('Done, with pnpm.');
  });

  it('are never taken before the first step, nor mistaken for the request when the work is written up', async () => {
    const { splitForSummary } = await import('../summarize');
    const { deps, asked } = script([reply({ content: 'Hi.' })]);
    deps.steer = () => 'too early';
    await runAgent(user, deps);
    expect(asked[0]).toEqual(user);
    const messages: AgentMessage[] = [
      { role: 'user', content: 'Fix the bug' },
      ...Array.from({ length: 8 }, (_, i): AgentMessage[] => [
        { role: 'assistant', content: '', tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: `c${i}`, content: 'x'.repeat(50) },
      ]).flat(),
      { role: 'user', content: 'also check the docs', added: true },
    ];
    expect(splitForSummary(messages, { chars: 200, messages: 24 })?.userIndex).toBe(0);
  });
});
