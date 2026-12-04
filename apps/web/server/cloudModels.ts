import { levelsFor, type Effort, type ThinkingSpec } from '../shared/thinking.js';
import { config, features } from './env.js';
import { freeModelId, servedIn } from './regions.js';
import { MILLI } from './credits.js';

/**
 * Cloud models (OpenRouter ids). Prices are USD per 1M tokens, used to
 * reserve credits up front; the actual charge uses OpenRouter's reported
 * cost for the request. 1 credit = $0.005 of model cost (2× markup).
 * Edit here to add models or change pricing; clients fetch /api/models.
 */

export const CREDIT_USD = 0.005;

/**
 * `frontier`: the most capable models, shown locked behind the paywall until
 * the person has credits. `everyday`: quick and cheap, including the free one.
 */
export type ModelTier = 'frontier' | 'everyday';

export interface CloudModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  tier: ModelTier;
  /** Can run Code mode: reliable tool use, and strong enough at code to be worth the credits. */
  agent: boolean;
  /** Only for the free model: a small, capped Code mode (a few steps a reply, a daily step allowance, no helpers). */
  agentLight?: boolean;
  /** When the model came out (ISO date), so the picker can mark new ones. */
  released: string;
  usdIn: number;
  usdOut: number;
  /** How the model does thinking (see shared/thinking.ts); null when it has no thinking controls. */
  thinking: ThinkingSpec | null;
  /** Reads images (OpenRouter's input_modalities include "image"). */
  vision: boolean;
  maxOutput: number;
}

