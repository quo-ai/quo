'use strict';

const { KNOWN, isLater, nameOf, thinkingOf, versionOf } = require('./models');
const { atLeast } = require('./session');

/**
 * Which models Claude Code offers this person, and each one's window. Claude Code's own rows (a short name for each
 * family) come with its start-up report, and asking for their windows sends nothing. Beyond them:
 *
 *  - The newest model of each family. A Claude Code that isn't the latest still means an older model by "opus", though it
 *    runs the newer one by its own name. Quo asks about the newest one it knows (models.js), and where the person can use
 *    it, that is what the short name stands for in Quo (`runs`).
 *  - Every other version Quo knows, asked about only when the person opens that list (`all`).
 *
 * To check a model it hasn't tried yet, Claude Code sends Anthropic a one-word message and lets it answer one token. So
 * the background check asks about one model per family at most, and while the app runs nothing is asked twice within a
 * day for the same Claude Code and sign-in, unless the person asks for it (`again`).
 */

const DAY = 86_400_000;
const CHECK_MS = 60_000;
// Older versions can't report a model's window without counting a whole conversation.
const CONTEXT_VERSION = '2.1.257';
const valid = id => typeof id === 'string' && /^[\w.:\[\]-]{1,80}$/.test(id);

/** Claude Code's own rows, default first. */
const rowsOf = init => (Array.isArray(init.models) ? init.models : []).filter(model => valid(model?.value)).sort((a, b) => Number(b.value === 'default') - Number(a.value === 'default'));
const canCheck = init => Boolean(init.claude_code_version && atLeast(init.claude_code_version, CONTEXT_VERSION));
/** A row that is a family's short name ("opus" for some Claude Opus), not "default", a variant or a cloud provider's model. */
const isFamily = row => versionOf(row.resolvedModel)?.family === row.value;
/** Claude Code's words for a failure that says nothing about the model (no connection, too many requests). Anything else is a model the person can't use. */
const isPassing = error => /network error|authentication failed|API error: (?:401|408|429|5\d\d)\b|timed out|timeout|ECONN|fetch failed/i.test(String(error?.message ?? error));

/** What to ask about beyond the rows: the newest known model of each family whose short name stands for an older one, or every known version. */
function wanted(rows, all) {
  const named = new Set(rows.map(row => row.resolvedModel));
  const known = KNOWN.map(model => model.id).filter(id => !named.has(id));
  if (all) return known;
  return rows.filter(isFamily).flatMap(row => known.filter(id => isLater(id, row.resolvedModel)).sort((a, b) => (isLater(a, b) ? -1 : 1)).slice(0, 1));
}

/** The models as the page gets them; `sizes` holds the windows of those the person can use (a specific version is offered only then). */
function listOf(rows, sizes) {
  // How it thinks (models.js): what the person's Thinking choice can mean for it.
  const thinking = id => thinkingOf(id, rows);
  const window = id => (sizes.get(id) ? { contextTokens: sizes.get(id) } : {});
  const own = new Set(rows.map(row => row.value));
  const pinned = [...new Set([...KNOWN.map(model => model.id), ...rows.map(row => row.resolvedModel).filter(valid)])].filter(id => !own.has(id) && sizes.has(id));
  const said = text => String(text ?? '').slice(0, 200);
  return [
    ...rows.map(row => {
      const newer = isFamily(row) ? pinned.filter(id => isLater(id, row.resolvedModel)).reduce((best, id) => (!best || isLater(id, best) ? id : best), null) : null;
      const model = { id: row.value, name: String(row.displayName || row.value).slice(0, 80), pinned: false };
      // What Claude Code says about the older model ("Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok"): what the family is for still holds, a price may not.
      if (newer) return { ...model, description: said(String(row.description ?? '').split(' · ').slice(1).filter(part => !/\$/.test(part)).join(' · ')), thinking: thinking(newer), resolved: newer, runs: newer, ...window(newer) };
      return { ...model, description: said(row.description), thinking: thinking(row.value), ...(valid(row.resolvedModel) ? { resolved: row.resolvedModel } : {}), ...window(row.value) };
    }),
    ...pinned.map(id => {
      // What the short name for this exact model says about it, without the model's name: "Best for everyday, complex tasks".
      const row = rows.find(listed => listed.resolvedModel === id && isFamily(listed)) ?? rows.find(listed => listed.resolvedModel === id);
      return { id, name: nameOf(id), description: said(row?.description).replace(/^[^·]*·\s*/, ''), pinned: true, thinking: thinking(id), ...window(id) };
    }),
  ];
}

