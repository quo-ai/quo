import { describe, expect, it } from 'vitest';
import { runSubagent, SUBAGENT_STEPS } from '../subagent';
import type { AgentMessage, StepReply, ToolResult } from '../types';

const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 0.25, balance: 5, ...patch });
const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: JSON.stringify(args) });

function helper(replies: StepReply[]) {
  const seen: AgentMessage[][] = [];
  const ran: string[] = [];
  let cost = 0;
  const controller = new AbortController();
  return {
    seen, ran, controller,
    cost: () => cost,
    deps: {
      signal: controller.signal,
      askModel: async (messages: AgentMessage[]) => (seen.push(messages), replies[seen.length - 1] ?? reply({ content: 'done' })),
      runTool: async (name: string): Promise<ToolResult> => (ran.push(name), { ok: true, text: `${name} ok`, display: { kind: 'read' } }),
      onCost: (charged: number) => { cost += charged; },
    },
  };
}

describe('the task tool’s helper', () => {
  it('starts from nothing but the question, reads, and hands back its report', async () => {
    const h = helper([reply({ toolCalls: [call('a', 'search_text', { pattern: 'x' }), call('b', 'read_file', { path: 'a.js' })], finish: 'tool_calls' }), reply({ content: 'It is in a.js:3.' })]);
    const result = await runSubagent({ description: 'find x', prompt: 'Where is x defined?' }, h.deps);
    expect(h.seen[0]).toEqual([{ role: 'user', content: 'Where is x defined?' }]);
    expect(h.ran).toEqual(['search_text', 'read_file']);
    expect(result).toMatchObject({ ok: true, text: 'It is in a.js:3.', display: { kind: 'task', description: 'find x', steps: 2 } });
    expect(h.cost()).toBeCloseTo(0.5);
  });

  it('can only read: any other tool, including starting another helper, is refused without running', async () => {
    const h = helper([
      reply({ toolCalls: [call('a', 'edit_file', {}), call('b', 'run_command', { command: 'ls' }), call('c', 'task', { prompt: 'again' }), call('d', 'git_commit', {})], finish: 'tool_calls' }),
      reply({ content: 'Could not.' }),
    ]);
    await runSubagent({ description: 'try', prompt: 'Do things' }, h.deps);
    expect(h.ran).toEqual([]);
    const answers = h.seen[1].filter(m => m.role === 'tool').map(m => m.content);
    expect(answers).toHaveLength(4);
    answers.forEach(text => expect(text).toMatch(/can only read/));
  });

  it('refuses an empty question, but takes a long brief and gives back the whole report', async () => {
    const h = helper([]);
    expect((await runSubagent({ description: 'x', prompt: '   ' }, h.deps)).ok).toBe(false);
    expect(h.seen).toEqual([]);
    const briefed = helper([reply({ content: 'Found it.' })]);
    expect((await runSubagent({ description: 'x', prompt: 'a'.repeat(50_000) }, briefed.deps)).text).toBe('Found it.');
    expect(briefed.seen[0][0].content).toHaveLength(50_000);
    const wordy = helper([reply({ content: 'z'.repeat(20_000) })]);
    expect((await runSubagent({ description: 'x', prompt: 'Look' }, wordy.deps)).text).toHaveLength(20_000);
  });

  it('stops at the person’s step limit, or its own when none is handed in; with no limit it goes on until done', async () => {
    const reads = (n: number) => Array.from({ length: n }, (_, i) => reply({ toolCalls: [call(`c${i}`, 'read_file', { path: `f${i}.js` })], finish: 'tool_calls' }));
    const endless = helper(reads(SUBAGENT_STEPS + 5));
    const limited = await runSubagent({ description: 'x', prompt: 'Look' }, endless.deps);
    expect(endless.seen).toHaveLength(SUBAGENT_STEPS);
    expect(limited.text).toMatch(/reached the step limit/);
    const set = helper(reads(20));
    await runSubagent({ description: 'x', prompt: 'Look' }, { ...set.deps, maxSteps: 8 });
    expect(set.seen).toHaveLength(8);
    const unlimited = helper([...reads(60), reply({ content: 'Read all 60.' })]);
    expect((await runSubagent({ description: 'x', prompt: 'Look' }, { ...unlimited.deps, maxSteps: Infinity })).text).toBe('Read all 60.');
  });

  it('stops when the person stops', async () => {
    const h = helper([reply({ toolCalls: [call('a', 'read_file', { path: 'a' })], finish: 'tool_calls' })]);
    h.deps.runTool = async () => (h.controller.abort(), { ok: true, text: 'late' });
    expect((await runSubagent({ description: 'x', prompt: 'Look' }, h.deps)).ok).toBe(false);
  });
});

