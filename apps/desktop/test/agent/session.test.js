'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const { AgentSession } = require('../../src/agent/session');
const { temp, write, node, trySymlink } = require('./helpers');

describe('a session', () => {
  const approvals = [];
  const session = (root, answers, extra = {}) => {
    const queue = [...answers];
    return new AgentSession({
      root,
      name: 'demo',
      approve: async request => {
        approvals.push(request);
        return queue.shift() ?? 'deny';
      },
      ...extra,
    });
  };

  it('reads freely, without asking anyone', async () => {
    const root = temp();
    write(root, 'a.txt', 'hello');
    const before = approvals.length;
    const s = session(root, []);
    assert.equal((await s.callTool('read_file', { path: 'a.txt' })).ok, true);
    assert.equal((await s.callTool('list_directory', {})).ok, true);
    assert.equal((await s.callTool('find_files', { pattern: '*.txt' })).ok, true);
    assert.equal((await s.callTool('search_text', { pattern: 'hello' })).ok, true);
    assert.equal(approvals.length, before);
  });

  it('turns every failure into a result the model can read, never a crash', async () => {
    const s = session(temp(), []);
    const missing = await s.callTool('read_file', { path: 'nope.txt' });
    assert.equal(missing.ok, false);
    assert.match(missing.text, /no file or folder/);
    assert.equal((await s.callTool('format_disk', {})).ok, false);
    assert.equal((await s.callTool('read_file', null)).ok, false);
    assert.equal((await s.callTool('read_file', [])).ok, false);
  });

  it('asks before an edit, and changes nothing if the answer is no', async () => {
    const root = temp();
    const target = write(root, 'a.txt', 'one two');
    const s = session(root, ['deny']);
    await s.callTool('read_file', { path: 'a.txt' });
    const result = await s.callTool('edit_file', { path: 'a.txt', old_string: 'one', new_string: '1' });
    assert.equal(result.ok, false);
    assert.equal(result.display.denied, true);
    assert.match(result.text, /didn’t allow/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'one two');
    const asked = approvals[approvals.length - 1];
    assert.equal(asked.kind, 'edit');
    assert.match(asked.title, /Edit a\.txt\?/);
    assert.match(asked.detail, /\+1 −1/);
  });

  it('applies an approved edit, and remembers “this session” for later ones', async () => {
    const root = temp();
    const target = write(root, 'a.txt', 'one two three');
    const s = session(root, ['session']);
    await s.callTool('read_file', { path: 'a.txt' });
    const first = await s.callTool('edit_file', { path: 'a.txt', old_string: 'one', new_string: '1' });
    assert.equal(first.ok, true);
    assert.equal(first.display.kind, 'edit');
    const asked = approvals.length;
    const second = await s.callTool('edit_file', { path: 'a.txt', old_string: 'two', new_string: '2' });
    assert.equal(second.ok, true);
    assert.equal(approvals.length, asked, 'no second question');
    assert.equal(fs.readFileSync(target, 'utf8'), '1 2 three');
    const created = await s.callTool('write_file', { path: 'b/new.txt', content: 'hi' });
    assert.equal(created.display.kind, 'create');
    assert.equal(fs.readFileSync(path.join(root, 'b/new.txt'), 'utf8'), 'hi');
  });

  it('treats a dismissed dialog as no', async () => {
    const root = temp();
    const s = session(root, ['cancel']);
    assert.equal((await s.callTool('write_file', { path: 'x.txt', content: 'x' })).ok, false);
    assert.ok(!fs.existsSync(path.join(root, 'x.txt')));
  });

  it('asks before running a command, and doesn’t run it if refused', async () => {
    const root = temp();
    const s = session(root, ['deny']);
    const marker = path.join(root, 'ran.txt');
    const result = await s.callTool('run_command', { command: node(`require('fs').writeFileSync('ran.txt','x')`) });
    assert.equal(result.ok, false);
    assert.ok(!fs.existsSync(marker));
    assert.equal(approvals[approvals.length - 1].kind, 'command');
  });

  it('runs an approved command in the project, with its output and exit code', async () => {
    const root = temp();
    const s = session(root, ['once']);
    const result = await s.callTool('run_command', { command: node(`console.log('hello from', require('path').basename(process.cwd())); process.exit(3)`) });
    assert.equal(result.ok, true);
    assert.match(result.text, /hello from /);
    assert.match(result.text, /exited with code 3/);
    assert.equal(result.display.exitCode, 3);
  });

  it('remembers an exact command for the session, but not a different one', async () => {
    const root = temp();
    const s = session(root, ['session', 'deny']);
    const command = node(`console.log(1)`);
    await s.callTool('run_command', { command });
    const asked = approvals.length;
    assert.equal((await s.callTool('run_command', { command })).ok, true);
    assert.equal(approvals.length, asked);
    assert.equal((await s.callTool('run_command', { command: node(`console.log(2)`) })).ok, false);
    assert.equal(approvals.length, asked + 1);
  });

  it('hides credentials from commands', async () => {
    const root = temp();
    const s = session(root, ['once'], { env: { ...process.env, QUO_TEST_TOKEN: 'hunter2', QUO_TEST_PLAIN: 'visible' } });
    const result = await s.callTool('run_command', { command: node(`console.log(process.env.QUO_TEST_TOKEN || 'no token', process.env.QUO_TEST_PLAIN)`) });
    assert.match(result.text, /no token visible/);
    assert.ok(!result.text.includes('hunter2'));
  });

  it('ends its wait for a command that runs too long (which then carries on in the background: pastLimit.test.js)', async () => {
    const s = session(temp(), ['once']);
    const started = Date.now();
    const result = await s.callTool('run_command', { command: node(`setTimeout(() => {}, 60000)`), timeout_seconds: 1 });
    assert.equal(result.ok, true);
    assert.match(result.text, /still running after 1s/);
    assert.ok(Date.now() - started < 15000);
    s.close();
  });

  it('stops a command when the turn is stopped', async () => {
    const s = session(temp(), ['once']);
    const controller = new AbortController();
    const pending = s.callTool('run_command', { command: node(`setTimeout(() => {}, 60000)`) }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 400);
    const result = await pending;
    assert.equal(result.display.aborted, true);
  });

  it('keeps the middle out of very long output, and removes secrets from it', async () => {
    const s = session(temp(), ['once']);
    const result = await s.callTool('run_command', { command: node(`console.log('a'.repeat(50000)); console.log('gh' + 'p_' + 'q'.repeat(36))`) });
    assert.match(result.text, /characters cut/);
    assert.ok(result.text.length < 40000);
    assert.ok(!result.text.includes('ghp_'));
  });

  it('keeps reference repositories read-only and requires opening them first', async () => {
    const s = session(temp(), []);
    const unopened = await s.callTool('read_file', { repo: 'facebook/react', path: 'README.md' });
    assert.match(unopened.text, /Open facebook\/react first/);
    const write = await s.callTool('write_file', { repo: 'facebook/react', path: 'x', content: 'x' });
    assert.match(write.text, /read-only/);
    const unavailable = await s.callTool('open_repo', { repo: 'facebook/react' });
    assert.equal(unavailable.ok, false);
  });

  it('keeps working however many tools a long session has used (the step limit in Settings is the only limit)', async () => {
    const s = session(temp(), []);
    for (let i = 0; i < 600; i++) assert.equal((await s.callTool('list_directory', {})).ok, true);
  });
});