class ModelCatalog {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.answers = new Map(); // key -> { at, sizes, refused }: what was asked for one Claude Code version and sign-in
    this.last = null; // the last status: its key and rows, and how to start a process to ask more
    this.running = null; // the check under way
    this.asking = null; // the one for every version
  }

  /** What has been asked for this Claude Code and sign-in, within a day. */
  known(key) {
    const hit = this.answers.get(key);
    return hit && this.now() - hit.at < DAY ? hit : { at: this.now(), sizes: new Map(), refused: new Set() };
  }

  /** The list as far as it is known: `refused` are the models the person can't use; `complete` when nothing is left to ask. */
  list({ key, rows, able }, all = false) {
    const { sizes, refused } = this.known(key);
    const asked = id => sizes.has(id) || refused.has(id);
    return { models: listOf(rows, sizes), refused: [...refused], complete: !able || (rows.every(row => sizes.has(row.value)) && wanted(rows, all).every(asked)) };
  }

  /** Asks Claude Code, in the given process (closed after), about what isn't known yet. */
  check(status, { session, close }, all = false) {
    const promise = this.#ask(status, session, all).finally(() => {
      close();
      if (this.running === promise) this.running = null;
    });
    this.running = promise;
    return promise;
  }

  async #ask(status, session, all) {
    const { key, rows } = status;
    await session.initializationResult();
    const answers = this.known(key);
    this.answers.set(key, answers);
    const { sizes, refused } = answers;
    const deadline = this.now() + CHECK_MS;
    // The window of the model the process is on, or null when Claude Code doesn't say.
    const windowNow = async () => {
      const usage = await session.getContextUsage({ detail: 'summary' }).catch(() => null);
      return Number.isSafeInteger(usage?.rawMaxTokens) && usage.rawMaxTokens > 0 ? usage.rawMaxTokens : null;
    };
    // The process starts on the default model, so that one is asked first, before switching. A row that can't be switched
    // to is Claude Code's own all the same: only its window isn't known.
    for (const { value, resolvedModel } of rows) {
      if (sizes.has(value)) continue;
      const there = value === 'default' || await session.setModel(value).then(() => true, () => false);
      const size = there ? await windowNow() : null;
      sizes.set(value, size);
      if (valid(resolvedModel) && !sizes.get(resolvedModel)) sizes.set(resolvedModel, size);
    }
    for (const id of wanted(rows, all)) {
      if (sizes.has(id) || refused.has(id)) continue;
      if (this.now() > deadline) break;
      try {
        await session.setModel(id);
      } catch (error) {
        if (isPassing(error)) break; // asked again another time
        refused.add(id);
        continue;
      }
      sizes.set(id, await windowNow());
    }
    return this.list(status, all);
  }

  /** The person wants another look: what they couldn't use before is asked about again. */
  again() {
    for (const { refused } of this.answers.values()) refused.clear();
  }

  /** The check running now, if any. */
  pending() {
    return this.running;
  }

  /** The list with every version Quo knows, asking about those not asked yet; null before the first status. */
  all() {
    this.asking ??= (async () => {
      await this.running?.catch(() => {});
      if (!this.last) return null;
      const now = this.list(this.last, true);
      return now.complete ? now : this.check(this.last, await this.last.open(), true);
    })().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }
}

module.exports = { ModelCatalog, listOf, rowsOf, canCheck };
