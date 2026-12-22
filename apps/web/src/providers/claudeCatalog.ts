import { useSyncExternalStore } from 'react';
import { claudeBridge, type ClaudeModel, type ClaudeModelList, type ClaudeStatus } from '../native';
import { CLAUDE_AGENT, claudeModels, claudeStatus, isFamily, listedModel } from './claudeAgent';
import { addOwnModel, ownModelFrom, ownModels, type OwnModel, type OwnModelDetails } from './ownModels';

/**
 * The models Claude Code offers this person (Claude Agent), kept on this device so the model menu can list them without
 * starting Claude Code: the newest of each family, and the specific versions they can use. It keeps itself up to date for
 * someone who uses Claude Agent, so a new model shows in the menu without a visit to the settings: Quo asks again when
 * it or Claude Code was updated, and after some hours, as the app starts and as the menu opens. Someone who has Claude
 * Code but never used it here is asked first (ui/ClaudeAgentStart.tsx): until then Quo doesn't start it.
 */

interface Saved {
  models: ClaudeModel[];
  at: number;
  /** The Quo, the copy of Claude Code and the sign-in the list comes from. */
  app?: string;
  program?: string | null;
  login?: string;
  /** When every version was asked about (the person opened that list). */
  allAt?: number;
}

const KEY = 'quo.claudeModels';
const HOUR = 3_600_000;
const STALE = 6 * HOUR;
/** After a check that a lost connection cut short, the next is no sooner than this. */
const RETRY = HOUR / 6;
/** Claude Code tries each older version with a one-word message, so they are asked about rarely. */
const ALL_STALE = 7 * 24 * HOUR;

function read(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    const models = (Array.isArray(saved?.models) ? saved.models : []).filter((m): m is ClaudeModel => typeof m?.id === 'string' && typeof m.name === 'string');
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    return { models, at: typeof saved?.at === 'number' ? saved.at : 0, app: text(saved?.app), program: text(saved?.program), login: text(saved?.login), allAt: typeof saved?.allAt === 'number' ? saved.allAt : 0 };
  } catch {
    return { models: [], at: 0 };
  }
}

let saved: Saved | null = null;
const listeners = new Set<() => void>();
const current = (): Saved => (saved ??= read());
const models = (): ClaudeModel[] => current().models;
const appVersion = () => (typeof window === 'undefined' ? undefined : window.quoDesktop?.version);

function save(next: Saved): void {
  saved = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private mode: it just won't survive a reload.
  }
  listeners.forEach(listener => listener());
  applyToUsed(next.models);
}

const detailsOf = (model: ClaudeModel): OwnModelDetails => {
  const listed = listedModel(model);
  return { name: listed.name, contextTokens: listed.contextTokens, thinking: listed.thinking ?? [], thinkingHints: listed.thinkingHints ?? {}, thinkingDefault: listed.thinkingDefault ?? null };
};

/** Models already in use get what Claude Code says now: the exact model a short name stands for, its window, and what it offers for Thinking. */
function applyToUsed(list: ClaudeModel[]): void {
  for (const model of list) if (ownModels().some(own => own.provider === CLAUDE_AGENT.id && own.apiModel === model.id)) addOwnModel(CLAUDE_AGENT, model.id, detailsOf(model));
}

/** A listed model, chosen: kept with the person's models. */
export const pickClaudeModel = (model: ClaudeModel): OwnModel => addOwnModel(CLAUDE_AGENT, model.id, { ...detailsOf(model), agent: true });
/** The newest models as ones to choose from elsewhere (the helpers' model), chosen before or not. */
export const claudeChoices = (list: ClaudeModel[]): OwnModel[] => list.filter(isFamily).map(model => ownModelFrom(CLAUDE_AGENT, model.id, { ...detailsOf(model), agent: true }));

/** What was found, with the versions known before that it says nothing about: an older one is asked about only now and then. */
const merged = (found: Pick<ClaudeModelList, 'models' | 'refused'>, before: ClaudeModel[]): ClaudeModel[] => {
  const rows = found.models.filter(model => !model.pinned);
  const versions = [...found.models, ...before.filter(model => !found.models.some(listed => listed.id === model.id) && !found.refused.includes(model.id))].filter(model => model.pinned);
  // The families in Claude Code's order, each from its newest version down.
  const families = rows.filter(isFamily).map(row => row.id);
  const place = (model: ClaudeModel) => {
    const at = families.findIndex(family => model.id.startsWith(`claude-${family}-`));
    return at < 0 ? families.length : at;
  };
  return [...rows, ...versions.sort((a, b) => place(a) - place(b) || b.id.localeCompare(a.id, 'en', { numeric: true }))];
};

