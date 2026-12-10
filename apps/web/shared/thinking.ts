/**
 * Thinking, as each model really offers it. OpenRouter describes every model's reasoning (checked 19 Oct 2026): some models
 * always think and cannot be told not to (`mandatory`), some can be switched off, and the efforts they accept differ
 * (DeepSeek has no "medium", Mistral only "high" or off, Gemma has only on and off). So there is no one Thinking switch:
 * the person is offered only the levels this model has, and the default, Auto, sends nothing, which leaves the model's
 * own default (for most, it decides for itself how much to think about each question).
 *
 *   off    no thinking (only where the model allows it)
 *   quick  the lowest effort: faster and cheaper
 *   auto   the model's own default
 *   deep   a high effort, for hard problems
 */

export type ThinkLevel = 'off' | 'quick' | 'auto' | 'deep';
/** Claude Code's own efforts, as it names them (its /effort), offered as they are for Claude Agent models. */
export type ClaudeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
/** What the person chooses in the app: a level, or for a Claude Agent model one of its efforts. The server only takes levels (isLevel). */
export type ThinkChoice = ThinkLevel | ClaudeEffort;
export type Effort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ThinkingSpec {
  /** Always thinks: there is no off. */
  mandatory: boolean;
  /** The efforts the model accepts (not counting "none"). Empty when it can only be on or off. */
  efforts: Effort[];
  /** How to turn it off: with effort "none", with `enabled: false`, or not at all. */
  off: 'effort' | 'enabled' | false;
  /** Whether it thinks when nothing is asked of it. */
  defaultOn: boolean;
  /** The effort it uses when nothing is asked of it. */
  default?: Effort;
}

const RANK: Record<Effort, number> = { minimal: 0, low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
const byRank = (efforts: Effort[]) => [...efforts].sort((a, b) => RANK[a] - RANK[b]);

/** Efforts at or below `cap` (the free model is held to "low"). */
const capped = (spec: ThinkingSpec, cap?: Effort): Effort[] => byRank(spec.efforts.filter(effort => !cap || RANK[effort] <= RANK[cap]));

/** The effort Auto lands on: the model's default, or the highest the cap allows. */
function autoEffort(spec: ThinkingSpec, cap?: Effort): Effort | undefined {
  const allowed = capped(spec, cap);
  if (!allowed.length) return undefined;
  if (spec.default && allowed.includes(spec.default)) return spec.default;
  return cap ? allowed[allowed.length - 1] : spec.default;
}

/** The effort "deep" asks for: the lowest one that is "high" or above, else the highest there is. */
function deepEffort(spec: ThinkingSpec, cap?: Effort): Effort | undefined {
  const allowed = capped(spec, cap);
  return allowed.find(effort => RANK[effort] >= RANK.high) ?? allowed[allowed.length - 1];
}

const quickEffort = (spec: ThinkingSpec, cap?: Effort): Effort | undefined => capped(spec, cap).find(effort => RANK[effort] <= RANK.low);

/** What the person can choose, in order, or nothing when there is no real choice. */
export function levelsFor(spec: ThinkingSpec | null | undefined, cap?: Effort): ThinkLevel[] {
  if (!spec) return [];
  const levels: ThinkLevel[] = [];
  const auto = autoEffort(spec, cap);
  if (spec.off && !spec.mandatory) levels.push('off');
  const quick = quickEffort(spec, cap);
  if (quick && quick !== (auto ?? spec.default)) levels.push('quick');
  if (spec.defaultOn || spec.efforts.length) levels.push('auto');
  const deep = deepEffort(spec, cap);
  if (spec.efforts.length ? deep && deep !== (auto ?? spec.default) : !spec.defaultOn) levels.push('deep');
  return levels.length > 1 ? levels : [];
}

/** The level a chat starts on: Auto where the model thinks by itself, Off where it doesn't. */
export const defaultLevel = (spec: ThinkingSpec | null | undefined): ThinkLevel => (spec && !spec.defaultOn && !spec.efforts.length ? 'off' : 'auto');

/** What to send OpenRouter for a level, or undefined to leave it to the model. A level the model doesn't have is treated as Auto. */
export function reasoningParam(spec: ThinkingSpec | null | undefined, level: ThinkLevel, cap?: Effort): Record<string, unknown> | undefined {
  if (!spec) return undefined;
  if (level === 'off' && spec.off && !spec.mandatory) return spec.off === 'effort' ? { effort: 'none' } : { enabled: false };
  if (level === 'quick') {
    const effort = quickEffort(spec, cap);
    if (effort) return { effort };
  }
  if (level === 'deep') {
    const effort = deepEffort(spec, cap);
    if (effort) return { effort };
    if (!spec.efforts.length && !spec.defaultOn) return { enabled: true };
  }
  const auto = autoEffort(spec, cap);
  return cap && auto && auto !== spec.default ? { effort: auto } : undefined;
}

/** What an older client's true or false meant: false asked for as little as possible (and hid it), true for a medium effort. */
export const levelFromLegacy = (thinking: boolean): ThinkLevel => (thinking ? 'auto' : 'quick');

export const isLevel = (value: unknown): value is ThinkLevel => value === 'off' || value === 'quick' || value === 'auto' || value === 'deep';

const EFFORT_NAMES: Effort[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/**
 * A model's thinking as OpenRouter's model list describes it (`reasoning` on each model), or null when it says nothing
 * usable. The same reading the cloud catalog was written from (scripts/check-reasoning.ts compares the two), used for
 * models reached with the person's own OpenRouter key.
 */
export function specFromOpenRouter(raw: unknown): ThinkingSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const said = raw as { mandatory?: unknown; default_enabled?: unknown; supported_efforts?: unknown; default_effort?: unknown };
  const listed = Array.isArray(said.supported_efforts) ? said.supported_efforts : [];
  const efforts = EFFORT_NAMES.filter(effort => listed.includes(effort));
  const mandatory = said.mandatory === true;
  const start = EFFORT_NAMES.find(effort => effort === said.default_effort);
  return {
    mandatory,
    efforts,
    // "none" among the efforts turns it off; a model with no efforts is only on or off; otherwise there is no off.
    off: mandatory ? false : listed.includes('none') ? 'effort' : efforts.length ? false : 'enabled',
    defaultOn: mandatory || said.default_enabled === true,
    ...(start && efforts.includes(start) ? { default: start } : {}),
  };
}

/** Whether a value read back from storage is a thinking spec (a model saved by an earlier version has none). */
export function isThinkingSpec(value: unknown): value is ThinkingSpec {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const spec = value as Partial<ThinkingSpec>;
  return typeof spec.mandatory === 'boolean' && typeof spec.defaultOn === 'boolean' && Array.isArray(spec.efforts) && spec.efforts.every(effort => EFFORT_NAMES.includes(effort))
    && (spec.off === false || spec.off === 'effort' || spec.off === 'enabled') && (spec.default === undefined || EFFORT_NAMES.includes(spec.default));
}