describe('a session for a small context window', () => {
  const lines = count => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n');
  const session = (root, compact) => new AgentSession({ root, name: 'demo', compact, approve: async () => 'once' });

  it('reads shorter pages, and says how to read on', async () => {
    const root = temp();
    write(root, 'big.txt', lines(1000));
    const full = await session(root, false).callTool('read_file', { path: 'big.txt' });
    const small = await session(root, true).callTool('read_file', { path: 'big.txt' });
    assert.match(full.text, /lines 1-400 of 1000/);
    assert.match(small.text, /lines 1-150 of 1000/);
    assert.match(small.text, /Read on with start_line=151/);
  });

  it('cuts what a search or a long line of output may return, and lists fewer entries', async () => {
    const root = temp();
    for (let i = 0; i < 200; i++) write(root, `src/file${i}.txt`, `needle ${'x'.repeat(300)}\n`);
    const small = session(root, true);
    assert.ok((await small.callTool('find_files', { pattern: '**/*.txt' })).text.split('\n').length <= 82);
    const search = await small.callTool('search_text', { pattern: 'needle', max_results: 100 });
    assert.ok(search.text.length <= 10_100, `search output was ${search.text.length} characters`);
    assert.ok((await small.callTool('list_directory', { path: 'src' })).text.split('\n').length <= 123);
    assert.ok((await session(root, false).callTool('list_directory', { path: 'src' })).text.split('\n').length > 123);
  });

  it('keeps less of a long command’s output', async () => {
    const root = temp();
    const command = node('process.stdout.write(\\"y\\".repeat(30000))');
    const big = await session(root, false).callTool('run_command', { command });
    const small = await session(root, true).callTool('run_command', { command });
    assert.ok(small.text.length < big.text.length, `${small.text.length} should be less than ${big.text.length}`);
    assert.ok(small.text.length < 9000);
    assert.match(small.text, /characters cut/);
  });
});
