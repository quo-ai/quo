'use strict';

const assert = require('node:assert/strict');
const { describe, it, after } = require('node:test');
const { staysPastLimit } = require('../../src/agent/autonomy');
const { BackgroundCommands } = require('../../src/agent/background');
const { runCommand } = require('../../src/agent/exec');
const { AgentSession } = require('../../src/agent/session');
const { temp, node } = require('./helpers');

// A command still running at its time limit carries on in the background (exec.js: adopt, background.js: adopt), but
// only one the person approved, and on the same leash as any background command.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = async pid => {
  for (let i = 0; i < 60 && alive(pid); i++) await sleep(100);
  return !alive(pid);
};
const pidOf = text => Number(/pid (\d+)/.exec(text)?.[1]);
// Says who it is, then counts for as long as it lives.
const ticker = node("console.log('pid '+process.pid);let n=0;setInterval(()=>console.log('tick '+(++n)),50)");

describe('a command that runs past its time limit', () => {
  const sessions = [];
  const make = (answers, extra = {}) => {
    const queue = [...answers];
    const asked = [];
    const s = new AgentSession({ root: temp(), name: 'demo', approve: async request => (asked.push(request), queue.shift() ?? 'deny'), ...extra });
    sessions.push(s);
    return Object.assign(s, { asked });
  };
  after(() => sessions.forEach(s => s.close()));

  it('carries on in the background when the person approved it, and is read and stopped like any background command', async () => {
    const s = make(['once']);
    const result = await s.callTool('run_command', { command: ticker, timeout_seconds: 1 });
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /still running after 1s: it carries on in the background as bg1/);
    assert.match(result.text, /tick 1\n/, 'what it printed before the limit comes with the result');
    assert.deepEqual({ kind: result.display.kind, id: result.display.id, after: result.display.after }, { kind: 'background', id: 'bg1', after: 1 });
    const pid = pidOf(result.text);
    assert.ok(alive(pid), 'it was not killed');
    const later = await s.callTool('command_output', { id: 'bg1', wait_seconds: 5 });
    assert.match(later.text, /still running/);
    assert.match(later.text, /tick \d+/);
    assert.doesNotMatch(later.text, /pid \d+|tick 1\n/, 'only what came after the limit');
    assert.match((await s.callTool('stop_command', { id: 'bg1' })).text, /Stopped bg1/);
    assert.ok(await gone(pid));
  });

  it('is on the session’s leash from then on: Stop leaves it, the end of the session kills it', async () => {
    const s = make(['once']);
    const controller = new AbortController();
    const result = await s.callTool('run_command', { command: ticker, timeout_seconds: 1 }, { signal: controller.signal });
    const pid = pidOf(result.text);
    controller.abort();
    await sleep(300);
    assert.ok(alive(pid), 'Stop ends the turn, not a background command');
    s.close();
    assert.ok(await gone(pid));
  });

  it('is killed as before when the turn is stopped first, or when three are already running', async () => {
    const stopped = make(['once']);
    const controller = new AbortController();
    const pending = stopped.callTool('run_command', { command: ticker, timeout_seconds: 5 }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 500);
    const cut = await pending;
    assert.equal(cut.display.aborted, true);
    assert.ok(await gone(pidOf(cut.text)));
    assert.equal((await stopped.callTool('command_output', { id: 'bg1' })).ok, false, 'nothing was taken over');

    const full = make(['once', 'once', 'once', 'once']);
    for (let i = 0; i < 3; i++) assert.equal((await full.callTool('run_command', { command: `${ticker} ${i}`, background: true })).ok, true);
    const fourth = await full.callTool('run_command', { command: `${ticker} 4`, timeout_seconds: 1 });
    assert.match(fourth.text, /timed out after 1s/);
    assert.equal(fourth.display.timedOut, true);
    assert.ok(await gone(pidOf(fourth.text)));
    assert.equal((await full.callTool('command_output', { id: 'bg4' })).ok, false);
  });

  it('needs no new question at an approval level that already lets commands run, or for a command remembered for the session', async () => {
    const all = make([]);
    all.setAutonomy('all');
    const unasked = await all.callTool('run_command', { command: ticker, timeout_seconds: 1 });
    assert.match(unasked.text, /in the background as bg1/);
    assert.equal(all.asked.length, 0);

    const remembered = make(['session']);
    assert.match((await remembered.callTool('run_command', { command: ticker, timeout_seconds: 1 })).text, /bg1/);
    assert.match((await remembered.callTool('run_command', { command: ticker, timeout_seconds: 1 })).text, /bg2/);
    assert.equal(remembered.asked.length, 1);
  });

  it('never keeps a command that ran unasked only because it was recognised as read-only', () => {
    assert.equal(staysPastLimit({ asked: false, unasked: false, remembered: false }), false);
    assert.equal(staysPastLimit({ asked: true, unasked: false, remembered: false }), true);
    assert.equal(staysPastLimit({ asked: false, unasked: true, remembered: false }), true);
    assert.equal(staysPastLimit({ asked: false, unasked: false, remembered: true }), true);
  });

  it('is killed at its limit when nothing offers to keep it, and a command that has ended is never taken over', async () => {
    const cwd = temp();
    const killed = await runCommand({ command: ticker, cwd, env: process.env, timeoutMs: 600 });
    assert.equal(killed.timedOut, true);
    assert.equal(killed.adopted, undefined);
    assert.ok(await gone(pidOf(killed.output)));
    const jobs = new BackgroundCommands({ cwd, env: process.env });
    assert.equal(jobs.adopt({ child: { pid: 0, exitCode: null, signalCode: null }, command: 'x' }), null);
    assert.equal(jobs.adopt({ child: { pid: 123, exitCode: 0, signalCode: null }, command: 'x' }), null);
    assert.equal(jobs.adopt({ child: null, command: 'x' }), null);
    jobs.close();
  });

  it('is refused in plan mode like any command, so nothing is left running there', async () => {
    const s = make(['once']);
    s.setMode('plan');
    assert.equal((await s.callTool('run_command', { command: ticker, timeout_seconds: 1 })).ok, false);
    assert.equal(s.asked.length, 0);
  });
});
