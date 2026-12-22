'use strict';

// Starting Code sessions (agent/ipc.js), with Electron stood in for: chats working at the same time, in one folder or in
// several, each keep their own session, and a session is still usable and endable only from the window that started it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { describe, it } = require('node:test');
const { temp, write } = require('./helpers');

let userData = temp();
const handlers = new Map();
const electron = {
  app: { getPath: name => (name === 'userData' ? userData : path.join(userData, name)), on() {} },
  ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on() {}, removeHandler() {} },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showMessageBox: async () => ({ response: 1 }) },
  shell: { openExternal: async () => {}, showItemInFolder() {} },
  protocol: {},
  net: {},
};
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electron };
const { setupAgent } = require('../../src/agent/ipc');

/** The app's own page in one window; `url` for a page that isn't Quo's. */
function windowPage(id, url = 'app://quo/index.html') {
  const sender = Object.assign(new EventEmitter(), { id });
  return { sender, senderFrame: { url } };
}

/** A fresh agent with these folders in its list (the page can only add one through the native folder dialog). */
function agentWith(names) {
  userData = temp();
  handlers.clear();
  const folders = names.map(name => {
    const root = temp();
    write(root, 'README.md', `# ${name}\n`);
    return { id: name, path: root, name };
  });
  fs.writeFileSync(path.join(userData, 'code-projects.json'), JSON.stringify({ projects: folders }));
  const { sessions } = setupAgent();
  const call = (channel, event, payload) => handlers.get(channel)(event, payload);
  return { sessions, call, start: (event, projectId) => call('agent:start', event, { projectId }) };
}

describe('chats working in folders at the same time', () => {
  it('holds a helper of the agent to its kind, however the page asks, and without asking the person', async t => {
    // The person would say yes to anything: what a helper may not do must never come that far.
    let asked = 0;
    t.mock.method(electron.dialog, 'showMessageBox', async () => (asked++, { response: 0 }));
    const { call, start } = agentWith(['app']);
    const root = JSON.parse(fs.readFileSync(path.join(userData, 'code-projects.json'), 'utf8')).projects[0].path;
    const page = windowPage(1);
    const sessionId = (await start(page, 'app')).ok.sessionId;
    const tool = async (name, args, by) => (await call('agent:tool', page, { sessionId, name, args, by })).ok;
    const look = { id: 'r1:h1', helper: 'look' };
    const write = ['write_file', { path: 'a.txt', content: 'x' }];
    assert.equal((await tool('read_file', { path: 'README.md' }, look)).ok, true);
    for (const [name, args] of [write, ['run_command', { command: 'touch a.txt' }], ['git_commit', { message: 'x', files: ['README.md'] }], ['web_search', { query: 'x' }]]) {
      assert.equal((await tool(name, args, look)).ok, false, name);
    }
    assert.equal((await tool('read_file', { path: 'README.md' }, { id: 'r1:h2', helper: 'web' })).ok, false);
    assert.equal((await tool(...write, { id: 'r1:h3', helper: 'admin' })).ok, false);
    assert.equal(asked, 0);
    assert.deepEqual(fs.readdirSync(root), ['README.md']);
    // One that may change files asks like the agent does.
    assert.equal((await tool(...write, { id: 'r1:h4', helper: 'change' })).ok, true);
    assert.equal(asked, 1);
    assert.deepEqual(fs.readdirSync(root).sort(), ['README.md', 'a.txt']);
  });

  it('gives two chats in the same folder a session each, and starting the second leaves the first working', async () => {
    const { call, start } = agentWith(['app']);
    const page = windowPage(1);
    const first = (await start(page, 'app')).ok.sessionId;
    const second = (await start(page, 'app')).ok.sessionId;
    assert.notEqual(first, second);
    // The first chat's reply goes on: its tools, plan mode and changes still answer.
    for (const id of [first, second]) {
      assert.ok((await call('agent:tool', page, { sessionId: id, name: 'list_files', args: { path: '.' } })).ok, id);
      assert.deepEqual(await call('agent:mode', page, { sessionId: id, mode: 'plan' }), { ok: undefined });
      assert.deepEqual(await call('agent:changes', page, { sessionId: id }), { ok: [] });
    }
  });

  it('keeps a session working while the same window starts others in other folders', async () => {
    const { call, start } = agentWith(['app', 'site']);
    const page = windowPage(1);
    const app = (await start(page, 'app')).ok.sessionId;
    await start(page, 'site');
    await start(page, 'app');
    assert.ok((await call('agent:tool', page, { sessionId: app, name: 'read_file', args: { path: 'README.md' } })).ok.text.includes('# app'));
  });

  it('ends a session only when the page ends it, and then only that one', async () => {
    const { call, start, sessions } = agentWith(['app']);
    const page = windowPage(1);
    const first = (await start(page, 'app')).ok.sessionId;
    const second = (await start(page, 'app')).ok.sessionId;
    assert.deepEqual(await call('agent:end', page, { sessionId: first }), { ok: undefined });
    assert.equal((await call('agent:changes', page, { sessionId: first })).error.code, 'no_session');
    assert.deepEqual(await call('agent:changes', page, { sessionId: second }), { ok: [] });
    assert.equal(sessions.size, 1);
  });

  it('holds eight sessions at most, and has room again once one ends', async () => {
    const { call, start, sessions } = agentWith(['app']);
    const page = windowPage(1);
    const ids = [];
    for (let i = 0; i < 8; i++) ids.push((await start(page, 'app')).ok.sessionId);
    const refused = await start(page, 'app');
    assert.equal(refused.error.code, 'busy');
    assert.match(refused.error.message, /Wait for one to finish/);
    assert.equal(sessions.size, 8);
    await call('agent:end', page, { sessionId: ids[0] });
    assert.ok((await start(page, 'app')).ok.sessionId);
  });
});

