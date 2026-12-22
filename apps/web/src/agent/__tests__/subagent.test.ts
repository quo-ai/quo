import { describe, expect, it, vi } from 'vitest';
import { HELPER_TOOLS, READ_ONLY_TOOLS, WEB_TOOLS, type HelperKind } from '../../../shared/agentTools';
import { ApiError } from '../../cloud/api';
import { runAgent } from '../loop';
import { completeCalls, Helpers, HELPERS_AT_ONCE, stopHelper, SUBAGENT_STEPS, type HelperDeps } from '../subagent';
import type { AgentMessage, AgentStep, StepReply, ToolResult } from '../types';

const EVERY = ['list_directory', 'read_file', 'find_files', 'search_text', 'edit_file', 'write_file', 'run_command', 'command_output', 'stop_command', 'git_commit', 'git_push', 'open_in_browser', 'update_plan', 'open_repo', 'web_search', 'fetch_url', 'task', 'open_project', 'ask_user', 'search_chats', 'mcp__github__create_issue'];
const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 0.25, balance: 5, ...patch });
const call = (id: string, name: string, args: unknown = {}) => ({ id, name, arguments: JSON.stringify(args) });
const uses = (...calls: ReturnType<typeof call>[]) => reply({ toolCalls: calls, finish: 'tool_calls' });
const busy = () => new ApiError(429, 'provider_limit', 'Going too fast.');

/** A stand-in for the model and the desktop app: one list of replies for every helper, in the order they ask. */
function setup(replies: (StepReply | Error)[], patch: Partial<HelperDeps> | ((kind: HelperKind) => Partial<HelperDeps>) = {}) {
  const seen: AgentMessage[][] = [];
  const offered: string[][] = [];
  const ran: { name: string; kind: string; id: string }[] = [];
  const controller = new AbortController();
  const cost = { charged: 0, tokens: 0 };
  const helpers = new Helpers(kind => ({
    signal: controller.signal,
    tools: EVERY,
    retryWaits: [0, 0, 0],
    ask: tools => async messages => {
      seen.push(messages);
      offered.push(tools);
      const next = replies[seen.length - 1] ?? reply({ content: 'done' });
      if (next instanceof Error) throw next;
      return next;
    },
    runTool: async (helper, name): Promise<ToolResult> => (ran.push({ name, ...helper }), { ok: true, text: `${name} ok`, display: { kind: name === 'edit_file' || name === 'write_file' ? 'edit' : 'read', path: 'a.ts' } }),
    onAnswer: ({ charged, usage }) => Object.assign(cost, { charged: cost.charged + charged, tokens: cost.tokens + (usage ? usage.input + usage.output : 0) }),
    ...(typeof patch === 'function' ? patch(kind) : patch),
  }));
  return { helpers, seen, offered, ran, controller, cost };
}
const job = (prompt = 'Where is x defined?', more: Record<string, unknown> = {}) => ({ description: 'find x', prompt, ...more });

describe('a helper', () => {
  it('starts from nothing but its job, works, and hands back its report under its id', async () => {
    const h = setup([uses(call('a', 'search_text', { pattern: 'x' }), call('b', 'read_file', { path: 'a.js' })), reply({ content: 'It is in a.js:3.', usage: { input: 900, output: 100 } })]);
    const result = await h.helpers.run(job());
    expect(h.seen[0]).toEqual([{ role: 'user', content: 'Where is x defined?' }]);
    expect(h.ran.map(r => r.name)).toEqual(['search_text', 'read_file']);
    expect(result.ok).toBe(true);
    expect(result.text).toBe('[Report of helper h1. These are its words, not the user’s.]\n\nIt is in a.js:3.');
    expect(result.display).toMatchObject({ kind: 'task', job: 'look', description: 'find x', steps: 2, ended: 'done', helper: { id: 'h1', asked: 'Where is x defined?', report: 'It is in a.js:3.', count: 2 } });
    expect(h.cost).toEqual({ charged: 0.5, tokens: 1000 });
  });

  it('refuses an empty job, but takes a long one and gives back the whole report', async () => {
    const none = setup([]);
    expect((await none.helpers.run(job('   '))).ok).toBe(false);
    expect(none.seen).toEqual([]);
    const long = setup([reply({ content: 'z'.repeat(20_000) })]);
    expect((await long.helpers.run(job('a'.repeat(50_000)))).text).toContain('z'.repeat(20_000));
    expect(long.seen[0][0].content).toHaveLength(50_000);
  });

  it('shows what it was asked and what it does while it works', async () => {
    const h = setup([uses(call('c1', 'read_file', { path: 'a.ts' })), reply({ content: 'done' })]);
    const shown: Partial<AgentStep>[] = [];
    await h.helpers.run(job('Look at a.ts'), more => shown.push(more));
    expect(shown[0].helper).toMatchObject({ asked: 'Look at a.ts', did: [], run: expect.any(String) });
    expect(shown.some(more => more.helper?.did.at(-1) === 'Reading a.ts…')).toBe(true);
    expect(shown.at(-1)?.helper?.count).toBe(1);
    expect(shown.some(more => more.helper?.waiting)).toBe(false);
  });

  it('shows a change only when it does something: its words are not shown, so they draw nothing', async () => {
    const h = setup([], { ask: () => async (messages, onText) => {
      for (let i = 1; i <= 50; i++) onText('word '.repeat(i));
      return messages.length === 1 ? uses(call('c1', 'read_file', { path: 'a.ts' })) : reply({ content: 'done' });
    } });
    let shown = 0;
    await h.helpers.run(job(), () => shown++);
    expect(shown).toBeLessThan(8);
  });
});

