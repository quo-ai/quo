import { describe, expect, it } from 'vitest';
import { CONTEXT_CHARS, isTooLong, measuredRatio, runAgent, WINDOW_RESERVE, windowChars, type AgentDeps } from '../loop';
import { fileLists, KEEP, SUMMARY_MARK, originalGoal, previousReport, splitForSummary, transcriptOf, withSummary } from '../summarize';
import type { AgentMessage, StepReply } from '../types';

const call = (id: string, name = 'read_file', args = '{"path":"a.ts"}') => ({ id, type: 'function' as const, function: { name, arguments: args } });
/** A person's message, then `pairs` calls with their results. */
const session = (pairs: number, size = 50): AgentMessage[] => [
  { role: 'user', content: 'Fix the login bug' },
  ...Array.from({ length: pairs }, (_, i): AgentMessage[] => [
    { role: 'assistant', content: i === 0 ? 'Looking.' : '', tool_calls: [call(`c${i}`, 'read_file', `{"path":"f${i}.ts"}`)] },
    { role: 'tool', tool_call_id: `c${i}`, content: `file ${i} `.padEnd(size, 'x') },
  ]).flat(),
];

describe('writing up the middle of a long session', () => {
  const small = { chars: 200, messages: KEEP.messages };

  it('keeps the person’s message and the newest steps, and finds nothing to do for a short session', () => {
    expect(splitForSummary(session(3), small)).toBeNull();
    expect(splitForSummary(session(10))).toBeNull(); // all of it fits in what is kept anyway
    const split = splitForSummary(session(10), small)!;
    expect(split.userIndex).toBe(0);
    expect(split.middle[0].role).toBe('assistant');
    const kept = session(10).slice(split.tailStart);
    expect(kept[0].role).not.toBe('tool'); // a kept result always has its call
    expect(split.tailStart + kept.length).toBe(21);
    expect(kept).toHaveLength(6); // 200 characters: three calls (16 each) with their results (50 each)
  });

  it('keeps the newest steps up to a size, at most so many, and always the newest call with its result', () => {
    const huge = session(12, 50);
    huge[huge.length - 1] = { ...huge[huge.length - 1], content: 'y'.repeat(300_000) } as AgentMessage;
    expect(huge.length - splitForSummary(huge)!.tailStart).toBe(2); // one giant result: only it and its call
    const many = session(40, 50);
    expect(many.length - splitForSummary(many)!.tailStart).toBe(KEEP.messages);
  });

  it('turns the middle into plain text with shortened results, and carries an earlier report forward', () => {
    const messages = session(10, 3000);
    const split = splitForSummary(messages, small)!;
    const text = transcriptOf('Fix the login bug', 'Goal: login. Done: read f0.', split.middle, 10_000);
    expect(text).toMatch(/The person asked: Fix the login bug/);
    expect(text).toMatch(/Progress already written up before these steps:\nGoal: login\. Done: read f0\./);
    expect(text).toMatch(/Agent called read_file \{"path":"f1\.ts"\}/);
    expect(text).toMatch(/Result of read_file: file 1 x+…/);
    expect(text.length).toBeLessThanOrEqual(10_000);
    expect(text).not.toMatch(/x{800}/);
  });

  it('keeps as much of each result as the budget allows, then leaves results out before it cuts any calls', () => {
    const split = splitForSummary(session(30, 3000), small)!;
    const roomy = transcriptOf('Fix it', '', split.middle, 400_000);
    expect(roomy).toMatch(/x{1900}/); // results up to 2,000 characters
    const tight = transcriptOf('Fix it', '', split.middle, 4000);
    expect(tight).not.toMatch(/Result of/);
    expect(tight).toMatch(/Results are left out/);
    expect(tight.match(/Agent called read_file/g)?.length).toBe(split.middle.filter(m => m.role === 'assistant').length);
  });

  it('lists the files the steps changed and read, exactly, with those an earlier report listed', () => {
    const steps: AgentMessage[] = [
      { role: 'assistant', content: '', tool_calls: [call('a', 'read_file', '{"path":"src/a.ts"}'), call('b', 'edit_file', '{"path":"src/b.ts","old":"x","new":"y"}')] },
      { role: 'tool', tool_call_id: 'a', content: 'ok' },
      { role: 'tool', tool_call_id: 'b', content: 'ok' },
      { role: 'assistant', content: '', tool_calls: [call('c', 'read_file', '{"path":"src/b.ts"}'), call('d', 'write_file', '{"path":"docs/c.md","content":"z"}')] },
    ];
    expect(fileLists(steps, 'Goal: x\nFiles changed: old.ts\nFiles read: notes.md')).toBe('Files changed: old.ts, src/b.ts, docs/c.md\nFiles read: notes.md, src/a.ts');
    expect(fileLists([])).toBe('');
  });

  it('replaces the middle with the report inside the person’s message, and replaces its own earlier report next time', () => {
    const messages = session(10);
    const split = splitForSummary(messages, small)!;
    const once = withSummary(messages, split, 'Goal: login.\nDone: read f0-f3.');
    expect(once).toHaveLength(1 + (messages.length - split.tailStart));
    expect(once[0]).toMatchObject({ role: 'user' });
    expect(once[0].content).toBe(`Fix the login bug${SUMMARY_MARK}Goal: login.\nDone: read f0-f3.`);
    expect(originalGoal(once[0].content)).toBe('Fix the login bug');
    expect(previousReport(once[0].content)).toBe('Goal: login.\nDone: read f0-f3.');
    const grown = [...once, ...session(10).slice(1)];
    const again = withSummary(grown, splitForSummary(grown, small)!, 'Newer report\nFiles read: made up.ts', 'Files read: f1.ts');
    expect(again[0].content).toBe(`Fix the login bug${SUMMARY_MARK}Newer report\n\nFiles read: f1.ts`); // the lists come from the calls, not the report
  });

  it('caps a runaway report', () => {
    const messages = session(10);
    expect(withSummary(messages, splitForSummary(messages, small)!, 'z'.repeat(50_000))[0].content.length).toBeLessThan(10_200);
  });
});