describe('a session belongs to the window that started it', () => {
  it('can’t be used, stopped or ended from another window, or from a page that isn’t Quo’s', async () => {
    const { call, start, sessions } = agentWith(['app']);
    const mine = windowPage(1);
    const other = windowPage(2);
    const id = (await start(mine, 'app')).ok.sessionId;
    for (const [channel, payload] of [
      ['agent:tool', { sessionId: id, name: 'read_file', args: { path: 'README.md' } }],
      ['agent:changes', { sessionId: id }],
      ['agent:abort', { sessionId: id }],
      ['agent:end', { sessionId: id }],
    ]) assert.equal((await call(channel, other, payload)).error.code, 'no_session', channel);
    const stranger = windowPage(1, 'https://example.com/');
    assert.equal((await call('agent:end', stranger, { sessionId: id })).error.code, 'untrusted');
    assert.equal((await start(stranger, 'app')).error.code, 'untrusted');
    assert.equal(sessions.size, 1);
    assert.deepEqual(await call('agent:changes', mine, { sessionId: id }), { ok: [] });
  });

  it('ends with its window, leaving other windows’ sessions alone', async () => {
    const { call, start, sessions } = agentWith(['app']);
    const closing = windowPage(1);
    const staying = windowPage(2);
    await start(closing, 'app');
    await start(closing, 'app');
    const kept = (await start(staying, 'app')).ok.sessionId;
    closing.sender.emit('destroyed');
    assert.equal(sessions.size, 1);
    assert.deepEqual(await call('agent:changes', staying, { sessionId: kept }), { ok: [] });
  });

  it('stops listening for its window closing once it has ended, however many come and go', async () => {
    const { call, start, sessions } = agentWith(['app']);
    const page = windowPage(1);
    for (let i = 0; i < 30; i++) await call('agent:end', page, { sessionId: (await start(page, 'app')).ok.sessionId });
    assert.equal(page.sender.listenerCount('destroyed'), 0);
    await start(page, 'app');
    assert.equal(page.sender.listenerCount('destroyed'), 1);
    page.sender.emit('destroyed');
    assert.equal(sessions.size, 0);
    assert.equal(page.sender.listenerCount('destroyed'), 0);
  });

  it('starts only in a folder from the person’s list', async () => {
    const { start, sessions } = agentWith(['app']);
    const page = windowPage(1);
    for (const projectId of ['nope', '../app', '', null, { id: 'app' }]) assert.equal((await start(page, projectId)).error.code, 'no_project', String(projectId));
    assert.equal(sessions.size, 0);
  });
});
