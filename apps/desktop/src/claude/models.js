'use strict';

/**
 * The specific Claude models Quo knows, next to Claude Code's own short names (`opus`, `sonnet`, …). The newest of each
 * family is what the short name stands for in Quo, also while the person's Claude Code still means an older one by it
 * (catalog.js). Each one is checked with Claude Code, which says "not found" for a model the person can't use and gives
 * each one's window, so a retired entry simply drops out, and a model newer than this list still appears through the
 * short names, whose exact model Claude Code reports.
 *
 * How each model thinks, as Claude Code runs it: the efforts it takes, the effort Claude Code uses when none is chosen,
 * and whether thinking can be turned off. Claude Code reports the efforts of its own rows itself; those win.
 * test/claude/live.test.js runs every row through the SDK's own Claude Code and fails when a default or the off switch
 * is not what Claude Code really sends.
 *
 * `default` is the effort built into Claude Code, measured with nobody signed in. Quo starts a chat on it and sends it
 * as the person's choice, so it must be right: Claude Code may give a signed-in plan another default, which nothing
 * here can see. A model that is not listed (Claude Fable 5.2, which "fable" stands for) starts on Auto, where Claude
 * Code chooses for itself. Add a model only when its default is known to hold for people who are signed in.
 */

const ALL = ['low', 'medium', 'high', 'xhigh', 'max'];
const TO_MAX = ['low', 'medium', 'high', 'max'];
const KNOWN = [
  { id: 'claude-fable-5-1', efforts: ALL, default: 'high', off: false },
  { id: 'claude-fable-5', efforts: ALL, default: 'high', off: false },
  { id: 'claude-opus-5-6', efforts: ALL, default: 'medium', off: false },
  { id: 'claude-opus-5-5', efforts: ALL, default: 'medium', off: false },
  { id: 'claude-opus-5', efforts: ALL, default: 'high', off: true },
  { id: 'claude-opus-4-8', efforts: ALL, default: 'high', off: true },
  { id: 'claude-opus-4-7', efforts: ALL, default: 'xhigh', off: true },
  { id: 'claude-opus-4-6', efforts: TO_MAX, default: 'high', off: true },
  { id: 'claude-opus-4-5', efforts: ['low', 'medium', 'high'], default: 'high', off: false },
  { id: 'claude-sonnet-5-6', efforts: ALL, default: 'medium', off: false },
  { id: 'claude-sonnet-5-5', efforts: ALL, default: 'medium', off: false },
  { id: 'claude-sonnet-5', efforts: ALL, default: 'high', off: true },
  { id: 'claude-sonnet-4-6', efforts: TO_MAX, default: 'high', off: true },
  { id: 'claude-sonnet-4-5', efforts: [], default: null, off: false },
  { id: 'claude-haiku-5-5', efforts: ALL, default: 'medium', off: false },
  { id: 'claude-haiku-4-5', efforts: [], default: null, off: false },
];
const BY_ID = new Map(KNOWN.map(model => [model.id, model]));

/** "claude-opus-5-6" → opus, 5.6. Null for a name that isn't Anthropic's own for one model (a cloud provider's, "opus[1m]"). */
function versionOf(id) {
  const match = /^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})*)(?:-20\d{6})?$/.exec(String(id ?? ''));
  return match ? { family: match[1], numbers: match[2].split('-').map(Number) } : null;
}

/** Whether model `a` is a later version than model `b` of the same family. */
function isLater(a, b) {
  const [x, y] = [versionOf(a), versionOf(b)];
  if (!x || !y || x.family !== y.family) return false;
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i++) {
    const difference = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

/** "claude-opus-5-5" → "Claude Opus 5.5". */
function nameOf(id) {
  const match = /^claude-([a-z]+)-([\d-]+)$/.exec(id);
  if (!match) return id;
  return `Claude ${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2].split('-').join('.')}`;
}

/**
 * How a model thinks: its efforts, Claude Code's default effort for it, and whether thinking can be turned off. A short
 * name takes the facts of the exact model it stands for; `reported` is Claude Code's own rows (their efforts win).
 */
function thinkingOf(model, reported = []) {
  const row = reported.find(listed => listed.value === model) ?? reported.find(listed => listed.resolvedModel === model);
  const known = BY_ID.get(row?.resolvedModel ?? model) ?? BY_ID.get(model);
  const efforts = row ? (row.supportsEffort === false ? [] : (row.supportedEffortLevels ?? known?.efforts ?? [])) : (known?.efforts ?? []);
  return { efforts: efforts.filter(effort => ALL.includes(effort)), default: known?.default ?? null, off: known?.off ?? false };
}

module.exports = { KNOWN, isLater, nameOf, thinkingOf, versionOf };
