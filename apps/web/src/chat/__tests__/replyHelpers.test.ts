import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage, StepReply } from '../../agent/types';
import type { CloudModel } from '../../cloud/catalog';
import type { ModelChoice } from '../../models';
import type { Message } from '../types';

// A Code mode reply with helpers, from the page's side to what the models and the desktop app are asked: which model
// each request goes to and what it carries, whose call each tool call says it is, and what the reply cost in all.

interface Asked { model: string; messages: AgentMessage[]; options: { role?: string; tools: string[]; project: string; instructions?: unknown; helpers?: unknown } }
const state = vi.hoisted(() => ({ asked: [] as unknown[], answer: (() => ({})) as (asked: unknown) => unknown }));
const answered = async (model: string, messages: unknown, options: unknown) => {
  const asked = { model, messages, options };
  state.asked.push(asked);
  return state.answer(asked) as StepReply;
};
vi.mock('../../agent/stream', () => ({ askAgentModel: answered }));
vi.mock('../../agent/own', async original => ({ ...(await original<object>()), askOwnAgentModel: (_provider: unknown, model: { id: string }, messages: unknown, options: unknown) => answered(model.id, messages, options) }));
vi.mock('../../agent/toolServers', () => ({ isToolServerTool: () => false, toolServersFor: async () => [{ name: 'mcp__notes__add', description: '', parameters: {} }], runToolServerTool: async () => ({ ok: true, text: '' }) }));

const { replyWithAgent } = await import('../replies');
const { CodeSession } = await import('../../agent/session');
const { setCodeSettings, DEFAULT_CODE_SETTINGS } = await import('../../codeSettings');
const helperModel = await import('../../agent/helperModel');

const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 2, balance: 90, ...patch });
const call = (id: string, name: string, args: unknown = {}) => ({ id, name, arguments: JSON.stringify(args) });
const cloud = (id: string): Extract<ModelChoice, { kind: 'cloud' }> => ({ kind: 'cloud', model: { id, name: id, provider: 'Maker', free: false, agent: true, creditsPerMessage: 2 } as CloudModel });
const TOOLS = ['list_directory', 'read_file', 'find_files', 'search_text', 'edit_file', 'write_file', 'run_command', 'git_commit', 'web_search', 'fetch_url'];
let calls: { name: string; by: { id: string; helper?: string } }[];

beforeEach(() => {
  state.asked = [];
  calls = [];
  const agent = {
    start: async () => ({ ok: { sessionId: 's1', name: 'app', platform: 'linux', tools: TOOLS, planTools: ['read_file'], instructions: { file: 'AGENTS.md', text: 'Use pnpm.' } } }),
    tool: async (_session: string, name: string, _args: unknown, by: { id: string; helper?: string }) => (calls.push({ name, by }), { ok: { ok: true, text: `${name} ok`, display: name === 'edit_file' ? { kind: 'edit', path: 'a.ts', added: 1, removed: 0 } : { kind: 'read', from: 1, to: 2, total: 2 } } }),
    end: async () => ({ ok: undefined }),
    abort: async () => ({ ok: undefined }),
  };
  (globalThis as { window?: unknown }).window = { quoDesktop: { platform: 'linux', version: '1.9.7', agent } };
});
afterEach(() => {
  setCodeSettings(DEFAULT_CODE_SETTINGS);
  vi.restoreAllMocks();
  delete (globalThis as { window?: unknown }).window;
});

/** Runs one reply: `script` answers each request by who asks ("main", or the helper's role) and how often it has asked. */
async function run(choice: ModelChoice, script: (role: string, turn: number) => StepReply) {
  const turns: Record<string, number> = {};
  state.answer = asked => {
    const role = (asked as Asked).options.role ?? 'main';
    return script(role, (turns[role] = (turns[role] ?? 0) + 1));
  };
  const session = await CodeSession.start({ id: 'p1', name: 'app' });
  let last: Partial<Message> = {};
  const changed = await replyWithAgent(choice as ReturnType<typeof cloud>, session, new AbortController().signal, { prior: [{ id: 'u', role: 'user', content: 'Fix it' }], update: patch => (last = patch), setStatus: () => {}, chatId: 'c1' });
  const asked = state.asked as Asked[];
  return { last, changed, asked, by: (role: string) => asked.filter(one => (one.options.role ?? 'main') === role) };
}

describe('a reply that reaches the step limit', () => {
  const busy = (steps: number) => (_role: string, turn: number) => (turn < steps ? reply({ toolCalls: [call(`c${turn}`, 'read_file', { path: `f${turn}.ts` })] }) : reply({ content: 'Read them. The tests are left.' }));

  it('ends with the model’s own words, and says how to go on', async () => {
    setCodeSettings({ maxSteps: 10 });
    const { last, by } = await run(cloud('big'), busy(10));
    expect(last.content).toBe('Read them. The tests are left.\n\nI stopped after 10 steps, the most for one reply. If something is left, tell me to carry on. You can raise the limit in Settings → Code mode.');
    expect(by('main')).toHaveLength(10);
    expect(by('main').at(-1)!.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^\[This is your last step/) });
    expect(by('main').at(-1)!.options.tools).toEqual(by('main')[0].options.tools); // the start of the prompt stays cached
  });

  it('doesn’t send the person to a setting that changes nothing: the free model’s limit is fixed', async () => {
    const free = cloud('free');
    Object.assign(free.model, { free: true, agent: false, agentLight: true });
    const { last, by } = await run(free, busy(20));
    expect(by('main')).toHaveLength(20);
    expect(last.content).toMatch(/I stopped after 20 steps.*tell me to carry on\.$/);
  });
});