describe('the loop and long sessions', () => {
  const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 0, balance: null, ...patch });
  const reads = (n: number) => Array.from({ length: n }, (_, i) => reply({ toolCalls: [{ id: `r${i}`, name: 'read_file', arguments: `{"path":"f${i}.ts"}` }], finish: 'tool_calls' }));
  function run(summarize: AgentDeps['summarize'], replies: StepReply[], contextChars = 6000, extra: { maxMessages?: number; earlier?: AgentMessage[]; result?: string } = {}) {
    const controller = new AbortController();
    const asked: AgentMessage[][] = [];
    const deps: AgentDeps = {
      signal: controller.signal,
      contextChars,
      summarize,
      ...(extra.maxMessages ? { maxMessages: extra.maxMessages } : {}),
      askModel: async messages => (asked.push(messages), replies[asked.length - 1] ?? reply({ content: 'Done.' })),
      runTool: async () => ({ ok: true, text: extra.result ?? 'y'.repeat(900), display: { kind: 'read' } }),
      onUpdate: () => {},
    };
    return { asked, controller, outcome: runAgent([...(extra.earlier ?? []), { role: 'user', content: 'Fix the login bug' }], deps) };
  }

  it('writes the middle up once the conversation nears the window, then goes on from the report', async () => {
    const seen: string[] = [];
    const { asked, outcome } = run(async transcript => (seen.push(transcript), 'Goal: login. Done: read f0-f5.'), [...reads(14), reply({ content: 'Fixed.' })]);
    const result = await outcome;
    expect(result.text).toBe('Fixed.');
    expect(seen.length).toBeGreaterThan(0);
    const afterwards = asked.find(messages => messages[0].content.includes('Progress so far'))!;
    expect(afterwards).toBeDefined();
    expect(afterwards[0].content).toMatch(/^Fix the login bug/);
    expect(afterwards.length).toBeLessThan(asked[asked.length - 1].length + 20);
    expect(result.steps.some(step => step.tool === 'summary' && step.status === 'done')).toBe(true);
    expect(result.steps.find(step => step.tool === 'summary')?.detail).toEqual({ kind: 'note', body: expect.stringMatching(/^Goal: login\. Done: read f0-f5\.\n\nFiles read: f0\.ts, f1\.ts/) });
  });

  it('checks at every step, so the work is written up as soon as it is needed', async () => {
    const at: number[] = [];
    const holder: { asked?: AgentMessage[][] } = {};
    const { asked, outcome } = run(async () => (at.push(holder.asked!.length), 'Read f0-f5.'), [...reads(14), reply({ content: 'Fixed.' })]);
    holder.asked = asked;
    await outcome;
    // 900 characters a read against 80% of 6000: needed from the seventh request on, and written up there.
    expect(at[0]).toBe(6);
  });

  it('falls back to dropping old output when the report fails, and does not hammer the model', async () => {
    let tries = 0;
    const { outcome } = run(async () => { tries++; throw new Error('upstream'); }, [...reads(14), reply({ content: 'Fixed.' })]);
    const result = await outcome;
    expect(result.text).toBe('Fixed.');
    expect(tries).toBeLessThanOrEqual(4);
    expect(result.steps.some(step => step.tool === 'summary' && step.status === 'failed')).toBe(true);
  });

  it('writes the work up before a reply has more messages than the route takes, however short they are', async () => {
    const seen: string[] = [];
    const { asked, outcome } = run(async transcript => (seen.push(transcript), 'Read f0-f9.'), [...reads(35), reply({ content: 'Fixed.' })], 1_000_000, { maxMessages: 30, result: 'ok' });
    const result = await outcome;
    expect(result.text).toBe('Fixed.');
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.max(...asked.map(messages => messages.length))).toBeLessThanOrEqual(30);
  });

  it('drops the oldest of the earlier chat to fit, without writing up a reply that is still short', async () => {
    let called = false;
    const earlier: AgentMessage[] = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` }) as AgentMessage);
    const { asked, outcome } = run(async () => { called = true; return 'x'; }, [...reads(3), reply({ content: 'Fixed.' })], 1_000_000, { maxMessages: 30, earlier, result: 'ok' });
    expect((await outcome).text).toBe('Fixed.');
    expect(called).toBe(false);
    for (const messages of asked) {
      expect(messages.length).toBeLessThanOrEqual(30);
      expect(messages[0].role).toBe('user');
      expect(messages.some(m => m.content === 'Fix the login bug')).toBe(true);
    }
  });

  it('stops and says so when a reply can’t be written up and no longer fits', async () => {
    const { asked, outcome } = run(async () => { throw new Error('upstream'); }, [...reads(35), reply({ content: 'Fixed.' })], 1_000_000, { maxMessages: 30, result: 'ok' });
    const result = await outcome;
    expect(result.limited).toBe(true);
    expect(result.text).toMatch(/too long to send/);
    expect(Math.max(...asked.map(messages => messages.length))).toBeLessThanOrEqual(30);
  });

  it('does nothing for a short session, or without a summariser', async () => {
    let called = false;
    const short = await run(async () => { called = true; return 'x'; }, [...reads(2), reply({ content: 'ok' })], 100_000).outcome;
    expect(called).toBe(false);
    expect(short.steps.every(step => step.tool !== 'summary')).toBe(true);
    const none = await run(undefined, [...reads(14), reply({ content: 'ok' })]).outcome;
    expect(none.steps.every(step => step.tool !== 'summary')).toBe(true);
  });

  it('stops when the person stops while it is writing up', async () => {
    const holder: { abort?: () => void } = {};
    const { controller, outcome } = run(async () => { holder.abort?.(); await new Promise(resolve => setTimeout(resolve, 5)); return 'late'; }, [...reads(14), reply({ content: 'ok' })]);
    holder.abort = () => controller.abort();
    expect((await outcome).stopped).toBe(true);
  });
});

describe('a model whose window is known', () => {
  const size = (messages: AgentMessage[]) => messages.reduce((sum, m) => sum + m.content.length + (m.role === 'assistant' ? (m.tool_calls ?? []).reduce((t, c) => t + c.function.arguments.length, 0) : 0), 0);
  /** `reads` steps that each read `chars` characters, then an answer; the provider counts `perToken` characters to a token. */
  async function work(contextTokens: number, reads: number, chars: number, perToken?: number) {
    let summaries = 0;
    const sent: number[] = [];
    let asked = 0;
    const deps: AgentDeps = {
      signal: new AbortController().signal,
      contextTokens,
      summarize: async () => (summaries++, 'Read the files.'),
      askModel: async messages => {
        sent.push(size(messages));
        const done = ++asked > reads;
        return { content: done ? 'Done.' : '', toolCalls: done ? [] : [{ id: `r${asked}`, name: 'read_file', arguments: `{"path":"f${asked}.ts"}` }], finish: done ? 'stop' : 'tool_calls', charged: 0, balance: null, ...(perToken ? { usage: { input: Math.round(size(messages) / perToken) + 3000, output: 50 } } : {}) };
      },
      runTool: async () => ({ ok: true, text: 'y'.repeat(chars), display: { kind: 'read' } }),
      onUpdate: () => {},
    };
    const outcome = await runAgent([{ role: 'user', content: 'Audit the parser' }], deps);
    return { outcome, summaries, largest: Math.max(...sent), dropped: sent.some((n, i) => i > 0 && n < sent[i - 1]) };
  }

  it('fills most of a 1M window before the work is written up or old output dropped', async () => {
    const { outcome, summaries, largest, dropped } = await work(1_000_000, 30, 40_000);
    expect(outcome.text).toBe('Done.');
    expect(largest).toBeGreaterThan(CONTEXT_CHARS * 2); // the old fixed size summarised at a fraction of this
    expect(summaries).toBe(0);
    expect(dropped).toBe(false);
  });

  it('still writes the work up as a smaller window fills', async () => {
    const { outcome, summaries } = await work(100_000, 12, 30_000);
    expect(outcome.text).toBe('Done.');
    expect(summaries).toBeGreaterThan(0);
  });

  it('measures the window with the provider’s own count: prose at 4.5 characters a token goes further than code', async () => {
    // 100k tokens: about 252k characters at the careful 3 to a token, summarised from about 202k; at 4.5, from about 302k.
    const careful = await work(100_000, 8, 30_000);
    const counted = await work(100_000, 8, 30_000, 4.5);
    expect(careful.summaries).toBeGreaterThan(0);
    expect(counted.summaries).toBe(0);
  });

  it('does not take the system prompt and tools for the conversation: one big read early on is not written up', async () => {
    // A 100k window, 12k tokens of fixed prompt, code at 3.5 to a token: eight small reads, then one of 190k characters.
    // Taken as conversation, the 12k would put the ratio at its floor and the work would be written up at about 168k.
    let summaries = 0;
    let asked = 0;
    const deps: AgentDeps = {
      signal: new AbortController().signal,
      contextTokens: 100_000,
      summarize: async () => (summaries++, 'x'),
      askModel: async messages => {
        const chars = size(messages);
        const done = ++asked > 10;
        return { content: done ? 'Done.' : '', toolCalls: done ? [] : [{ id: `r${asked}`, name: 'read_file', arguments: `{"path":"f${asked}.ts"}` }], finish: done ? 'stop' : 'tool_calls', charged: 0, balance: null, usage: { input: Math.round(chars / 3.5) + 12_000, output: 20 } };
      },
      runTool: async () => ({ ok: true, text: 'y'.repeat(asked === 9 ? 190_000 : 3_000), display: { kind: 'read' } }),
      onUpdate: () => {},
    };
    expect((await runAgent([{ role: 'user', content: 'Read it' }], deps)).text).toBe('Done.');
    expect(summaries).toBe(0);
  });

  it('keeps room for the prompt, the tools and the reply, and never trusts an odd count', () => {
    expect(windowChars(1_000_000)).toBe((1_000_000 - WINDOW_RESERVE) * 3);
    expect(windowChars(8_000)).toBe(20_000);
    expect(measuredRatio(1000, 10)).toBe(4.5);
    expect(measuredRatio(100, 1000)).toBe(2.5);
    expect(measuredRatio(350, 100)).toBe(3.5);
  });
});

describe('when the provider says the request was too long', () => {
  const size = (messages: AgentMessage[]) => messages.reduce((sum, m) => sum + m.content.length, 0);
  /** Reads of 2,000 characters; the request numbered `refuse` (and the next, when `twice`) is refused with `error`. */
  function refused(refuse: number, error: unknown, options: { summarize?: boolean; twice?: boolean } = {}) {
    const sent: number[] = [];
    let summaries = 0;
    const deps: AgentDeps = {
      signal: new AbortController().signal,
      contextChars: 1_000_000,
      ...(options.summarize === false ? {} : { summarize: async () => (summaries++, 'Read the files.') }),
      askModel: async messages => {
        sent.push(size(messages));
        const n = sent.length;
        if (n === refuse || (options.twice && n === refuse + 1)) throw error;
        const done = n > 12;
        return { content: done ? 'Done.' : '', toolCalls: done ? [] : [{ id: `r${n}`, name: 'read_file', arguments: `{"path":"f${n}.ts"}` }], finish: done ? 'stop' : 'tool_calls', charged: 0, balance: null };
      },
      runTool: async () => ({ ok: true, text: 'y'.repeat(2000), display: { kind: 'read' } }),
      onUpdate: () => {},
    };
    return { run: runAgent([{ role: 'user', content: 'Read them all' }], deps), sent, summaries: () => summaries };
  }
  const tooLong = Object.assign(new Error('prompt is too long: 1050000 tokens > 1000000 maximum'), { code: 'invalid_request' });

  it('writes the work up and tries once more', async () => {
    const { run, sent, summaries } = refused(10, tooLong);
    expect((await run).text).toBe('Done.');
    expect(summaries()).toBe(1);
    expect(sent[10]).toBeLessThan(sent[9] * 0.7); // the retry carried the report instead of the steps
  });

  it('without a way to write it up, sends less old output on the retry', async () => {
    const { run, sent } = refused(10, tooLong, { summarize: false });
    expect((await run).text).toBe('Done.');
    expect(sent[10]).toBeLessThanOrEqual(Math.round(sent[9] * 0.7));
  });

  it('ends the reply on a second refusal, or on any other error', async () => {
    await expect(refused(10, tooLong, { twice: true }).run).rejects.toThrow(/too long/);
    const { run, sent } = refused(10, new Error('Rate limited, try again later'));
    await expect(run).rejects.toThrow(/Rate limited/);
    expect(sent).toHaveLength(10);
  });

  it('knows each provider’s way of saying so', () => {
    expect(isTooLong(tooLong)).toBe(true);
    expect(isTooLong(new Error("This model's maximum context length is 128000 tokens."))).toBe(true);
    expect(isTooLong({ code: 'too_long', message: 'This session has got too long. Start a new one.' })).toBe(true);
    expect(isTooLong(new Error('Input exceeds the context window of this model'))).toBe(true);
    expect(isTooLong(new Error('Rate limited'))).toBe(false);
    expect(isTooLong(null)).toBe(false);
  });
});