// Listed in the order people see them, checked against OpenRouter on 4 Dec 2026. Every id must exist there
// (server/__tests__/cloudModels.test.ts checks the shape, not the ids). Prices: a closed model's list price;
// a model many hosts serve (the open ones) at about the median host's price, never the cheapest, because
// these figures reserve credits before a reply and tell people what a message costs. Too low a figure would
// have Quo covering the difference.
const CATALOG: CloudModel[] = [
  { id: 'openai/gpt-6-luna', name: 'GPT-6 Luna', provider: 'OpenAI', description: 'Fast and capable for everyday questions.', agent: false, agentLight: true, tier: 'everyday', released: '2026-09-22', usdIn: 0.1, usdOut: 0.5, thinking: { mandatory: false, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: 'effort', defaultOn: true, default: 'medium' }, vision: true, maxOutput: 4096 },

  // Frontier
  { id: 'anthropic/claude-fable-5.2', name: 'Claude Fable 5.2', provider: 'Anthropic', description: 'Frontier intelligence for the hardest problems.', agent: true, tier: 'frontier', released: '2026-11-09', usdIn: 8, usdOut: 40, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'openai/gpt-6.2-astra', name: 'GPT-6.2 Astra', provider: 'OpenAI', description: 'OpenAI’s frontier model.', agent: true, tier: 'frontier', released: '2026-11-17', usdIn: 8, usdOut: 40, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'medium' }, vision: true, maxOutput: 8192 },
  { id: 'google/gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'Google', description: 'Google’s strongest model, for long, hard work in code, security and research.', agent: true, tier: 'frontier', released: '2026-11-10', usdIn: 4, usdOut: 20, thinking: { mandatory: true, efforts: ['low', 'medium', 'high'], off: false, defaultOn: true, default: 'medium' }, vision: true, maxOutput: 8192 },
  { id: 'google/gemini-4-argon', name: 'Gemini 4 Argon', provider: 'Google', description: 'Google’s flagship for code, maths and long, multi-step work, faster than Carbon.', agent: true, tier: 'frontier', released: '2026-10-13', usdIn: 4, usdOut: 20, thinking: { mandatory: true, efforts: ['low', 'medium', 'high'], off: false, defaultOn: true, default: 'medium' }, vision: true, maxOutput: 8192 },
  { id: 'anthropic/claude-opus-5.5', name: 'Claude Opus 5.5', provider: 'Anthropic', description: 'Anthropic’s most capable model for deep work.', agent: true, tier: 'frontier', released: '2026-09-22', usdIn: 4, usdOut: 20, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'openai/gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'OpenAI', description: 'Strong all-round reasoning and writing.', agent: true, tier: 'frontier', released: '2026-11-17', usdIn: 2, usdOut: 10, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'medium' }, vision: true, maxOutput: 8192 },
  { id: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5', provider: 'Anthropic', description: 'Excellent writing, analysis and code.', agent: true, tier: 'frontier', released: '2026-09-28', usdIn: 2, usdOut: 10, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'x-ai/grok-4.7', name: 'Grok 4.7', provider: 'xAI', description: 'Sharp, direct reasoning with a very long memory.', agent: true, tier: 'frontier', released: '2026-09-21', usdIn: 2.2, usdOut: 6.6, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh'], off: false, defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'qwen/qwen4-max', name: 'Qwen4 Max', provider: 'Qwen', description: 'Alibaba’s flagship, strong at code and languages.', agent: true, tier: 'frontier', released: '2026-11-16', usdIn: 1.425, usdOut: 4.275, thinking: { mandatory: false, efforts: ['low', 'high', 'xhigh'], off: 'effort', defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'z-ai/glm-5.4', name: 'GLM 5.4', provider: 'Z.ai', description: 'Z.ai’s flagship for long, multi-step tasks and code, and the first that reads images.', agent: true, tier: 'frontier', released: '2026-12-02', usdIn: 1.4, usdOut: 4.4, thinking: { mandatory: true, efforts: ['low', 'high', 'max'], off: false, defaultOn: true, default: 'max' }, vision: true, maxOutput: 8192 },
  { id: 'minimax/minimax-m4', name: 'MiniMax M4', provider: 'MiniMax', description: 'Open model built for long agent work and code, at a low price.', agent: true, tier: 'frontier', released: '2026-12-03', usdIn: 0.8, usdOut: 3.1, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'max' }, vision: true, maxOutput: 8192 },
  { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', provider: 'Moonshot', description: 'Open model with long, careful answers.', agent: true, tier: 'frontier', released: '2026-10-23', usdIn: 2, usdOut: 10, thinking: { mandatory: false, efforts: ['low', 'high', 'max'], off: 'effort', defaultOn: true, default: 'max' }, vision: true, maxOutput: 8192 },
  { id: 'mistralai/mistral-large-4-0', name: 'Mistral Large 4', provider: 'Mistral', description: 'Mistral’s flagship: precise, multilingual and good value.', agent: true, tier: 'frontier', released: '2026-10-06', usdIn: 0.7, usdOut: 2.1, thinking: { mandatory: false, efforts: ['high'], off: 'effort', defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'deepseek/deepseek-v4-pro-0813', name: 'DeepSeek V4 Pro', provider: 'DeepSeek', description: 'Open model with top-tier reasoning and code, at a fraction of the price.', agent: true, tier: 'frontier', released: '2026-08-12', usdIn: 0.96, usdOut: 3.2, thinking: { mandatory: false, efforts: ['low', 'high', 'max'], off: 'effort', defaultOn: true, default: 'high' }, vision: false, maxOutput: 8192 },

  // Everyday
  { id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5', provider: 'Anthropic', description: 'Quick, thoughtful replies at a very low cost.', agent: true, tier: 'everyday', released: '2026-10-07', usdIn: 0.1, usdOut: 0.5, thinking: { mandatory: false, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: 'effort', defaultOn: true, default: 'medium' }, vision: true, maxOutput: 8192 },
  { id: 'google/gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', provider: 'Google', description: 'Fast, multilingual and great value.', agent: true, tier: 'everyday', released: '2026-11-12', usdIn: 1.5, usdOut: 7.5, thinking: { mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh'], off: false, defaultOn: true, default: 'medium' }, vision: true, maxOutput: 8192 },
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', provider: 'DeepSeek', description: 'Open model, quick and very low cost.', agent: true, tier: 'everyday', released: '2026-09-10', usdIn: 0.3, usdOut: 1.2, thinking: { mandatory: false, efforts: ['low', 'high', 'max'], off: 'effort', defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  // Also the free model where the free model's maker doesn't serve (server/regions.ts), so it has the free model's small Code mode.
  { id: 'qwen/qwen4-35b-a3b', name: 'Qwen4 35B', provider: 'Qwen', description: 'Open model, quick, strong at code and languages.', agent: false, agentLight: true, tier: 'everyday', released: '2026-12-04', usdIn: 0.06, usdOut: 0.36, thinking: { mandatory: false, efforts: ['low', 'high', 'xhigh'], off: 'effort', defaultOn: true, default: 'high' }, vision: true, maxOutput: 8192 },
  { id: 'google/gemma-4-31b-it', name: 'Gemma 4 31B', provider: 'Google', description: 'Open model, light and efficient.', agent: false, tier: 'everyday', released: '2026-04-02', usdIn: 0.2, usdOut: 0.4, thinking: { mandatory: false, efforts: [], off: 'enabled', defaultOn: false }, vision: true, maxOutput: 8192 },
];

export function cloudModels(): CloudModel[] {
  if (CATALOG.some(model => model.id === config.defaultCloudModel)) return CATALOG;
  // A default chosen via DEFAULT_CLOUD_MODEL that isn't listed above.
  return [{ id: config.defaultCloudModel, name: config.defaultCloudModel.split('/').pop()!, provider: config.defaultCloudModel.split('/')[0], description: 'Free to use every day.', agent: false, tier: 'everyday', released: '2026-01-01', usdIn: 0.5, usdOut: 2, thinking: null, vision: false, maxOutput: 4096 }, ...CATALOG];
}

export function getCloudModel(id: string): CloudModel | undefined {
  return cloudModels().find(model => model.id === id);
}

/** Whether this is the free model for a request from this country (null: not known). */
export const isFreeModel = (model: CloudModel, country: string | null) => model.id === freeModelId(country);

/** The free model is held to a low thinking effort: its reasoning tokens are paid for by Quo. */
export const thinkingCap = (model: CloudModel, country: string | null): Effort | undefined => (isFreeModel(model, country) ? 'low' : undefined);

/** Millicredits for a token count at catalog prices. */
export function estimateCost(model: CloudModel, inputTokens: number, outputTokens: number): number {
  const usd = (inputTokens * model.usdIn + outputTokens * model.usdOut) / 1e6;
  return Math.ceil((usd / CREDIT_USD) * MILLI);
}

/** Millicredits for an actual USD cost reported by OpenRouter. */
export const costToMillicredits = (usd: number) => Math.ceil((usd / CREDIT_USD) * MILLI);

/** What clients see: no internal prices, just what a typical message costs. Only the models offered in their country. */
export function publicCatalog(country: string | null) {
  // Everything is listed so people can see what's coming; paid models answer
  // with `setup_required` until accounts exist (see chat.ts).
  const available = features.cloud ? cloudModels().filter(model => servedIn(model.id, country)) : [];
  const isFree = (model: CloudModel) => isFreeModel(model, country);
  return {
    defaultModel: freeModelId(country),
    models: available.map(model => ({
      id: model.id,
      name: model.name,
      provider: model.provider,
      description: model.description,
      free: isFree(model),
      tier: model.tier,
      agent: model.agent,
      agentLight: Boolean(model.agentLight) && isFree(model),
      released: model.released,
      // The levels this model really has (Off only where it can be off), and the old yes-or-no for older apps.
      thinking: levelsFor(model.thinking, thinkingCap(model, country)),
      supportsThinking: levelsFor(model.thinking, thinkingCap(model, country)).length > 0,
      vision: model.vision,
      // A typical message: ~1,500 tokens in (with history), ~500 out.
      // Two decimals: the cheapest models cost a few hundredths of a credit.
      creditsPerMessage: Math.round(estimateCost(model, 1500, 500) / 10) / 100,
    })),
  };
}
