import { describe, expect, it } from 'vitest';
import type { Account } from '../../cloud/account';
import type { CloudCatalog, CloudModel } from '../../cloud/catalog';
import type { ModelChoice } from '../../models';
import type { ProviderAccount } from '../../providers/accounts';
import { CLAUDE_AGENT } from '../../providers/claudeAgent';
import type { OwnModel } from '../../providers/ownModels';
import { PROVIDERS } from '../../providers/registry';
import { helperChoice, helperModels, modelAndPlace } from '../helperModel';

// The model that helpers which read run on: only one the person chose, and can use now.
const cloud = (id: string, patch: Partial<CloudModel> = {}): CloudModel => ({ id, name: id, provider: 'Maker', description: '', free: false, tier: 'everyday', agent: true, released: '2026-01-01', supportsThinking: false, creditsPerMessage: 2, ...patch });
const catalog: CloudCatalog = { defaultModel: 'free', models: [cloud('free', { free: true }), cloud('light', { free: true, agent: false, agentLight: true }), cloud('chat-only', { agent: false }), cloud('cheap'), cloud('dear', { creditsPerMessage: 500 })] };
const own = (id: string, provider: string, agent = true) => ({ id, provider, apiModel: id, name: id, agent }) as OwnModel;
const account = (id: string, configured: boolean) => ({ info: id === CLAUDE_AGENT.id ? CLAUDE_AGENT : PROVIDERS.find(provider => provider.id === id)!, configured }) as unknown as ProviderAccount;
const person = { user: { email: 'pat' + '@example.test' }, plan: 'free', credits: 20 } as unknown as Account;
const names = (list: ModelChoice[]) => list.map(choice => choice.model.id);

describe('the model for helpers that read', () => {
  it('is one made for work with tools that the person can use now: paid for, or with a key; never the free one', () => {
    const models = [own('gpt', 'openai'), own('old', 'openai', false), own('claude', 'anthropic'), own('opus', CLAUDE_AGENT.id)];
    const accounts = [account('openai', true), account('anthropic', false), account(CLAUDE_AGENT.id, true)];
    expect(names(helperModels(catalog, models, accounts, person))).toEqual(['cheap', 'gpt', 'opus']);
    expect(names(helperModels(catalog, [], [], null))).toEqual([]);
    expect(names(helperModels(null, models, accounts, person))).toEqual(['gpt', 'opus']);
  });

  it('is the chat’s own when nothing was chosen, the same was, or the choice can’t be used now', () => {
    const cheap: ModelChoice = { kind: 'cloud', model: cloud('cheap') };
    const dear: ModelChoice = { kind: 'cloud', model: cloud('dear') };
    expect(helperChoice(dear, [cheap], '')).toBeNull();
    expect(helperChoice(cheap, [cheap], 'cloud:cheap')).toBeNull();
    expect(helperChoice(dear, [], 'cloud:cheap')).toBeNull();
    expect(helperChoice(dear, [cheap], 'cloud:cheap')).toBe(cheap);
  });

  it('is named with the place it runs', () => {
    expect(modelAndPlace({ kind: 'cloud', model: cloud('Gemini Helium') })).toBe('Gemini Helium in Quo’s cloud');
    expect(modelAndPlace({ kind: 'own', model: own('GPT-6', 'openai'), provider: account('openai', true).info })).toBe('GPT-6 with your OpenAI key');
    expect(modelAndPlace({ kind: 'own', model: own('Sonnet', CLAUDE_AGENT.id), provider: CLAUDE_AGENT })).toBe('Sonnet with your Claude Code login');
  });
});
