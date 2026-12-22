'use strict';

// Which Claude models Quo offers (src/claude/catalog.js), with Claude Code stood in for: the newest of each family by its
// short name, also on an older Claude Code; few questions, since each is a message Claude Code sends; and a failed
// connection is never taken for a model the person can't use.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const { ModelCatalog } = require('../../src/claude/catalog');
const { markOf } = require('../../src/claude/locate');
const { KNOWN, isLater, versionOf } = require('../../src/claude/models');
const { checkClaude } = require('../../src/claude/status');

/** Quo's known versions of a family, the newest first. */
const versions = family => KNOWN.map(model => model.id).filter(id => versionOf(id).family === family).sort((a, b) => (isLater(a, b) ? -1 : 1));
const [OPUS, OLDER_OPUS] = versions('opus');
const [SONNET, OLDER_SONNET] = versions('sonnet');
const [HAIKU] = versions('haiku');
const row = (value, resolvedModel, description) => ({ value, displayName: value[0].toUpperCase() + value.slice(1), description, resolvedModel, supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'] });
/** A Claude Code from before the newest Opus and Sonnet came out. */
const OLD_ROWS = [
  row('haiku', HAIKU, 'Haiku · Fastest for quick answers · $0.10/$0.50 per Mtok'),
  row('default', OLDER_OPUS, 'Use the default model (currently Opus) · $4/$20 per Mtok'),
  row('opus', OLDER_OPUS, 'Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok'),
  row('sonnet', OLDER_SONNET, 'Sonnet 5.5 · Efficient for routine tasks'),
];
const NEW_ROWS = [row('default', OPUS, 'Use the default model'), row('opus', OPUS, 'Opus 5.6 · For complex work'), row('sonnet', SONNET, 'Sonnet 5.6 · Efficient'), row('haiku', HAIKU, 'Haiku · Fastest')];

/** Claude Code as `answer` has it: what setModel does for a name that isn't one of its rows. Remembers what it was asked. */
function claudeCode(rows, answer = () => {}, version = '2.1.337') {
  const seen = { started: 0, open: 0, asked: [], sent: [] };
  const load = async () => ({
    query: ({ prompt }) => {
      seen.started++;
      seen.open++;
      void (async () => { for await (const message of prompt) seen.sent.push(message); })();
      let current = 'default';
      return {
        initializationResult: async () => ({ claude_code_version: version, account: { email: 'someone@example.com', subscriptionType: 'Claude Max' }, models: rows }),
        setModel: async model => {
          if (!rows.some(listed => listed.value === model)) {
            seen.asked.push(model);
            answer(model);
          }
          current = model;
        },
        getContextUsage: async () => ({ rawMaxTokens: /haiku/.test(current) ? 200_000 : 1_000_000 }),
        close: () => seen.open--,
      };
    },
  });
  return { seen, load };
}
const notFound = model => { throw new Error(`Model '${model}' not found`); };
const status = (load, catalog) => checkClaude({ executable: '/usr/bin/claude', options: {}, load, catalog });
const byId = list => Object.fromEntries(list.models.map(model => [model.id, model]));

describe('Claude Agent’s models', () => {
  it('are the newest of each family by its short name, also on a Claude Code that means an older one by it', async () => {
    const { seen, load } = claudeCode(OLD_ROWS);
    const catalog = new ModelCatalog();
    const first = await status(load, catalog);
    assert.equal(first.checking, true);
    assert.deepEqual(first.models.map(model => model.id), ['default', 'haiku', 'opus', 'sonnet'], 'its own rows at once, default first');
    assert.equal(byId(first).opus.resolved, OLDER_OPUS);
    const full = byId(await catalog.pending());
    assert.deepEqual([full.opus.resolved, full.opus.runs, full.opus.contextTokens], [OPUS, OPUS, 1_000_000]);
    assert.deepEqual([full.sonnet.resolved, full.sonnet.runs], [SONNET, SONNET]);
    // What it says about the older model is kept without that model's name and price.
    assert.equal(full.opus.description, 'Best for everyday, complex tasks');
    // The rest is as Claude Code has it: its own default, and a family that is up to date.
    assert.deepEqual([full.default.resolved, full.default.runs], [OLDER_OPUS, undefined]);
    assert.deepEqual([full.haiku.resolved, full.haiku.runs, full.haiku.contextTokens], [HAIKU, undefined, 200_000]);
    // Asked: one model for each family that is behind, in the process the status had started already.
    assert.deepEqual(seen.asked, [OPUS, SONNET]);
    assert.deepEqual([seen.started, seen.open], [1, 0]);
    assert.deepEqual(seen.sent, []);
  });

  it('are asked about once: nothing on an up-to-date Claude Code, and nothing again within a day', async () => {
    const latest = claudeCode(NEW_ROWS);
    const catalog = new ModelCatalog();
    await status(latest.load, catalog);
    const list = byId(await catalog.pending());
    assert.deepEqual(latest.seen.asked, []);
    assert.deepEqual([list.opus.resolved, list.opus.runs, list[OPUS].pinned], [OPUS, undefined, true]);
    assert.equal(list[OPUS].description, 'For complex work');

    let now = 1_000;
    const older = claudeCode(OLD_ROWS);
    const kept = new ModelCatalog({ now: () => now });
    await status(older.load, kept);
    await kept.pending();
    const again = await status(older.load, kept);
    assert.equal(again.checking, undefined);
    assert.equal(byId(again).opus.resolved, OPUS);
    assert.equal(older.seen.asked.length, 2);
    now += 86_400_000;
    assert.equal((await status(older.load, kept)).checking, true);
    await kept.pending();
    assert.equal(older.seen.asked.length, 4);
    assert.equal(older.seen.open, 0);
  });

  it('leave out what the person can’t use, and never take a failed connection for that', async () => {
    const refusing = claudeCode(OLD_ROWS, model => (model === OPUS ? notFound(model) : undefined));
    const catalog = new ModelCatalog();
    await status(refusing.load, catalog);
    const full = await catalog.pending();
    assert.deepEqual([byId(full).opus.resolved, byId(full).opus.runs, byId(full).sonnet.resolved], [OLDER_OPUS, undefined, SONNET]);
    assert.deepEqual([full.refused, full.complete], [[OPUS], true]);
    assert.equal(byId(full)[OPUS], undefined);
    // Not asked again by itself, but at the person's wish; what they can use isn't asked twice.
    assert.equal((await status(refusing.load, catalog)).checking, undefined);
    assert.equal(refusing.seen.asked.length, 2);
    catalog.again();
    assert.equal((await status(refusing.load, catalog)).checking, true);
    await catalog.pending();
    assert.deepEqual(refusing.seen.asked, [OPUS, SONNET, OPUS]);

    for (const words of ['Network error. Please check your internet connection · model not changed', 'API error: 429 Number of requests has exceeded your rate limit · model not changed', 'API error: 529 Overloaded · model not changed', 'Authentication failed. Please check your API credentials.']) {
      let down = true;
      const cut = claudeCode(OLD_ROWS, () => { if (down) throw new Error(words); });
      const other = new ModelCatalog();
      await status(cut.load, other);
      const partial = await other.pending();
      assert.deepEqual([partial.refused, partial.complete, cut.seen.asked.length], [[], false, 1], words); // no use asking on
      down = false;
      assert.equal((await status(cut.load, other)).checking, true);
      assert.equal(byId(await other.pending()).opus.resolved, OPUS, words);
    }
  });

  it('have every other version only when asked for, once', async () => {
    const { seen, load } = claudeCode(OLD_ROWS, model => (/fable/.test(model) ? notFound(model) : undefined));
    const catalog = new ModelCatalog();
    assert.equal(await catalog.all(), null); // before any status there is nothing to start from
    await status(load, catalog);
    const [all, same] = await Promise.all([catalog.all(), catalog.all()]);
    assert.equal(all, same);
    const pinned = all.models.filter(model => model.pinned).map(model => model.id);
    assert.deepEqual(pinned.sort(), KNOWN.map(model => model.id).filter(id => !/fable/.test(id)).sort());
    assert.equal(all.complete, true);
    assert.equal(new Set(seen.asked).size, seen.asked.length);
    const count = seen.asked.length;
    await catalog.all();
    assert.deepEqual([seen.asked.length, seen.started, seen.open], [count, 2, 0]);
  });

  it('leave a cloud provider’s names, variants and older versions of Claude Code as they are', async () => {
    const rows = [row('opus', 'us.anthropic.claude-opus-5-5-v1:0', 'Opus on Bedrock'), row('sonnet[1m]', 'claude-sonnet-4-6[1m]', 'Sonnet with a longer window')];
    const cloud = claudeCode(rows);
    const catalog = new ModelCatalog();
    await status(cloud.load, catalog);
    const list = byId(await catalog.pending());
    assert.deepEqual(cloud.seen.asked, []);
    assert.deepEqual([list.opus.resolved, list.opus.runs, list['sonnet[1m]'].runs], ['us.anthropic.claude-opus-5-5-v1:0', undefined, undefined]);
    const old = claudeCode(OLD_ROWS, undefined, '2.1.250'); // can't say a model's window
    const plain = await status(old.load, new ModelCatalog());
    assert.deepEqual([plain.checking, plain.models.length, old.seen.asked.length, old.seen.open], [undefined, 4, 0, 0]);
  });

  it('never tell the page who is signed in', async () => {
    const { load } = claudeCode(OLD_ROWS);
    const catalog = new ModelCatalog();
    const first = await status(load, catalog);
    assert.doesNotMatch(JSON.stringify([first, await catalog.pending(), await catalog.all()]), /example\.com/);
  });
});

describe('the mark of a copy of Claude Code', () => {
  it('changes when it is updated, also behind a link, and says nothing about where it is', { skip: process.platform === 'win32' ? 'needs a link, which Windows may not let a test make' : false }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quo-claude-mark-'));
    const link = path.join(dir, 'claude');
    for (const version of ['2.1.337', '2.1.355']) fs.writeFileSync(path.join(dir, version), 'same size');
    fs.symlinkSync(path.join(dir, '2.1.337'), link);
    const before = markOf(link);
    assert.match(before, /^[0-9a-f]{16}$/);
    assert.equal(markOf(link), before);
    fs.unlinkSync(link);
    fs.symlinkSync(path.join(dir, '2.1.355'), link);
    assert.notEqual(markOf(link), before);
    assert.equal(markOf(path.join(dir, 'gone')), null);
    fs.rmSync(dir, { recursive: true });
  });
});
