import { listProviderModels, type ListedModel } from './listing';
import { addOwnModel, getOwnModel, ownModels, type OwnModel, type OwnModelDetails } from './ownModels';
import type { ProviderInfo } from './registry';

/**
 * What a provider's model list says about a model, kept with the person's saved models: its window, the most it writes
 * in one reply, and the thinking it takes. A model saved before Quo read these has none of them, so the first time one
 * is used its provider is asked for its list once (the same request as opening the provider's page makes) and every
 * saved model of that provider learns its own. Asked once on this device for each provider: a list that can't be had
 * (offline, a server with no list) leaves the models as they were, and the next start tries again.
 */

const VERSION = 1;
const KEY = 'quo.ownDetails';
const WAIT_MS = 4000;

/** What a listed model says, as addOwnModel takes it. */
export const detailsOf = (listed: ListedModel): OwnModelDetails => ({
  contextTokens: listed.contextTokens,
  thinking: listed.thinking,
  thinkingHints: listed.thinkingHints,
  thinkingDefault: listed.thinkingDefault,
  maxOutput: listed.maxOutput,
  reasoning: listed.reasoning,
  adaptive: listed.adaptive,
});

/** The providers whose list says more than names: only these are asked. */
const saysMore = (provider: ProviderInfo): boolean => provider.protocol === 'anthropic' || provider.id === 'openrouter';

function learned(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

const asking = new Map<string, Promise<void>>();

async function learn(provider: ProviderInfo, list: typeof listProviderModels): Promise<void> {
  const listed = await list(provider);
  if (!listed.length) return;
  for (const model of ownModels().filter(saved => saved.provider === provider.id)) {
    const now = listed.find(entry => entry.id === model.apiModel);
    if (now) addOwnModel(provider, model.apiModel, detailsOf(now));
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...learned(), [provider.id]: VERSION }));
  } catch {
    // Storage full or blocked: it is asked again next time.
  }
}

/**
 * The model as it is saved now, after its provider's list has been read if it never was. Waits a few seconds at most:
 * a slow or failed list never holds up a reply.
 */
export async function withDetails(provider: ProviderInfo, model: OwnModel, list: typeof listProviderModels = listProviderModels): Promise<OwnModel> {
  if (saysMore(provider) && learned()[provider.id] !== VERSION) {
    let request = asking.get(provider.id);
    if (!request) {
      request = learn(provider, list).catch(() => {});
      asking.set(provider.id, request);
    }
    await Promise.race([request, new Promise<void>(resolve => setTimeout(resolve, WAIT_MS))]);
  }
  return getOwnModel(model.id) ?? model;
}

/** For tests. */
export function resetDetails(): void {
  asking.clear();
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