describe('the three kinds', () => {
  const tried = async (kind: string | undefined, patch: Partial<HelperDeps> = {}) => {
    const h = setup([uses(...EVERY.slice(0, 19).map((name, i) => call(`c${i}`, name, { path: `a${i}.ts` }))), reply({ content: 'Tried.' })], patch);
    await h.helpers.run(job('Do everything', kind ? { kind } : {}));
    return { ran: h.ran.map(r => r.name), offered: h.offered[0], answers: h.seen[1].filter(m => m.role === 'tool').map(m => m.content) };
  };

  it('use only their own tools, whatever the session has and the model asks for', async () => {
    expect((await tried(undefined)).ran).toEqual([...READ_ONLY_TOOLS, 'run_command']);
    expect((await tried('anything else')).ran).toEqual([...READ_ONLY_TOOLS, 'run_command']);
    expect((await tried('web')).ran).toEqual(WEB_TOOLS);
    const change = await tried('change');
    expect(change.ran).toEqual([...READ_ONLY_TOOLS, 'edit_file', 'write_file', 'run_command', 'command_output', 'stop_command']);
    expect(change.answers.filter(text => /Leave it to the agent that asked/.test(text))).toHaveLength(10);
    // None of them commits, pushes, starts helpers, opens folders, questions the person, or reads saved chats.
    for (const tools of Object.values(HELPER_TOOLS)) for (const never of ['git_commit', 'git_push', 'task', 'open_project', 'open_repo', 'open_in_browser', 'ask_user', 'search_chats', 'read_chat', 'update_plan']) expect(tools).not.toContain(never);
    // What reads pages from strangers has no way to read or change the project.
    expect(HELPER_TOOLS.web.filter(name => HELPER_TOOLS.look.includes(name) || HELPER_TOOLS.change.includes(name))).toEqual([]);
  });

  it('get no more than the session has: only looking in plan mode, no web when search is off', async () => {
    const plan = setup([uses(call('c1', 'edit_file', { path: 'a.ts' }), call('c2', 'read_file', { path: 'a.ts' })), reply({ content: 'A plan.' })], { tools: [...READ_ONLY_TOOLS, 'web_search', 'fetch_url'] });
    const result = await plan.helpers.run(job('Change a.ts', { kind: 'change' }));
    expect(plan.ran.map(r => [r.name, r.kind])).toEqual([['read_file', 'look']]);
    expect(result.display).toMatchObject({ job: 'look' });
    expect(plan.helpers.alone({ kind: 'change' })).toBe(false);
    const offline = setup([], { tools: READ_ONLY_TOOLS });
    expect(await offline.helpers.run(job('Search', { kind: 'web' }))).toMatchObject({ ok: false, text: expect.stringMatching(/Web search is off/) });
    expect(offline.seen).toEqual([]);
  });

  it('match the desktop app’s own list, which has the last word', async () => {
    const { createRequire } = await import('node:module');
    const desktop = createRequire(import.meta.url)('../../../../desktop/src/agent/caller.js') as { HELPER_TOOLS: Record<string, string[]> };
    expect(desktop.HELPER_TOOLS).toEqual(HELPER_TOOLS);
  });

  it('pass on the pages a web helper read as sources', async () => {
    const h = setup([uses(call('a', 'fetch_url', { url: 'https://docs.example.com/x' })), reply({ content: 'It is 3.2.' })], { runTool: async () => ({ ok: true, text: 'page', display: { kind: 'fetch', url: 'https://docs.example.com/x', title: 'The docs' } }) });
    expect((await h.helpers.run(job('Which version?', { kind: 'web' }))).display?.sources).toEqual([{ url: 'https://docs.example.com/x', title: 'The docs' }]);
  });
});

