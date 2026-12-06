import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatRequest } from '../../providers/wire';

// What Code mode sends a model reached with the person's own key or sign-in: the Thinking choice only to Claude Agent.
const sent: ChatRequest[] = [];
vi.mock('../../providers/chat', () => ({
  chatWithProvider: async (_provider: unknown, request: ChatRequest) => {
    sent.push(request);
    return { content: 'done', toolCalls: [], finish: 'stop' };
  },
}));

const { askOwnAgentModel } = await import('../own');
const { CLAUDE_AGENT } = await import('../../providers/claudeAgent');
const ANTHROPIC = { id: 'anthropic', name: 'Anthropic', protocol: 'anthropic' as const, baseUrl: 'https://api.anthropic.com/v1', usage: true };
const model = (provider: string) => ({ id: `${provider}:m`, provider, apiModel: 'claude-opus-5-5', name: 'Opus', agent: true, thinking: ['auto' as const, 'low' as const, 'high' as const, 'max' as const] });
const ask = (provider: typeof CLAUDE_AGENT, effort?: string, role?: 'explore' | 'worker' | 'summarize') =>
  askOwnAgentModel(provider, model(provider.id), [{ role: 'user', content: 'Fix the test' }], { tools: ['read_file'], project: 'p', platform: 'linux', signal: new AbortController().signal, onText: () => {}, effort: effort as never, ...(role ? { role } : {}) });

describe('the Thinking choice in Code mode', () => {
  beforeEach(() => void sent.splice(0));

  it('goes to Claude Agent as the person chose it, for the work and for helpers', async () => {
    await ask(CLAUDE_AGENT, 'max');
    await ask(CLAUDE_AGENT, 'low', 'explore');
    expect(sent.map(r => r.effort)).toEqual(['max', 'low']);
  });

  it('is left out of the summary of a long session, of a level the model lacks, and of every other provider', async () => {
    await ask(CLAUDE_AGENT, 'max', 'summarize');
    await ask(CLAUDE_AGENT, 'xhigh');
    await ask(ANTHROPIC, 'high');
    await ask(CLAUDE_AGENT);
    expect(sent.map(r => r.effort)).toEqual([undefined, undefined, undefined, undefined]);
  });
});