function take(status: ClaudeStatus, found: ClaudeModelList): void {
  const before = current();
  const login = `${status.kind ?? ''}|${status.plan ?? ''}`;
  // Another sign-in may use other models: nothing known before holds for it.
  const same = before.login === undefined || before.login === login;
  const unchanged = same && before.app === appVersion() && before.program === (status.program ?? undefined);
  save({ models: merged(found, same ? before.models : []), at: found.complete ? Date.now() : Date.now() - STALE + RETRY, app: appVersion(), program: status.program ?? undefined, login, allAt: unchanged ? before.allAt : 0 });
}

/**
 * The exact model behind a model the person added, when its name doesn't say it: what a Claude Agent short name stands
 * for now ("claude-sonnet-5-6" for "sonnet"), or a provider's own id. Null when the name already is the id.
 */
export function exactModel(model: { name: string; apiModel: string }, offered: ClaudeModel[] = []): string | null {
  const id = offered.find(listed => listed.id === model.apiModel)?.resolved ?? model.apiModel;
  return id && id !== model.name ? id : null;
}

/** What to ask Claude Code for: the newest model of the family by its own name, where this Claude Code still means an older one by the short name. */
export const runsAs = (apiModel: string): string => models().find(model => model.id === apiModel)?.runs ?? apiModel;

export function useClaudeModels(): ClaudeModel[] {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, models, models);
}

/**
 * Asks Claude Code again. `onStatus` gets the sign-in at once; when something is still being asked (a newer model than
 * its short names stand for), the promise settles after that. `again`: the person pressed for another look.
 */
export async function refreshClaudeModels(onStatus: (status: ClaudeStatus) => void = () => {}, again = false): Promise<ClaudeStatus> {
  if (again && current().allAt) save({ ...current(), allAt: 0 });
  const found = await claudeStatus(true, undefined, again);
  const usable = Boolean(found.signedIn && !found.problem && found.models);
  // A list already known stays as it is until the check is done, rather than going back to the older models meanwhile.
  if (usable && (!found.checking || !models().length)) take(found, { models: found.models!, refused: found.refused ?? [], complete: !found.checking });
  onStatus(found);
  if (!usable || !found.checking) return found;
  const list = await claudeModels().catch(() => null);
  if (list) take(found, list);
  return { ...found, checking: false, ...(list ? { models: list.models } : {}) };
}

let refreshing: Promise<unknown> | null = null;
/** The last time it asked by itself: not again within RETRY, whatever came of it (signed out, no connection), unless Claude Code changed. */
let tried: { at: number; program?: string | null } | null = null;
let applied = false;

/** Whether the list may miss something: Quo or Claude Code was updated since, hours passed, or it lacks what this Quo shows. */
function outdated(program: string | null | undefined): boolean {
  const list = current();
  return Date.now() - list.at >= STALE || list.app !== appVersion() || (program !== undefined && list.program !== (program ?? undefined))
    || list.models.some(model => model.thinking === undefined || (!model.pinned && model.resolved === undefined && model.id !== 'default'));
}

/**
 * Asks again when the list may miss something, for someone who uses Claude Agent. Called as the app starts and as the
 * model menu opens; looking whether Claude Code was updated doesn't start it.
 */
export function refreshClaudeModelsIfOld(known?: ClaudeStatus): Promise<unknown> {
  // What the saved list says reaches the models in use at once (an app update can change how it is shown).
  if (!applied) {
    applied = true;
    applyToUsed(models());
  }
  if (!claudeBridge() || (!models().length && !ownModels().some(model => model.provider === CLAUDE_AGENT.id))) return Promise.resolve();
  refreshing ??= (async () => {
    const status = known ?? await claudeStatus(false);
    if (!status.installed || !outdated(status.program) || (tried && tried.program === status.program && Date.now() - tried.at < RETRY)) return;
    tried = { at: Date.now(), program: status.program };
    await refreshClaudeModels();
  })().catch(() => {}).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

let asking: Promise<void> | null = null;
/** Every version Quo knows, for someone who opens that list. */
export function loadClaudeVersions(): Promise<void> {
  if (!claudeBridge() || Date.now() - (current().allAt ?? 0) < ALL_STALE) return Promise.resolve();
  asking ??= claudeModels(true).then(list => {
    if (list) save({ ...current(), models: merged(list, models()), ...(list.complete ? { allAt: Date.now() } : {}) });
  }).finally(() => {
    asking = null;
  });
  return asking;
}