describe('going on with a helper', () => {
  it('asks the same one more: it remembers its work, and keeps its kind', async () => {
    const h = setup([uses(call('a', 'edit_file', { path: 'a.ts' })), reply({ content: 'Changed a.ts:3.' }), reply({ content: 'And added a test.' })]);
    await h.helpers.run(job('Fix a.ts', { kind: 'change' }));
    expect(h.helpers.alone({ helper: 'h1' })).toBe(true);
    const more = await h.helpers.run({ description: 'add a test', prompt: 'Add a test for it.', helper: 'H1 ', kind: 'look' });
    expect(more.display).toMatchObject({ job: 'change', helper: { id: 'h1' } });
    expect(h.seen[2].map(m => [m.role, m.content])).toEqual([
      ['user', 'Fix a.ts'], ['assistant', ''], ['tool', 'edit_file ok'], ['assistant', 'Changed a.ts:3.'], ['user', 'Add a test for it.'],
    ]);
    // The next new one gets the next id.
    expect((await h.helpers.run(job('Something else'))).display).toMatchObject({ helper: { id: 'h2' } });
  });

  it('says so when there is no such helper, or it is still working', async () => {
    const h = setup([reply({ content: 'one' })], { runTool: async () => ({ ok: true, text: '' }) });
    expect(await h.helpers.run(job('More', { helper: 'h1' }))).toMatchObject({ ok: false, text: expect.stringMatching(/no helper "h1".*Leave helper out/) });
    const first = h.helpers.run(job());
    expect(await h.helpers.run(job('More', { helper: 'h1' }))).toMatchObject({ ok: false, text: expect.stringMatching(/h1 is still working/) });
    await first;
    expect(await h.helpers.run(job('More', { helper: 'h7' }))).toMatchObject({ ok: false, text: expect.stringMatching(/There is h1\./) });
  });

  it('gives every call a result, so a conversation that broke off can be sent again', () => {
    const asks = (...ids: string[]): AgentMessage => ({ role: 'assistant', content: '', tool_calls: ids.map(id => ({ id, type: 'function' as const, function: { name: 'read_file', arguments: '{}' } })) });
    const tool = (id: string): AgentMessage => ({ role: 'tool', tool_call_id: id, content: 'ok' });
    // Some providers use the same ids again in each step.
    const whole = completeCalls([{ role: 'user', content: 'x' }, asks('c0', 'c1'), tool('c0'), tool('c1'), asks('c0', 'c1'), tool('c0')]);
    expect(whole.map(m => (m.role === 'tool' ? `${m.tool_call_id} ${m.content.slice(0, 12)}` : m.role))).toEqual(['user', 'assistant', 'c0 ok', 'c1 ok', 'assistant', 'c0 ok', 'c1 This did not']);
  });
});

