import { levelsFor, specFromOpenRouter, type ClaudeEffort, type ThinkChoice, type ThinkingSpec } from '../../shared/thinking';
import { listClaudeModels } from './claudeAgent';
import { errorFor } from './errors';
import type { ProviderInfo } from './registry';
import { defaultTransport, type Transport } from './transport';

/** A model a provider offers, as its model list describes it. */
export interface ListedModel {
  id: string;
  name: string;
  contextTokens?: number;
  /** The provider says the model can call tools. Undefined when it doesn't say. */
  tools?: boolean;
  /** The Thinking levels the person can choose for it, and what each means for it, when the provider says (Claude Agent). */
  thinking?: ThinkChoice[];
  thinkingHints?: Partial<Record<ThinkChoice, string>>;
  thinkingDefault?: ThinkChoice | null;
  /** The most it writes in one reply, when the provider says (Anthropic, OpenRouter). */
  maxOutput?: number;
  /** How it does thinking, as OpenRouter describes it: what each level sends (shared/thinking.ts). */
  reasoning?: ThinkingSpec;
  /** Takes Anthropic's adaptive thinking: it decides how much to think, and its thinking can be shown. */
  adaptive?: boolean;
  /** A line about it, and the heading it is listed under, when the provider gives them (Claude Agent). */
  description?: string;
  group?: string;
}

// Models that don't chat: embeddings, speech, images, moderation, and a few retired families.
const NOT_CHAT = /embed|whisper|tts|transcribe|dall-e|image|imagen|veo|moderation|rerank|realtime|audio|davinci|babbage|aqa|guard|vision-preview/i;

interface Entry {
  id?: unknown;
  name?: unknown;
  display_name?: unknown;
  context_length?: unknown;
  supported_parameters?: unknown;
  // OpenRouter: how the model thinks, and the most its main host lets it write.
  reasoning?: unknown;
  top_provider?: { max_completion_tokens?: unknown } | null;
  // Anthropic: the window, the most `max_tokens` may be, whether it is still served, and what it can do.
  max_input_tokens?: unknown;
  max_tokens?: unknown;
  lifecycle?: unknown;
  capabilities?: { effort?: Record<string, { supported?: unknown } | null | undefined> & { supported?: unknown }; thinking?: { types?: { adaptive?: { supported?: unknown } | null } | null } | null } | null;
}

const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined);
const ANTHROPIC_EFFORTS: ClaudeEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
/** What each effort means with the person's own key, where thinking is paid for by the token. */
const ANTHROPIC_HINTS: Partial<Record<ThinkChoice, string>> = {
  auto: 'The model’s own default',
  low: 'The least thinking: fastest and cheapest',
  medium: 'A balance of speed and depth',
  high: 'More thorough, for harder problems',
  xhigh: 'Very thorough: slower, and costs more',
  max: 'The most thinking: slow and dear. For the hardest problems',
};

/** What Anthropic's model list says about a model: its window, its output limit, and the efforts and thinking it takes. */
function anthropicDetails(entry: Entry): Partial<ListedModel> {
  const efforts = entry.capabilities?.effort?.supported === true ? ANTHROPIC_EFFORTS.filter(effort => entry.capabilities?.effort?.[effort]?.supported === true) : [];
  return {
    ...(count(entry.max_input_tokens) ? { contextTokens: count(entry.max_input_tokens) } : {}),
    ...(count(entry.max_tokens) ? { maxOutput: count(entry.max_tokens) } : {}),
    // Auto sends no effort, which leaves the model's own.
    ...(efforts.length ? { thinking: ['auto', ...efforts] as ThinkChoice[], thinkingHints: Object.fromEntries((['auto', ...efforts] as ThinkChoice[]).map(level => [level, ANTHROPIC_HINTS[level]!])), thinkingDefault: 'auto' as const } : {}),
    ...(entry.capabilities?.thinking?.types?.adaptive?.supported === true ? { adaptive: true } : {}),
  };
}

/** What OpenRouter's model list says about a model: its output limit, and its thinking as levels the person can choose. */
function openRouterDetails(entry: Entry): Partial<ListedModel> {
  const spec = specFromOpenRouter(entry.reasoning);
  const levels = levelsFor(spec);
  return {
    ...(count(entry.top_provider?.max_completion_tokens) ? { maxOutput: count(entry.top_provider?.max_completion_tokens) } : {}),
    ...(spec && levels.length ? { reasoning: spec, thinking: levels, thinkingDefault: levels.includes('auto') ? ('auto' as const) : ('off' as const) } : {}),
  };
}

/** The chat models a provider offers to this key. */
export async function listProviderModels(provider: ProviderInfo, transport: Transport = defaultTransport()): Promise<ListedModel[]> {
  if (provider.protocol === 'claude-agent') return listClaudeModels();
  const path = provider.protocol === 'anthropic' ? '/models?limit=1000' : '/models';
  const response = await transport.send(provider, { method: 'GET', path });
  const text = await new Response(response.body).text();
  if (!response.ok) throw errorFor(provider, response.status, text);
  let list: Entry[];
  try {
    const json = JSON.parse(text) as { data?: Entry[]; models?: Entry[] };
    list = json.data ?? json.models ?? [];
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const models: ListedModel[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (typeof entry?.id !== 'string') continue;
    const id = entry.id.replace(/^models\//, '');
    if (!id || seen.has(id) || NOT_CHAT.test(id)) continue;
    // A retired model stays in Anthropic's list as a record: requests naming it fail.
    if (entry.lifecycle === 'retired') continue;
    seen.add(id);
    const name = [entry.display_name, entry.name].find((value): value is string => typeof value === 'string' && value.trim() !== '') ?? id;
    const params = Array.isArray(entry.supported_parameters) ? entry.supported_parameters : null;
    models.push({
      id,
      name: name.trim().replace(/^models\//, ''),
      ...(typeof entry.context_length === 'number' ? { contextTokens: entry.context_length } : {}),
      ...(params ? { tools: params.includes('tools') } : {}),
      ...(provider.protocol === 'anthropic' ? anthropicDetails(entry) : provider.id === 'openrouter' ? openRouterDetails(entry) : {}),
    });
  }
  return models.sort((a, b) => a.name.localeCompare(b.name));
}