describe('helpers asked for together', () => {
  it('run at the same time, at most HELPERS_AT_ONCE, and the others wait their turn', async () => {
    const { HELPERS_AT_ONCE } = await import('../subagent');
    let now = 0;
    let most = 0;
    const slow = {
      signal: new AbortController().signal,
      askModel: async () => {
        most = Math.max(most, ++now);
        await new Promise(resolve => setTimeout(resolve, 20));
        now--;
        return reply({ content: 'report' });
      },
      runTool: async (): Promise<ToolResult> => ({ ok: true, text: '', display: { kind: 'read' } }),
    };
    const started = Date.now();
    const results = await Promise.all(Array.from({ length: HELPERS_AT_ONCE + 2 }, (_, i) => runSubagent({ description: `q${i}`, prompt: `Question ${i}` }, slow)));
    expect(results.every(result => result.ok && result.text === 'report')).toBe(true);
    expect(most).toBe(HELPERS_AT_ONCE);
    expect(Date.now() - started).toBeLessThan(20 * (HELPERS_AT_ONCE + 2)); // together, not one after another
  });
});

describe('a helper that makes a change', () => {
  it('edits and runs commands through the session, and can never commit, push, start helpers, open folders, search or question the person', async () => {
    const every = ['list_directory', 'read_file', 'find_files', 'search_text', 'edit_file', 'write_file', 'run_command', 'command_output', 'stop_command', 'git_commit', 'git_push', 'task', 'open_project', 'web_search', 'ask_user', 'mcp__github__create_issue'];
    const tries = every.map((name, i) => call(`c${i}`, name, { path: 'a.ts' }));
    const h = helper([reply({ toolCalls: tries, finish: 'tool_calls' }), reply({ content: 'Changed a.ts:3.' })]);
    const result = await runSubagent({ description: 'fix it', prompt: 'Fix the bug in a.ts', kind: 'change' }, { ...h.deps, tools: every });
    expect(h.ran).toEqual(['list_directory', 'read_file', 'find_files', 'search_text', 'edit_file', 'write_file', 'run_command', 'command_output', 'stop_command']);
    // (Six refusals in one step also trip the loop's "keeps failing" stop, as they should.)
    expect(result.display).toMatchObject({ kind: 'task', job: 'change', changes: 2 });
    expect((result.display as { done: string[] }).done.length).toBe(every.length);
  });

  it('can only read in plan mode, and a looking helper never gets more than the reading tools, whatever is handed in', async () => {
    const plan = helper([reply({ toolCalls: [call('c1', 'edit_file', { path: 'a.ts' }), call('c2', 'read_file', { path: 'a.ts' })], finish: 'tool_calls' }), reply({ content: 'A plan.' })]);
    await runSubagent({ description: 'x', prompt: 'Change a.ts', kind: 'change' }, { ...plan.deps, tools: ['list_directory', 'read_file', 'find_files', 'search_text'] });
    expect(plan.ran).toEqual(['read_file']);
    const look = helper([reply({ toolCalls: [call('c1', 'edit_file', { path: 'a.ts' }), call('c2', 'run_command', { command: 'ls' })], finish: 'tool_calls' }), reply({ content: 'Looked.' })]);
    await runSubagent({ description: 'x', prompt: 'Where is it?' }, { ...look.deps, tools: ['edit_file', 'run_command'] });
    expect(look.ran).toEqual([]);
  });

  it('tells the chat what it has done as it goes', async () => {
    const h = helper([reply({ toolCalls: [call('c1', 'read_file', { path: 'a.ts' })], finish: 'tool_calls' }), reply({ content: 'done' })]);
    const seen: string[][] = [];
    await runSubagent({ description: 'x', prompt: 'Look', kind: 'change' }, { ...h.deps, tools: ['read_file'], onProgress: done => seen.push(done) });
    expect(seen.at(-1)?.length).toBe(1);
  });
});