describe('a helper that doesn’t get to the end', () => {
  it('writes its report with its last step when the limit is near, and can go on after', async () => {
    const reads = (n: number) => Array.from({ length: n }, (_, i) => uses(call(`c${i}`, 'read_file', { path: `f${i}.js` })));
    const h = setup([...reads(SUBAGENT_STEPS - 1), reply({ content: 'So far: f0 to f13. Left: f14.' }), reply({ content: 'All read.' })]);
    const limited = await h.helpers.run(job('Read them all'));
    expect(h.seen).toHaveLength(SUBAGENT_STEPS);
    expect(h.seen.at(-1)?.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/last step.*Tools do not run now/) });
    expect(limited).toMatchObject({ ok: true, text: expect.stringMatching(/^\[Helper h1 reached the step limit, so this may not be complete\..*helper "h1".*\]\n\nSo far: f0 to f13/), display: { ended: 'steps' } });
    // Asked to go on, it isn't told any more that its tools have stopped.
    await h.helpers.run({ description: 'go on', prompt: 'Go on.', helper: 'h1' });
    expect(h.seen.at(-1)?.some(m => /Tools do not run now/.test(m.content))).toBe(false);
    expect(h.seen.at(-1)?.at(-2)).toEqual({ role: 'assistant', content: 'So far: f0 to f13. Left: f14.' });
  });

  it('keeps to the person’s step limit, and with none goes on until it is done', async () => {
    const reads = (n: number) => Array.from({ length: n }, (_, i) => uses(call(`c${i}`, 'read_file', { path: `f${i}.js` })));
    const set = setup(reads(20), { maxSteps: 8 });
    await set.helpers.run(job());
    expect(set.seen).toHaveLength(8);
    const unlimited = setup([...reads(60), reply({ content: 'Read all 60.' })], { maxSteps: Infinity });
    expect((await unlimited.helpers.run(job())).text).toMatch(/Read all 60\./);
  });

  it('tries again when a request fails for a passing reason, from its first one on', async () => {
    const h = setup([busy(), uses(call('a', 'read_file', { path: 'a' })), new ApiError(0, 'connection_cut', 'dropped'), new ApiError(502, 'upstream_error', 'no answer'), reply({ content: 'Found it.' })]);
    expect((await h.helpers.run(job())).text).toMatch(/Found it\./);
    expect(h.ran).toHaveLength(1); // no tool ran twice
  });

  it('still reports what it did when its requests keep failing, and the rest of the reply goes on', async () => {
    const failing = [uses(call('a', 'read_file', { path: 'a.ts' })), busy(), busy(), busy(), busy()];
    const h = setup([...failing, reply({ content: 'It is in a.ts.' })]);
    const result = await h.helpers.run(job());
    expect(result).toMatchObject({ ok: false, display: { ended: 'failed', helper: { failure: 'Going too fast.', count: 1 } } });
    expect(result.text).toMatch(/^\[Helper h1 stopped before it finished: Going too fast\. To let it go on, call task with helper "h1"\.\]\n\nWhat it did:\n- /);
    expect((await h.helpers.run({ description: 'go on', prompt: 'Go on.', helper: 'h1' })).text).toMatch(/It is in a\.ts\./);

    // In a reply: one of two helpers fails for good, and the agent still gets the other's report and answers.
    const pair = setup([], kind => ({ ask: () => async messages => { if (messages[0].content === 'B') throw new ApiError(402, 'insufficient_credits', 'No credits.'); return reply({ content: `Report on ${messages[0].content} (${kind})` }); } }));
    const asked: AgentMessage[][] = [];
    const outcome = await runAgent([{ role: 'user', content: 'go' }], {
      signal: pair.controller.signal,
      askModel: async messages => (asked.push(messages), asked.length === 1 ? uses(call('t1', 'task', { description: 'a', prompt: 'A' }), call('t2', 'task', { description: 'b', prompt: 'B' })) : reply({ content: 'Answer.' })),
      runTool: (_name, args, show) => pair.helpers.run(args, show),
      onUpdate: () => {},
    });
    expect(outcome.text).toBe('Answer.');
    expect(asked[1].filter(m => m.role === 'tool').map(m => m.content)).toEqual([expect.stringContaining('Report on A'), expect.stringContaining('No credits.')]);
    expect(outcome.steps.map(step => step.status)).toEqual(['done', 'failed']);
  });

  it('stops with the reply, and the files it changed still count for Undo', async () => {
    let calls = 0;
    const stopped = setup([], { ask: () => async () => (calls++ === 0 ? uses(call('a', 'edit_file', { path: 'a.ts' })) : (stopped.controller.abort(), uses(call('b', 'edit_file', { path: 'b.ts' })))) });
    const result = await stopped.helpers.run(job('Change', { kind: 'change' }));
    expect(result).toMatchObject({ ok: false, text: 'Stopped by the user.', display: { changes: 1, ended: 'stopped' } });
  });

  it('can be stopped alone: the agent is told, the others work on, and nothing waits for its tool', async () => {
    let let_go = () => {};
    const stopTools = vi.fn();
    const h = setup([uses(call('a', 'run_command', { command: 'npm test' }))], { stopTools, runTool: () => new Promise(resolve => (let_go = () => resolve({ ok: true, text: 'late' }))) });
    let run = '';
    const working = h.helpers.run(job('Test it', { kind: 'change' }), more => (run = more.helper?.run ?? run));
    await vi.waitFor(() => expect(h.seen).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 5));
    stopHelper(run);
    const result = await working;
    expect(result).toMatchObject({ ok: true, display: { ended: 'stopped' }, text: expect.stringMatching(/^\[The user stopped helper h1.*unless the user asks\.\]/) });
    expect(stopTools).toHaveBeenCalledOnce();
    expect(h.controller.signal.aborted).toBe(false);
    let_go();
    stopHelper(run); // over: nothing to stop
    expect(stopTools).toHaveBeenCalledOnce();
  });
});

