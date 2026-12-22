'use strict';

// What the page can ask about Claude Code (src/claude/ipc.js), with Electron and the Agent SDK stood in for: looking
// whether it is there never starts it, and the older versions can be asked about before anything else was.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quo-claude-ipc-'));
const program = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
fs.writeFileSync(program, 'a stand-in', { mode: 0o755 });

const handlers = new Map();
const replace = (id, exports) => {
  const file = require.resolve(id);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
let started = 0;
replace('electron', { app: { getPath: () => dir, getVersion: () => '1.9.8', on() {} }, ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } });
replace('../../src/claude/sdk', { loadSdk: async () => ({
  listSessions: async () => [],
  deleteSession: async () => {},
  query: () => {
    started++;
    return {
      initializationResult: async () => ({ claude_code_version: '2.1.337', account: { email: 'someone@example.com', subscriptionType: 'Claude Max' }, models: [{ value: 'opus', displayName: 'Opus', description: 'Opus', resolvedModel: 'claude-opus-4-8' }] }),
      setModel: async model => { if (/fable/.test(model)) throw new Error(`Model '${model}' not found`); },
      getContextUsage: async () => ({ rawMaxTokens: 1_000_000 }),
      close() {},
    };
  },
}) });
const { setupClaude } = require('../../src/claude/ipc');

const page = { sender: { id: 1 }, senderFrame: { url: 'app://quo/index.html' } };
const call = (channel, payload, event = page) => handlers.get(channel)(event, payload);

describe('what the page asks about Claude Code', () => {
  const chosen = process.env.QUO_CLAUDE_PATH;
  before(() => {
    process.env.QUO_CLAUDE_PATH = program;
    setupClaude();
  });
  after(() => {
    if (chosen === undefined) delete process.env.QUO_CLAUDE_PATH;
    else process.env.QUO_CLAUDE_PATH = chosen;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is answered without starting it when the page only looks; the mark changes with an update and holds no path', async () => {
    const { ok } = await call('claude:status', { check: false });
    assert.deepEqual(Object.keys(ok).sort(), ['installed', 'program']);
    assert.match(ok.program, /^[0-9a-f]{16}$/);
    fs.writeFileSync(program, 'a newer stand-in');
    const later = (await call('claude:status', {})).ok;
    assert.equal(later.installed, true);
    assert.notEqual(later.program, ok.program);
    assert.deepEqual(await call('claude:models', {}), { ok: null });
    assert.equal(started, 0);
  });

  it('gets every version even when that is the first thing asked, then the newest models with the status', async () => {
    const [all] = await Promise.all([call('claude:models', { all: true }), call('claude:models', { all: 'yes' })]);
    assert.ok(all.ok.complete && all.ok.models.filter(model => model.pinned).length > 5);
    assert.ok(all.ok.refused.length && all.ok.refused.every(id => /fable/.test(id)));
    const status = (await call('claude:status', { check: true })).ok;
    assert.equal(status.checking, undefined);
    assert.match(status.models[0].runs, /^claude-opus-/);
    assert.deepEqual((await call('claude:models', {})).ok.models, status.models);
    // "Check again" tries what was refused once more; only a real yes counts as one.
    assert.equal((await call('claude:status', { check: true, again: 1 })).ok.refused.length, all.ok.refused.length);
    assert.deepEqual((await call('claude:status', { check: true, again: true })).ok.refused, []);
    assert.doesNotMatch(JSON.stringify([all, status]), /example\.com|quo-claude-ipc/);
  });

  it('is refused for any page but Quo’s own', async () => {
    const other = { sender: { id: 2 }, senderFrame: { url: 'https://example.com/' } };
    for (const channel of ['claude:status', 'claude:models']) assert.equal((await call(channel, { check: true, all: true }, other)).error.code, 'untrusted', channel);
  });

  it('says plainly when Claude Code isn’t there', async () => {
    fs.unlinkSync(program);
    assert.deepEqual(await call('claude:status', { check: true }), { ok: { installed: false } });
  });
});