describe('a reply with helpers', () => {
  it('sends each helper to its own rules, tells the desktop app whose call each one is, and counts everything', async () => {
    const { last, changed, by } = await run(cloud('big'), (role, turn) => {
      if (role === 'main') return turn === 1
        ? reply({ toolCalls: [call('r', 'read_file', { path: 'a.ts' }), call('t1', 'task', { description: 'find it', prompt: 'Where is x?' }), call('t2', 'task', { description: 'look it up', prompt: 'Which version?', kind: 'web' }), call('t3', 'task', { description: 'fix it', prompt: 'Fix x.', kind: 'change' })] })
        : reply({ content: 'Fixed.', balance: 80 });
      if (turn > 1) return reply({ content: `${role} report`, balance: 70 });
      return reply({ toolCalls: [call('c', role === 'explore' ? 'search_text' : role === 'research' ? 'web_search' : 'edit_file', { path: 'a.ts' })] });
    });
    expect(by('main')[0].options).toMatchObject({ project: 'app', instructions: { file: 'AGENTS.md' }, helpers: { web: true }, toolServers: [{ name: 'mcp__notes__add' }] });
    expect(by('explore')[0].options).toMatchObject({ project: 'app', instructions: { file: 'AGENTS.md' }, tools: ['list_directory', 'read_file', 'find_files', 'search_text', 'run_command'] });
    expect(by('worker')[0].options.tools).toEqual(['list_directory', 'read_file', 'find_files', 'search_text', 'edit_file', 'write_file', 'run_command']);
    // A helper on the web is told nothing of the project, and none of them gets the person's tool servers or helpers.
    expect(by('research')[0].options).toMatchObject({ project: '', instructions: null, tools: ['web_search', 'fetch_url'] });
    for (const role of ['explore', 'worker', 'research']) for (const one of by(role)) {
      expect(one.options).not.toHaveProperty('toolServers');
      expect(one.options).not.toHaveProperty('helpers');
      expect(one.model).toBe('big');
    }
    const who = (name: string) => calls.find(one => one.name === name)!.by;
    expect(who('read_file').helper).toBeUndefined();
    expect([who('search_text').helper, who('web_search').helper, who('edit_file').helper]).toEqual(['look', 'web', 'change']);
    expect(new Set(calls.map(one => one.by.id)).size).toBe(4);
    expect(changed).toBe(1);
    expect(last).toMatchObject({ content: 'Fixed.', charged: 16 }); // eight requests at 2 credits
    expect(last.steps!.map(step => step.status)).toEqual(['done', 'done', 'done', 'done']);
  });

  it('runs the helpers that read on the model the person chose for them, and one that changes files on the chat’s', async () => {
    const cheap = cloud('cheap');
    vi.spyOn(helperModel, 'helperChoice').mockReturnValue(cheap);
    const { last, asked } = await run(cloud('big'), (role, turn) => {
      if (role === 'main') return turn === 1 ? reply({ toolCalls: [call('t1', 'task', { description: 'find', prompt: 'Where?' }), call('t2', 'task', { description: 'fix', prompt: 'Fix.', kind: 'change' })] }) : reply({ content: 'Done.' });
      return reply({ content: 'report' });
    });
    expect(asked.map(one => [one.options.role ?? 'main', one.model])).toEqual([['main', 'big'], ['explore', 'cheap'], ['worker', 'big'], ['main', 'big']]);
    expect(last.steps!.map(step => step.helper?.model)).toEqual(['cheap in Quo’s cloud', undefined]);
    expect(last.steps![0].title).toBe('Helper done: find (0 steps, on cheap in Quo’s cloud)');
  });

  it('counts the tokens and the credits of helpers when the chat runs with the person’s own key', async () => {
    vi.spyOn(helperModel, 'helperChoice').mockReturnValue(cloud('cheap'));
    const provider = { id: 'openai', name: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', usage: true };
    const mine = { kind: 'own', provider, model: { id: 'mine', provider: 'openai', apiModel: 'mine', name: 'Mine', agent: true, contextTokens: 200_000 } } as unknown as ModelChoice;
    const usage = { input: 1000, output: 100 };
    const { last } = await run(mine, (role, turn) => {
      if (role === 'main') return turn === 1 ? reply({ charged: 0, balance: null, usage, toolCalls: [call('t1', 'task', { description: 'find', prompt: 'Where?' }), call('t2', 'task', { description: 'fix', prompt: 'Fix.', kind: 'change' })] }) : reply({ charged: 0, balance: null, usage, content: 'Done.' });
      return role === 'worker' ? reply({ charged: 0, balance: null, usage, content: 'report' }) : reply({ content: 'report', charged: 3, usage: { input: 9999, output: 9 } });
    });
    expect(last).toMatchObject({ usage: { input: 3000, output: 300 }, charged: 3 });
  });
});