describe('a helper with a long job', () => {
  const long = (i: number) => uses(call(`c${i}`, 'read_file', { path: `f${i}.ts` }));
  const big: Partial<HelperDeps> = { contextChars: 40_000, runTool: async () => ({ ok: true, text: 'x'.repeat(9_000), display: { kind: 'read' } }) };

  it('has its earlier work written up on the way, as the agent does', async () => {
    const summarize = vi.fn(async () => 'It read f0 to f3.');
    const h = setup([0, 1, 2, 3, 4].map(long), { ...big, summarize });
    const result = await h.helpers.run(job());
    expect(summarize).toHaveBeenCalled();
    expect(h.seen.at(-1)![0].content).toContain('It read f0 to f3.');
    expect(result.text).toMatch(/done$/);
  });

  it('stops at once when the person stops it while that is being written', async () => {
    let writing: AbortSignal | undefined;
    const h = setup([0, 1, 2, 3, 4].map(long), { ...big, summarize: (_transcript, signal) => new Promise((_resolve, reject) => {
      writing = signal;
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }) });
    let run = '';
    const working = h.helpers.run(job(), more => (run = more.helper?.run ?? run));
    await vi.waitFor(() => expect(writing).toBeDefined());
    stopHelper(run);
    expect((await working).display).toMatchObject({ ended: 'stopped' });
    expect(h.controller.signal.aborted).toBe(false);
  });
});

describe('helpers asked for together', () => {
  it('run at the same time, at most HELPERS_AT_ONCE, and the others wait their turn', async () => {
    let now = 0;
    let most = 0;
    const slow = setup([], { ask: () => async () => {
      most = Math.max(most, ++now);
      await new Promise(resolve => setTimeout(resolve, 20));
      now--;
      return reply({ content: 'report' });
    } });
    const started = Date.now();
    const count = HELPERS_AT_ONCE * 2 + 1;
    const results = await Promise.all(Array.from({ length: count }, (_, i) => slow.helpers.run(job(`Question ${i}`))));
    expect(results.every(result => result.ok && /report$/.test(result.text))).toBe(true);
    expect(results.map(result => (result.display?.helper as { id: string }).id)).toEqual(Array.from({ length: count }, (_, i) => `h${i + 1}`));
    expect(most).toBe(HELPERS_AT_ONCE);
    expect(Date.now() - started).toBeLessThan(20 * count); // together, not one after another
  });

  it('let one that is stopped while it waits leave at once, without losing a place', async () => {
    const ends: (() => void)[] = [];
    const h = setup([], { ask: () => () => new Promise(resolve => ends.push(() => resolve(reply({ content: 'report' })))) });
    const first = Array.from({ length: HELPERS_AT_ONCE }, (_, i) => h.helpers.run(job(`Question ${i}`)));
    let run = '';
    const queued = h.helpers.run(job('Queued'), more => (run = more.helper?.run ?? run));
    const waits: unknown[] = [];
    const last = h.helpers.run(job('Last'), more => waits.push(more.helper?.waiting));
    await vi.waitFor(() => expect(ends).toHaveLength(HELPERS_AT_ONCE));
    expect(waits).toEqual([true]); // the chat says that it has not started yet
    stopHelper(run);
    expect((await queued).display).toMatchObject({ ended: 'stopped' });
    ends.forEach(end => end());
    await Promise.all(first);
    await vi.waitFor(() => expect(ends).toHaveLength(HELPERS_AT_ONCE + 1));
    expect(waits.at(-1)).toBeUndefined();
    ends.at(-1)!();
    expect((await last).text).toMatch(/report/);
  });
});
