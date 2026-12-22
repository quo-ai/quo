'use strict';

// A helper's calls (the task tool), held to the helper's kind by the desktop app itself: tries to get more out of each
// kind than it may do, whatever the page would let through.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const { HELPER_TOOLS } = require('../../src/agent/caller');
const { AgentSession, TOOL_NAMES } = require('../../src/agent/session');
const { WebService } = require('../../src/web/service');
const { temp, write } = require('./helpers');

const onWindows = process.platform === 'win32';
const look = { id: 'r1:h1', helper: 'look' };
const change = { id: 'r1:h2', helper: 'change' };
const web = { id: 'r1:h3', helper: 'web' };

function demo(extra = {}) {
  const root = temp();
  write(root, 'a.txt', 'one\ntwo\n');
  const asked = [];
  const visits = [];
  const session = new AgentSession({
    root,
    name: 'demo',
    approve: async request => (asked.push(request), 'once'),
    web: { search: async (_session, query) => (visits.push(query), { text: 'results' }), read: async (_session, url) => (visits.push(url), { text: 'page' }) },
    ...extra,
  });
  return { root, asked, visits, session };
}
const args = { path: 'a.txt', content: 'x', old_string: 'one', new_string: 'x', command: 'touch made', id: 'bg1', query: 'q', url: 'https://example.com/', message: 'm', files: ['a.txt'], target: 'a.txt', pattern: 'one', repo: undefined, items: [] };

describe('a helper’s calls', () => {
  it('are held to its kind: every other tool is refused before anyone is asked, at every approval level', async () => {
    for (const by of [look, change, web]) {
      for (const level of ['ask', 'risky', 'all']) {
        const { session, asked, visits, root } = demo();
        session.setAutonomy(level);
        for (const name of [...TOOL_NAMES, 'task', 'mcp__github__create_issue', 'ask_user', 'open_project']) {
          if (HELPER_TOOLS[by.helper].includes(name)) continue;
          const result = await session.callTool(name, { ...args }, { by });
          assert.equal(result.ok, false, `${by.helper}: ${name}`);
          assert.equal(result.display.code, 'not_for_helpers', `${by.helper}: ${name}`);
        }
        assert.deepEqual([asked, visits], [[], []]);
        assert.deepEqual(fs.readdirSync(root), ['a.txt']);
        assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\ntwo\n');
      }
    }
  });

  it('let one that looks run git commands that read, unasked, and no other command, not even with approval', { skip: onWindows }, async () => {
    const { session, asked, root } = demo();
    execFileSync('git', ['init', '-q'], { cwd: root });
    const status = await session.callTool('run_command', { command: 'git status --short' }, { by: look });
    assert.equal(status.ok, true);
    assert.match(status.text, /a\.txt/);
    session.setAutonomy('all'); // the level that asks about nothing
    for (const command of [
      'touch made', 'git add a.txt', 'git commit -m x', 'git push', 'git checkout -b x', 'git log; touch made', 'git log && touch made', 'git log | tee made', 'git log > made', 'git log `touch made`',
      'git log $(touch made)', 'git diff --output=made', 'git diff --no-index a.txt /etc/passwd', 'git show HEAD:.env', 'git log -- ../other', 'cat a.txt', 'npm test', 'node -e 1', "git log --format='%H'", '', ' ',
    ]) {
      const result = await session.callTool('run_command', { command }, { by: look });
      assert.equal(result.ok, false, command);
      assert.equal(result.display.code, 'read_only', command);
    }
    assert.equal((await session.callTool('run_command', { command: 'git status', background: true }, { by: look })).display.code, 'read_only');
    assert.deepEqual(asked, []);
    assert.equal(fs.existsSync(path.join(root, 'made')), false);
    // Where the person wants every command asked about, a helper that looks has none.
    const strict = demo({ autoReadOnly: false });
    assert.equal((await strict.session.callTool('run_command', { command: 'git status' }, { by: look })).display.code, 'read_only');
    assert.deepEqual(strict.asked, []);
  });

  it('for an unknown address name the right one, also when a helper and the agent ask at the same moment', async () => {
    // The real service, which asks about one address at a time: the second question waits for the first one's answer.
    const service = new WebService({ keys: {}, config: { get: async () => ({}) }, fetchPageFn: async url => ({ url, text: 'page', contentType: 'text/plain' }) });
    const { session, asked } = demo({ web: service });
    const open = (url, by) => session.callTool('fetch_url', { url }, { by });
    const results = await Promise.all([open('https://one.example.com/', web), open('https://two.example.com/', { id: 'r1' }), open('https://three.example.com/', web)]);
    assert.ok(results.every(result => result.ok));
    assert.deepEqual(asked.map(request => [request.view.url, request.helper]), [['https://one.example.com/', true], ['https://two.example.com/', undefined], ['https://three.example.com/', true]]);
  });

  it('ask for one that changes things exactly as the agent’s own do, and say a helper asked', async () => {
    const { session, asked, root } = demo();
    await session.callTool('read_file', { path: 'a.txt' }, { by: change });
    assert.equal((await session.callTool('edit_file', { path: 'a.txt', old_string: 'one', new_string: 'uno' }, { by: change })).ok, true);
    await session.callTool('edit_file', { path: 'a.txt', old_string: 'two', new_string: 'dos' });
    await session.callTool('edit_file', { path: 'a.txt', old_string: 'dos', new_string: 'tres' }, { by: { id: 'r1' } });
    assert.deepEqual(asked.map(request => [request.kind, request.helper]), [['edit', true], ['edit', undefined], ['edit', undefined]]);
    assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'uno\ntres\n');
    session.setMode('plan');
    assert.equal((await session.callTool('edit_file', { path: 'a.txt', old_string: 'uno', new_string: 'x' }, { by: change })).display.code, 'plan_mode');
  });

  it('are refused when they don’t say properly whose they are, rather than treated as the agent’s', async () => {
    const { session, asked } = demo();
    for (const by of [{}, { id: '' }, { id: 7 }, { id: 'x'.repeat(200) }, 'look', { helper: 'look' }, { id: 'h1', helper: 'all' }, { id: 'h1', helper: 'toString' }, { id: 'h1', helper: ['look'] }, [look]]) {
      const result = await session.callTool('write_file', { path: 'b.txt', content: 'x' }, { by });
      assert.equal(result.ok, false, JSON.stringify(by));
      assert.equal(result.display.code, 'bad_args', JSON.stringify(by));
    }
    assert.deepEqual(asked, []);
  });
});

describe('a folder’s own notes', () => {
  it('come once to each reader: a helper that read there first doesn’t keep them from the agent', async () => {
    const { session, root } = demo();
    write(root, 'api/AGENTS.md', 'Use snake_case here.');
    write(root, 'api/a.py', 'x = 1\n');
    write(root, 'api/b.py', 'y = 1\n');
    const read = async (file, by) => /Use snake_case here/.test((await session.callTool('read_file', { path: file }, { by })).text);
    assert.equal(await read('api/a.py', look), true);
    assert.equal(await read('api/b.py', look), false);
    assert.equal(await read('api/a.py', { id: 'r1' }), true, 'the agent’s own first read');
    assert.equal(await read('api/b.py', { id: 'r1' }), false);
    assert.equal(await read('api/a.py', { id: 'r2' }), true, 'the next reply starts without the last one’s results');
    for (let i = 0; i < 200; i++) await read('api/a.py', { id: `many-${i}` });
    assert.ok(session.readers.size <= 60);
  });
});
