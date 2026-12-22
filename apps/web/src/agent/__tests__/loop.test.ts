import { describe, expect, it, vi } from 'vitest';
import { countChanges, estimateTokens, MAX_STEPS, parseArguments, runAgent } from '../loop';
import type { ToolResult } from '../types';
import { call, reply, script, user } from './script';

describe('the agent loop', () => {
  it('answers straight away when the model needs no tools', async () => {
    const { deps, asked, ran } = script([reply({ content: 'It is a React app.' })]);
    const outcome = await runAgent(user, deps);
    expect(outcome.text).toBe('It is a React app.');
    expect(outcome.steps).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(ran).toEqual([]);
    expect(outcome).toMatchObject({ stopped: false, limited: false, charged: 0.5, balance: 20 });
  });

  it('runs the tools the model asks for, tells it what happened, and goes round again', async () => {
    const { deps, asked, ran } = script(
      [
        reply({ content: 'Let me look.', toolCalls: [call('c1', 'read_file', { path: 'a.js' })], finish: 'tool_calls' }),
        reply({ toolCalls: [call('c2', 'edit_file', { path: 'a.js', old_string: 'x', new_string: 'y' })], finish: 'tool_calls' }),
        reply({ content: 'Fixed it.' }),
      ],
      {
        read_file: { ok: true, text: 'a.js (lines 1-1 of 1)\n1\tx', display: { kind: 'read', path: 'a.js', from: 1, to: 1, total: 1 } },
        edit_file: { ok: true, text: 'Edited a.js (+1 −1).', display: { kind: 'edit', path: 'a.js', added: 1, removed: 1, diff: '-x\n+y' } },
      },
    );
    const outcome = await runAgent(user, deps);
    expect(ran.map(r => r.name)).toEqual(['read_file', 'edit_file']);
    expect(outcome.text).toBe('Fixed it.');
    expect(outcome.charged).toBeCloseTo(1.5);
    expect(outcome.steps.map(s => s.status)).toEqual(['done', 'done']);
    expect(outcome.steps[0].text).toBe('Let me look.'); // what it said before acting stays with the step
    expect(outcome.steps[1].detail).toEqual({ kind: 'diff', body: '-x\n+y' });
    // The second question to the model carries its own call and the tool's answer.
    expect(asked[1].map(m => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(asked[1][2]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'a.js (lines 1-1 of 1)\n1\tx' });
    expect(asked[2].map(m => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool']);
  });

  it('shows each step while it runs, then as it finishes', async () => {
    const { deps, updates } = script([reply({ toolCalls: [call('c1', 'run_command', { command: 'npm test' })], finish: 'tool_calls' }), reply({ content: 'Tests pass.' })], {
      run_command: { ok: true, text: 'ok', display: { kind: 'command', command: 'npm test', exitCode: 0, output: '3 passed' } },
    });
    await runAgent(user, deps);
    const titles = updates.map(u => u.steps[0]?.title).filter(Boolean);
    expect(titles[0]).toBe('Running npm test…');
    expect(titles.at(-1)).toBe('Ran npm test (OK)');
    expect(updates.find(u => u.steps[0]?.status === 'running')).toBeDefined();
  });

  it('keeps what the model wrote and thought between tools on the step it came before, and the last thought with the answer', async () => {
    const { deps, updates } = script([
      reply({ content: 'Let me look at the tests. ', reasoning: '**Finding the test**\n\nThe bug is likely in parse.', toolCalls: [call('a', 'find_files', { pattern: '*.test.ts' }), call('b', 'read_file', { path: 'x' })], finish: 'tool_calls' }),
      reply({ content: 'Found it; fixing now.', toolCalls: [call('c', 'edit_file', { path: 'x', old: 'a', new: 'b' })], finish: 'tool_calls' }),
      reply({ content: 'Fixed the parse bug.', reasoning: 'All green.' }),
    ]);
    const outcome = await runAgent(user, deps);
    expect(outcome.steps.map(step => [step.text, step.reasoning])).toEqual([
      ['Let me look at the tests.', '**Finding the test**\n\nThe bug is likely in parse.'],
      [undefined, undefined],
      ['Found it; fixing now.', undefined],
    ]);
    expect(outcome).toMatchObject({ text: 'Fixed the parse bug.', reasoning: 'All green.' });
    // While it writes, the words and the thinking show as they come; once tools start, they move into the step.
    expect(updates[0]).toMatchObject({ text: 'Let me look at the tests. ', reasoning: '**Finding the test**\n\nThe bug is likely in parse.', steps: [] });
    expect(updates[1]).toMatchObject({ text: '', reasoning: '' });
    expect(updates.at(-1)).toMatchObject({ text: 'Fixed the parse bug.', reasoning: 'All green.' });
  });

  it('handles several tool calls in one reply, in order', async () => {
    const { deps, ran, asked } = script([
      reply({ toolCalls: [call('a', 'list_directory', {}), call('b', 'read_file', { path: 'x' })], finish: 'tool_calls' }),
      reply({ content: 'Done.' }),
    ]);
    const outcome = await runAgent(user, deps);
    expect(ran.map(r => r.name)).toEqual(['list_directory', 'read_file']);
    expect(outcome.steps).toHaveLength(2);
    expect(asked[1].filter(m => m.role === 'tool').map(m => m.role === 'tool' && m.tool_call_id)).toEqual(['a', 'b']);
  });

  it('turns a refused change into something the model can read, and carries on', async () => {
    const { deps } = script(
      [reply({ toolCalls: [call('c1', 'edit_file', { path: 'a.js', old_string: 'x', new_string: 'y' })], finish: 'tool_calls' }), reply({ content: 'Understood. What would you prefer?' })],
      { edit_file: { ok: false, text: 'The user didn’t allow that change.', display: { kind: 'edit', path: 'a.js', denied: true } } },
    );
    const outcome = await runAgent(user, deps);
    expect(outcome.steps[0]).toMatchObject({ status: 'declined', title: 'You declined the change to a.js' });
    expect(outcome.text).toMatch(/What would you prefer/);
  });

  it('answers the model itself when its arguments aren’t valid, without running anything', async () => {
    const { deps, ran, asked } = script([reply({ toolCalls: [call('c1', 'read_file', '{"path": "a.js"')], finish: 'tool_calls' }), reply({ content: 'Sorry, retrying.' })]);
    const outcome = await runAgent(user, deps);
    expect(ran).toEqual([]);
    expect(outcome.steps[0].status).toBe('failed');
    const echoed = asked[1][1];
    expect(echoed.role === 'assistant' && echoed.tool_calls?.[0].function.arguments).toBe('{}'); // sent back as valid JSON, or the server would refuse it
    expect(asked[1][2]).toMatchObject({ role: 'tool', content: expect.stringMatching(/valid JSON/) });
  });

  it('stops when told to, mid-tool, without asking the model again or running more tools', async () => {
    const { deps, asked, ran, controller } = script([reply({ toolCalls: [call('a', 'run_command', { command: 'sleep 60' }), call('b', 'read_file', { path: 'x' })], finish: 'tool_calls' })]);
    deps.runTool = async (name, args) => {
      ran.push({ name, args });
      controller.abort();
      return { ok: true, text: 'was stopped', display: { kind: 'command', command: 'sleep 60', aborted: true, exitCode: null } };
    };
    const outcome = await runAgent(user, deps);
    expect(outcome.stopped).toBe(true);
    expect(ran.map(r => r.name)).toEqual(['run_command']);
    expect(asked).toHaveLength(1);
    expect(outcome.steps[0].status).toBe('stopped');
  });

  it('stops when told to before the model has answered, keeping what it was charged', async () => {
    const { deps, controller } = script([reply({ content: 'half an answer', charged: 2 })]);
    deps.askModel = async () => {
      controller.abort();
      throw new Error('aborted');
    };
    expect(await runAgent(user, deps)).toMatchObject({ stopped: true, steps: [] });
  });

  it('lets a real error through (no credits, no connection) for the screen to explain', async () => {
    const { deps } = script([]);
    deps.askModel = async () => {
      throw Object.assign(new Error('no credits'), { code: 'insufficient_credits' });
    };
    await expect(runAgent(user, deps)).rejects.toMatchObject({ code: 'insufficient_credits' });
  });

  it('uses the last step for the answer when the limit is near, so the work isn’t lost, and says why it stopped', async () => {
    const forever = Array.from({ length: 10 }, (_, i) => reply({ content: i === 2 ? 'Read a and b. Left: c.' : '', toolCalls: [call(`c${i}`, 'list_directory', { path: `p${i}` })], finish: 'tool_calls' }));
    const { deps, asked, ran } = script(forever);
    const outcome = await runAgent(user, { ...deps, maxSteps: 3 });
    expect(asked).toHaveLength(3); // never more than the person's limit
    expect(asked[1].some(m => /last step/.test(m.content))).toBe(false);
    expect(asked[2].at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^\[This is your last step: the step limit is reached\. Tools do not run now\./) });
    expect(ran).toHaveLength(2); // a tool it asks for all the same doesn't run
    expect(outcome).toMatchObject({ limited: true, ended: 'steps', text: 'Read a and b. Left: c.', note: expect.stringMatching(/stopped after 3 steps.*carry on/) });
    expect(MAX_STEPS).toBeGreaterThanOrEqual(20);
  });

  it('keeps the reply, and what runs beside it, when a tool throws instead of failing', async () => {
    const { deps, asked } = script([reply({ toolCalls: [call('a', 'read_file', { path: 'x' }), call('b', 'read_file', { path: 'y' }), call('c', 'run_command', { command: 'x' })], finish: 'tool_calls' }), reply({ content: 'Done.' })]);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    deps.runTool = async (_name, args) => {
      if (args.path !== 'x') throw new Error('the bridge is gone');
      return { ok: true, text: 'x is here', display: { kind: 'read' } };
    };
    const outcome = await runAgent(user, deps);
    quiet.mockRestore();
    expect(outcome.text).toBe('Done.');
    expect(asked[1].filter(m => m.role === 'tool').map(m => m.content)).toEqual(['x is here', 'That didn’t work: the bridge is gone', 'That didn’t work: the bridge is gone']);
  });

  it('runs helpers (task) asked for in the same step at the same time, like the reading tools', async () => {
    const { deps } = script([reply({ toolCalls: [call('t1', 'task', { description: 'a', prompt: 'Where is X?' }), call('t2', 'task', { description: 'b', prompt: 'Where is Y?' })], finish: 'tool_calls' }), reply({ content: 'Both found.' })]);
    const log: string[] = [];
    deps.runTool = async (_name, args) => {
      log.push(`start ${args.description}`);
      await new Promise(resolve => setTimeout(resolve, 10));
      log.push(`end ${args.description}`);
      return { ok: true, text: 'report', display: { kind: 'task', description: String(args.description), steps: 1, report: 'report' } };
    };
    const outcome = await runAgent(user, deps);
    expect(outcome.text).toBe('Both found.');
    expect(log.slice(0, 2)).toEqual(['start a', 'start b']);
  });

  it('shows each step’s end when it comes, not when the ones asked for before it have ended too', async () => {
    const { deps, updates, asked } = script([reply({ toolCalls: [call('slow', 'task', { description: 'slow', prompt: 'X?' }), call('quick', 'task', { description: 'quick', prompt: 'Y?' })], finish: 'tool_calls' }), reply({ content: 'Both.' })]);
    let release = () => {};
    deps.runTool = async (_name, args) => {
      if (args.description === 'slow') await new Promise<void>(resolve => (release = resolve));
      return { ok: true, text: `${String(args.description)} report`, display: { kind: 'task', description: String(args.description), steps: 1, ended: 'done' } };
    };
    const running = runAgent(user, deps);
    await vi.waitFor(() => expect(updates.at(-1)!.steps.map(step => step.status)).toEqual(['running', 'done']));
    expect(updates.at(-1)!.steps[1].title).toBe('Helper done: quick (1 step)');
    release();
    await running;
    // The model still reads them in the order it asked.
    expect(asked[1].filter(m => m.role === 'tool').map(m => m.content)).toEqual(['slow report', 'quick report']);
  });

  it('runs helpers that make changes one at a time, with nothing beside them, and counts the files they changed for Undo', async () => {
    const task = (id: string, kind?: string) => call(id, 'task', { description: id, prompt: 'Do it', ...(kind ? { kind } : {}) });
    const { deps, updates } = script([reply({ toolCalls: [task('look1'), task('look2'), task('change1', 'change'), task('change2', 'change'), task('look3')], finish: 'tool_calls' }), reply({ content: 'All done.' })]);
    const log: string[] = [];
    deps.alone = (name, args) => name === 'task' && args.kind === 'change';
    deps.runTool = async (_name, args, show) => {
      log.push(`start ${args.description}`);
      show?.({ helper: { id: 'h1', kind: 'look', asked: 'Do it', did: [`Working on ${args.description}`], count: 1 } });
      await new Promise(resolve => setTimeout(resolve, 10));
      log.push(`end ${args.description}`);
      return { ok: true, text: 'report', display: { kind: 'task', job: args.kind ?? 'look', description: String(args.description), steps: 3, changes: args.kind ? 2 : 0, ended: 'done' } };
    };
    const outcome = await runAgent(user, deps);
    expect(log).toEqual(['start look1', 'start look2', 'end look1', 'end look2', 'start change1', 'end change1', 'start change2', 'end change2', 'start look3', 'end look3']);
    expect(countChanges(outcome.steps)).toBe(4);
    // What a helper does now shows in its step while it works.
    expect(updates.some(u => (u.steps[2] as { helper?: { did: string[] } })?.helper?.did[0] === 'Working on change1')).toBe(true);
  });

  it('with no limit, keeps going past every limit there was until the model is done', async () => {
    const long = [...Array.from({ length: 200 }, (_, i) => reply({ toolCalls: [call(`c${i}`, 'list_directory', { path: `part-${i}` })], finish: 'tool_calls' })), reply({ content: 'All done.' })];
    const { deps, asked } = script(long);
    const outcome = await runAgent(user, { ...deps, maxSteps: Infinity });
    expect(outcome.limited).toBe(false);
    expect(outcome.text).toBe('All done.');
    expect(asked).toHaveLength(201);
  });
});

describe('models reached with the user’s own key', () => {
  it('adds up the tokens used over the whole turn, and charges nothing', async () => {
    const { deps } = script([
      reply({ toolCalls: [call('c1', 'list_directory', {})], charged: 0, balance: null, usage: { input: 100, output: 10 } }),
      reply({ content: 'Done.', charged: 0, balance: null, usage: { input: 150, output: 20 } }),
    ]);
    const outcome = await runAgent(user, deps);
    expect(outcome.usage).toEqual({ input: 250, output: 30 });
    expect(outcome.charged).toBe(0);
    expect(outcome.balance).toBeNull();
  });

  it('has no token count when the provider gave none', async () => {
    const { deps } = script([reply({ content: 'Hi.' })]);
    expect((await runAgent(user, deps)).usage).toBeNull();
  });

  it('sends less of a long conversation to a model with a smaller window', async () => {
    const big = 'x'.repeat(20_000);
    const { deps, asked } = script([
      ...Array.from({ length: 8 }, (_, i) => reply({ toolCalls: [call(`c${i}`, 'read_file', { path: `f${i}` })] })),
      reply({ content: 'Done.' }),
    ], { read_file: { ok: true, text: big, display: { kind: 'read', from: 1, to: 1, total: 1 } } });
    await runAgent(user, { ...deps, contextChars: 60_000 });
    const sent = asked.at(-1)!.filter(m => m.role === 'tool').map(m => m.content);
    expect(sent.length).toBe(8);
    expect(sent.filter(content => content.startsWith('[Earlier output left out')).length).toBeGreaterThan(0);
    expect(sent.reduce((sum, content) => sum + content.length, 0)).toBeLessThan(60_000 + 20_000);
  });
});

describe('arguments from the model', () => {
  it('are objects, or nothing usable', () => {
    expect(parseArguments('{"a":1}')).toEqual({ a: 1 });
    expect(parseArguments('')).toEqual({});
    expect(parseArguments('  ')).toEqual({});
    for (const bad of ['[1]', '"text"', '5', 'null', '{"a":', 'nope']) expect(parseArguments(bad), bad).toBeNull();
  });
});

describe('a model that is going round in circles', () => {
  const read = (id: string, path = 'a.ts') => reply({ toolCalls: [call(id, 'read_file', { path })] });

  it('is not let run the same call a third time, and is told so', async () => {
    const { deps, ran, asked } = script([read('c1'), read('c2'), read('c3'), read('c4'), reply({ content: 'Giving up.' })]);
    await runAgent(user, deps);
    expect(ran.filter(r => r.name === 'read_file')).toHaveLength(2);
    const told = asked.at(-1)!.filter(m => m.role === 'tool').map(m => m.content);
    expect(told.slice(2).every(text => /already made this exact call twice/.test(text))).toBe(true);
  });

  it('can repeat a call after doing something else in between', async () => {
    const { deps, ran } = script([read('c1'), read('c2', 'b.ts'), read('c3'), read('c4', 'b.ts'), read('c5'), reply({ content: 'Done.' })]);
    await runAgent(user, deps);
    expect(ran).toHaveLength(5);
  });

  it('stops after a run of failures, and says so', async () => {
    const failing: ToolResult = { ok: false, text: 'No such file', display: { kind: 'error' } };
    const { deps, ran, asked } = script(Array.from({ length: 12 }, (_, i) => read(`c${i}`, `f${i}.ts`)), { read_file: failing });
    const outcome = await runAgent(user, deps);
    expect(ran).toHaveLength(5);
    expect(asked.at(-1)?.at(-1)?.content).toMatch(/Several calls in a row failed.*Tools do not run now/);
    expect(outcome).toMatchObject({ limited: true, ended: 'errors', note: expect.stringMatching(/kept running into errors/) });
  });

  it('doesn’t count what the person declined, or failures with a success between', async () => {
    const declined: ToolResult = { ok: false, text: 'denied', display: { kind: 'edit', denied: true } };
    const { deps, ran } = script(Array.from({ length: 7 }, (_, i) => reply({ toolCalls: [call(`c${i}`, 'edit_file', { path: `f${i}` })] })).concat(reply({ content: 'Fine.' })), { edit_file: declined });
    const outcome = await runAgent(user, deps);
    expect(ran).toHaveLength(7);
    expect(outcome.limited).toBe(false);
    let n = 0;
    const flaky = script([...Array.from({ length: 10 }, (_, i) => read(`d${i}`, `g${i}.ts`)), reply({ content: 'Done.' })], { read_file: () => (++n % 3 === 0 ? { ok: true, text: 'fine' } : { ok: false, text: 'nope', display: { kind: 'error' } }) });
    expect((await runAgent(user, flaky.deps)).limited).toBe(false);
  });
});

describe('telling how full the memory is', () => {
  it('estimates before each question, and uses the provider’s own count after a reply', async () => {
    const seen: [number, boolean][] = [];
    const { deps } = script([
      reply({ toolCalls: [call('c1', 'list_directory', {})], usage: { input: 1200, output: 30 } }),
      reply({ content: 'Done.' }),
    ]);
    await runAgent(user, { ...deps, onContext: (tokens, exact) => seen.push([tokens, exact]) });
    expect(seen[0][1]).toBe(false);
    expect(seen[0][0]).toBeGreaterThan(0);
    expect(seen[1]).toEqual([1230, true]);
    expect(seen[2][1]).toBe(false);
    expect(seen[2][0]).toBeGreaterThan(seen[0][0]);
  });

  it('counts messages and tool calls', () => {
    expect(estimateTokens([{ role: 'user', content: 'x'.repeat(350) }])).toBe(106);
    expect(estimateTokens([{ role: 'assistant', content: '', tool_calls: [{ id: '1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }] }])).toBeGreaterThan(6);
  });
});

describe('reading tools in one reply', () => {
  it('start together, are answered in the order asked, and a change waits for them', async () => {
    const log: string[] = [];
    const releases: (() => void)[] = [];
    const { deps, asked } = script([
      reply({ toolCalls: [call('a', 'read_file', { path: 'a.js' }), call('b', 'search_text', { pattern: 'x' }), call('c', 'edit_file', { path: 'a.js', old_string: 'x', new_string: 'y' }), call('d', 'read_file', { path: 'b.js' })], finish: 'tool_calls' }),
      reply({ content: 'Done.' }),
    ]);
    deps.runTool = async (name, args) => {
      log.push(`start ${name} ${String(args.path ?? args.pattern)}`);
      if (name === 'read_file' || name === 'search_text') await new Promise<void>(resolve => releases.push(resolve));
      log.push(`end ${name}`);
      return { ok: true, text: `${name} ok`, display: { kind: 'list', entries: 1 } };
    };
    const running = runAgent(user, deps);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(log).toEqual(['start read_file a.js', 'start search_text x']); // both reads in flight, the edit not yet
    releases.forEach(release => release());
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(log.slice(2)).toEqual(['end read_file', 'end search_text', 'start edit_file a.js', 'end edit_file', 'start read_file b.js']);
    releases.forEach(release => release());
    await running;
    const second = asked[1].filter(m => m.role === 'tool');
    expect(second.map(m => m.tool_call_id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('give every call an answer when the person stops in the middle', async () => {
    const { deps, controller } = script([reply({ toolCalls: [call('a', 'read_file', { path: 'a.js' }), call('b', 'read_file', { path: 'b.js' })], finish: 'tool_calls' })]);
    deps.runTool = async () => {
      controller.abort();
      return { ok: true, text: 'late', display: { kind: 'list', entries: 1 } };
    };
    const outcome = await runAgent(user, deps);
    expect(outcome.stopped).toBe(true);
    expect(outcome.steps.map(step => step.status)).toEqual(['stopped', 'stopped']);
  });
});
