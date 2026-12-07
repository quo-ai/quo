import type { ThinkChoice, ThinkLevel } from '../../shared/thinking';
import type { ModelChoice } from '../models';
import { isClaudeAgent } from '../providers/claudeAgent';

/**
 * Whether the Thinking choice applies in Code mode too. Code mode leaves thinking to the model (Quo's cloud models: the
 * server's choice; own keys: a provider's thinking across tool calls needs keeping that the loop doesn't do), except for
 * Claude Agent: Claude Code keeps its own thinking between tool calls and takes the person's effort as it is.
 */
export const thinkingInCode = (choice: ModelChoice | null): boolean => choice?.kind === 'own' && isClaudeAgent(choice.provider);

/**
 * What the person can choose for Thinking with this model. Quo's cloud models say which levels they really have (some
 * always think, some can be switched off, the efforts differ: shared/thinking.ts); an offline model only thinks or
 * doesn't; a model reached with the person's own key has what its provider reported (Claude Agent: Claude Code's own
 * efforts for that model), or nothing.
 */
export function thinkingLevels(choice: ModelChoice | null): ThinkChoice[] {
  if (!choice) return [];
  if (choice.kind === 'own') return choice.model.thinking ?? [];
  if (choice.kind === 'local') return choice.model.supportsThinking ? ['off', 'deep'] : [];
  // A server from before levels only knew yes and no.
  return choice.model.thinking ?? (choice.model.supportsThinking ? ['off', 'auto'] : []);
}

/**
 * Where a chat starts: Auto where the model thinks for itself, Off where it doesn't or the model is small and on this
 * computer. A Claude Agent model starts on Claude Code's default effort for it.
 */
export function defaultThinking(choice: ModelChoice | null): ThinkChoice {
  if (choice?.kind === 'own') {
    const levels = thinkingLevels(choice);
    const start = choice.model.thinkingDefault;
    return start && levels.includes(start) ? start : levels.includes('auto') ? 'auto' : 'off';
  }
  if (!choice || choice.kind !== 'cloud') return 'off';
  return thinkingLevels(choice).includes('auto') && choice.model.thinking ? 'auto' : 'off';
}

/** What to send the server: the level, or the old yes or no for a server that doesn't know levels (it would read "off" as yes). */
export function wireThinking(choice: ModelChoice, level: ThinkLevel): ThinkLevel | boolean {
  if (choice.kind === 'cloud' && !choice.model.thinking) return level === 'auto' || level === 'deep';
  return level;
}

export const LEVEL_LABEL: Record<ThinkChoice, string> = { off: 'Off', quick: 'Quick', auto: 'Auto', deep: 'Deep', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };

export const levelHint = (level: ThinkChoice, local: boolean): string =>
  level === 'off' ? 'No thinking: the fastest replies'
  : level === 'quick' ? 'Think a little: faster and cheaper'
  : level === 'auto' ? 'The model decides how much to think'
  : local ? 'Reason step by step before answering: slower, for harder questions'
  : 'Think hard: slower and dearer, for difficult problems';

/** The next level in the list, for the /think command. */
export const nextLevel = (levels: ThinkChoice[], current: ThinkChoice): ThinkChoice => levels[(levels.indexOf(current) + 1) % levels.length] ?? levels[0] ?? 'off';

const SAVED_KEY = 'quo.thinking';
const SAVED_MAX = 100;
const keyOf = (choice: ModelChoice) => `${choice.kind}:${choice.kind === 'own' ? `${choice.provider.id}:` : ''}${choice.model.id}`;
const isChoice = (value: unknown): value is ThinkChoice => typeof value === 'string' && Object.hasOwn(LEVEL_LABEL, value);

function readSaved(): Record<string, ThinkChoice> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, ThinkChoice] => isChoice(entry[1])));
  } catch {
    return {};
  }
}

/** The Thinking choice last made for this model on this device, when it still has that level; null for its own default. */
export function savedThinking(choice: ModelChoice | null): ThinkChoice | null {
  if (!choice) return null;
  const saved = readSaved()[keyOf(choice)];
  if (!saved) return null;
  const levels = thinkingLevels(choice);
  // Claude Agent learns its levels from Claude Code after it starts: until then, the saved choice stands.
  return !levels.length || levels.includes(saved) ? saved : null;
}

/** Keeps the person's Thinking choice for this model, so it starts there next time (the newest SAVED_MAX models). */
export function saveThinking(choice: ModelChoice | null, level: ThinkChoice): void {
  if (!choice) return;
  try {
    const saved = readSaved();
    delete saved[keyOf(choice)];
    saved[keyOf(choice)] = level;
    localStorage.setItem(SAVED_KEY, JSON.stringify(Object.fromEntries(Object.entries(saved).slice(-SAVED_MAX))));
  } catch {
    // Storage full or blocked: the choice still holds for now.
  }
}
