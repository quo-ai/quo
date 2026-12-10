import { beforeEach, describe, expect, it, vi } from 'vitest';
import { specFromOpenRouter } from '../../../shared/thinking';
import type { OwnModel } from '../ownModels';
import type { ProviderInfo } from '../registry';
import type { ChatRequest } from '../wire';
import { ANTHROPIC, installLocalStorage } from './helpers';

// A chat with a model reached with the person's own key: the Thinking choice and the output limit, as each provider takes them.
installLocalStorage();
const sent: ChatRequest[] = [];
vi.mock('../chat', () => ({
  chatWithProvider: async (_provider: unknown, request: ChatRequest) => {
    sent.push(request);
    return { content: 'done', reasoning: '', toolCalls: [], finish: 'length', cut: true, usage: null };
  },
}));
const { generateOwn } = await import('../generate');

const OPENROUTER: ProviderInfo = { id: 'openrouter', name: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', usage: true };
const turns = [{ role: 'user' as const, content: 'hi' }];
const opus: OwnModel = { id: 'anthropic:claude-opus-5-5', provider: 'anthropic', apiModel: 'claude-opus-5-5', name: 'Opus', agent: true, contextTokens: 1_000_000, maxOutput: 128_000, thinking: ['auto', 'low', 'high'], adaptive: true };
const flash: OwnModel = { id: 'openrouter:deepseek/flash', provider: 'openrouter', apiModel: 'deepseek/flash', name: 'Flash', agent: true, thinking: ['off', 'quick', 'auto'], reasoning: specFromOpenRouter({ mandatory: false, default_enabled: true, supported_efforts: ['max', 'high', 'low', 'none'], default_effort: 'high' })! };

describe('a chat with the person’s own key', () => {
  beforeEach(() => {
    sent.splice(0);
    // Both providers' lists were read already: nothing is asked of them here.
    localStorage.setItem('quo.ownDetails', JSON.stringify({ anthropic: 1, openrouter: 1 }));
  });

  it('asks Anthropic for a long reply, adaptive thinking, and the effort the person chose', async () => {
    await generateOwn(ANTHROPIC, opus, turns, () => {}, { thinking: 'high' });
    expect(sent[0]).toMatchObject({ maxTokens: 32_000, effort: 'high', adaptive: true });
    expect(sent[0].extra).toBeUndefined();
  });

  it('sends no effort for Auto, nor for a level the model doesn’t list', async () => {
    await generateOwn(ANTHROPIC, opus, turns, () => {}, { thinking: 'auto' });
    await generateOwn(ANTHROPIC, opus, turns, () => {}, { thinking: 'max' });
    await generateOwn(ANTHROPIC, opus, turns, () => {});
    // "auto" goes as the choice it is, and the adapter sends nothing for it (details.test.ts); a level the model lacks never goes.
    expect(sent.map(request => request.effort)).toEqual(['auto', undefined, undefined]);
  });

  it('keeps the old small limit for a model whose provider said nothing', async () => {
    await generateOwn(ANTHROPIC, { ...opus, maxOutput: undefined }, turns, () => {});
    expect(sent[0].maxTokens).toBe(4096);
  });

  it('turns an OpenRouter model’s level into its own reasoning setting, and Auto into nothing', async () => {
    await generateOwn(OPENROUTER, flash, turns, () => {}, { thinking: 'off' });
    await generateOwn(OPENROUTER, flash, turns, () => {}, { thinking: 'quick' });
    await generateOwn(OPENROUTER, flash, turns, () => {}, { thinking: 'auto' });
    await generateOwn(OPENROUTER, flash, turns, () => {}, { thinking: 'deep' });
    expect(sent.map(request => request.extra)).toEqual([{ reasoning: { effort: 'none' } }, { reasoning: { effort: 'low' } }, undefined, undefined]);
    expect(sent.every(request => request.effort === undefined && request.adaptive === undefined)).toBe(true);
  });

  it('says when the reply stopped at the model’s output limit', async () => {
    expect((await generateOwn(ANTHROPIC, opus, turns, () => {})).cut).toBe(true);
  });
});
