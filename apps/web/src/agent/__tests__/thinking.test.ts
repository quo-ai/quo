import { describe, expect, it, vi } from 'vitest';
import type { ChatRequest, Streamed } from '../../providers/wire';

// Code mode shows what the model thinks as it works: every route hands its thinking on with its words.
vi.mock('../../providers/chat', () => ({
  chatWithProvider: async (_provider: unknown, _request: ChatRequest, onUpdate: (partial: Streamed) => void) => {
    onUpdate({ content: '', reasoning: '**Checking the tests**' });
    onUpdate({ content: 'Reading the test.', reasoning: '**Checking the tests**\n\nThe failure is in parse.' });
    return { content: 'Reading the test.', reasoning: '**Checking the tests**\n\nThe failure is in parse.', toolCalls: [], finish: 'stop' };
  },
}));

const sse = (blocks: [string, unknown][]) =>
  new Response(new ReadableStream({ start(controller) {
    for (const [event, data] of blocks) controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    controller.close();
  } }));
vi.mock('../../cloud/api', () => ({
  ApiError: class extends Error {},
  connectionCut: () => new Error('cut'),
  apiFetch: async () => sse([['delta', { r: 'Looking at ' }], ['delta', { r: 'the code.', c: 'Let me read it.' }], ['tool_calls', { calls: [{ id: 'a', name: 'read_file', arguments: '{"path":"a.ts"}' }], finish: 'tool_calls' }], ['done', { charged: 0.1, balance: 5 }]]),
}));

const { askOwnAgentModel } = await import('../own');
const { askAgentModel } = await import('../stream');
const { CLAUDE_AGENT } = await import('../../providers/claudeAgent');

describe('thinking in Code mode', () => {
  it('comes with the words from a model reached with the person’s own key or Claude Agent', async () => {
    const seen: [string, string | undefined][] = [];
    const model = { id: 'claude-agent:m', provider: CLAUDE_AGENT.id, apiModel: 'opus', name: 'Opus', agent: true };
    const reply = await askOwnAgentModel(CLAUDE_AGENT, model, [{ role: 'user', content: 'Fix it' }], { tools: ['read_file'], project: 'p', platform: 'linux', signal: new AbortController().signal, onText: (text, reasoning) => seen.push([text, reasoning]) });
    expect(seen.at(-1)).toEqual(['Reading the test.', '**Checking the tests**\n\nThe failure is in parse.']);
    expect(reply.reasoning).toBe('**Checking the tests**\n\nThe failure is in parse.');
  });

  it('comes with the words from Quo’s cloud models', async () => {
    const seen: [string, string | undefined][] = [];
    const reply = await askAgentModel('m', [{ role: 'user', content: 'Fix it' }], { tools: ['read_file'], project: 'p', platform: 'linux', signal: new AbortController().signal, onText: (text, reasoning) => seen.push([text, reasoning]) });
    expect(seen).toEqual([['', 'Looking at '], ['Let me read it.', 'Looking at the code.']]);
    expect(reply).toMatchObject({ content: 'Let me read it.', reasoning: 'Looking at the code.', toolCalls: [{ name: 'read_file' }] });
  });
});
