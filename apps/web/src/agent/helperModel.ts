import { useEffect, useSyncExternalStore } from 'react';
import type { Account } from '../cloud/account';
import type { CloudCatalog } from '../cloud/catalog';
import { isUnlocked } from '../cloud/access';
import { codeSettings } from '../codeSettings';
import { choiceKey, type ModelChoice } from '../models';
import type { ProviderAccount } from '../providers/accounts';
import { reachedWith } from '../providers/claudeAgent';
import { claudeChoices, useClaudeModels } from '../providers/claudeCatalog';
import type { OwnModel } from '../providers/ownModels';

/**
 * The model that helpers which look or search run on (agent/subagent.ts), when the person chose one in Settings → Code:
 * reading takes most of a helper's cost and little of a model's skill, so a cheaper one can do it. Helpers that change
 * things always use the chat's model. Only the person ever sets this, because what a helper reads goes to its model's
 * provider; the choice says so where it is made.
 */

/**
 * The models a helper can run on now: made for work with tools, and usable (unlocked, or with a key). Never offline ones:
 * their window is small. `claude`: Claude Agent's newest models, chosen in a chat before or not.
 */
export function helperModels(catalog: CloudCatalog | null, own: OwnModel[], accounts: ProviderAccount[], account: Account | null, claude: OwnModel[] = []): ModelChoice[] {
  return [
    ...(catalog?.models ?? []).filter(model => model.agent && !model.free && isUnlocked(model, account)).map(model => ({ kind: 'cloud' as const, model })),
    ...[...own, ...claude.filter(model => !own.some(listed => listed.id === model.id))].filter(model => model.agent).flatMap(model => {
      const provider = accounts.find(entry => entry.info.id === model.provider);
      return provider && (provider.configured || provider.info.custom) ? [{ kind: 'own' as const, model, provider: provider.info }] : [];
    }),
  ];
}

let usable: ModelChoice[] = [];
const listeners = new Set<() => void>();

/** Keeps the list as the app's models change (App). */
export function useHelperModels(catalog: CloudCatalog | null, own: OwnModel[], accounts: ProviderAccount[], account: Account | null): void {
  const claude = useClaudeModels();
  useEffect(() => {
    usable = helperModels(catalog, own, accounts, account, claudeChoices(claude));
    listeners.forEach(listener => listener());
  }, [catalog, own, accounts, account, claude]);
}

/** The list, for the setting. */
export const useHelperModelList = (): ModelChoice[] =>
  useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => usable);

/** The model the person chose for reading helpers, or null for the chat's own: nothing chosen, the same one, or one that can't be used now. */
export function helperChoice(chat: ModelChoice, models: ModelChoice[] = usable, key: string = codeSettings().helperModel): ModelChoice | null {
  if (!key || key === choiceKey(chat)) return null;
  return models.find(choice => choiceKey(choice) === key) ?? null;
}

/** A model and where it runs: "Gemini Helium in Quo’s cloud", "GPT-6 with your OpenAI key". */
export const modelAndPlace = (choice: ModelChoice): string =>
  `${choice.model.name} ${choice.kind === 'local' ? 'on this device' : choice.kind === 'cloud' ? 'in Quo’s cloud' : `with ${reachedWith(choice.provider.name)}`}`;
