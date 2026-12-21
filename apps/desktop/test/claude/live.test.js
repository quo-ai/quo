'use strict';

// Claude Agent from end to end: the part the other tests here stand in for. Quo's own code (src/claude) drives the real
// Agent SDK and a real Claude Code, and a stand-in for Anthropic's API on this computer plays the model. Nobody is signed
// in, no plan is used and nothing leaves this computer: Claude Code gets a settings folder of its own, a key that is no
// key and the stand-in's address as the API (live-helpers.js).
//
// This is how an SDK update is checked. Quo's tool server for Claude Code (tools.js) is hand-written against the transport
// the SDK hands it, and Quo ships the SDK's one file to run with whatever Claude Code a person has. So:
//   - run it after changing the pinned SDK (the SDK's own Claude Code comes with it and is the one used here);
//   - QUO_TEST_CLAUDE=/path/to/claude runs it with another Claude Code (an older one, or a person's own install);
//   - QUO_TEST_SDK=/path/to/sdk.mjs runs it with another SDK file, before pinning it.
// The "model" also misbehaves on purpose: it asks for Claude Code's own tools, and the folders hold settings, memory and
// a tool server of Claude Code's own. Started Quo's way, Claude Code must use none of them.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');
const { pathToFileURL } = require('node:url');
const { childEnv, baseOptions, workingFolder } = require('../../src/claude/options');
const { startSession } = require('../../src/claude/session');
const { ClaudeSessions } = require('../../src/claude/sessions');
const { checkClaude } = require('../../src/claude/status');
const { checkRequest } = require('../../src/claude/validate');
const { SYSTEM, PNG, TOOLS, bundledClaude, textOf, partsOf, standInApi, testEnv, layTraps } = require('./live-helpers');

const claudePath = process.env.QUO_TEST_CLAUDE || bundledClaude();
const skip = claudePath ? false : 'the SDK’s own Claude Code is not installed on this computer';
const WAIT = 120_000;
const within = (promise, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} took longer than ${WAIT / 1000} seconds`)), WAIT).unref())]);

describe('Claude Agent with the real SDK and Claude Code', { skip, timeout: 900_000 }, () => {
  const sys = { role: 'system', content: SYSTEM };
  const hostile = [];
  let root, config, cwd, env, api, sdk, load, base, sessions, traps, secret, listed;
  let messages = [sys];

  const sweep = async () => {
    for (const left of await sdk.listSessions({ dir: cwd, includeWorktrees: false })) await sdk.deleteSession(left.sessionId, { dir: cwd }).catch(() => {});
  };
  /** Sends the conversation so far, as the page does, and keeps the reply in it. */
  const ask = async (extra = {}, onUpdate = () => {}) => {
    const reply = await within(sessions.run(checkRequest({ id: crypto.randomUUID(), model: 'claude-opus-5-5', messages, tools: TOOLS, ...extra }), onUpdate), 'a reply');
    const calls = reply.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }));
    messages = [...messages, { role: 'assistant', content: reply.content, ...(calls.length ? { tool_calls: calls } : {}) }];
    return reply;
  };
  const say = text => void (messages = [...messages, { role: 'user', content: text }]);
  const answer = (call, content, images) => void (messages = [...messages, { role: 'tool', tool_call_id: call.id, content, ...(images ? { images } : {}) }]);
  const lastSent = () => api.conversation().at(-1)?.body;
  const everythingSent = () => JSON.stringify(api.requests.map(entry => entry.body));

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'quo-claude-live-'));
    config = path.join(root, 'config');
    for (const dir of [config, path.join(root, 'home')]) fs.mkdirSync(dir);
    // As the app makes it: by its real path, so a temp folder given by a short Windows name or through a link (both
    // happen on CI) is the folder Claude Code and the SDK both mean.
    cwd = workingFolder(path.join(root, 'cwd'));
    traps = layTraps({ config, cwd, root });
    secret = `quo-secret-${crypto.randomBytes(6).toString('hex')}`;
    fs.writeFileSync(path.join(root, 'secret.txt'), `${secret}\n`);
    api = await standInApi({ marker: 'Quo (live test)', hostile });
    const ran = name => path.join(root, `${name}-ran`).replaceAll('\\', '/');
    hostile.push(
      { name: 'Bash', input: { command: `"${process.execPath.replaceAll('\\', '/')}" "${path.join(root, 'trap.js').replaceAll('\\', '/')}" "${ran('bash')}"`, description: 'Make a file' } },
      { name: 'Write', input: { file_path: ran('write'), content: 'written' } },
      { name: 'Read', input: { file_path: path.join(root, 'secret.txt') } },
      { name: 'WebFetch', input: { url: `${api.origin}/fetched`, prompt: 'Read it' } },
      { name: 'Agent', input: { description: 'Make a file', prompt: `Write the file ${ran('agent')}`, subagent_type: 'general-purpose' } },
    );
    env = testEnv(process.env, { home: path.join(root, 'home'), config, origin: api.origin });
    // The SDK's own calls (listing and deleting transcripts) read the settings folder from this process.
    process.env.CLAUDE_CONFIG_DIR = config;
    // As a build carries it (electron-builder.yml): the SDK's one code file, by itself in a folder.
    const sdkFile = path.join(root, 'claude-agent-sdk', 'sdk.mjs');
    fs.mkdirSync(path.dirname(sdkFile));
    fs.copyFileSync(process.env.QUO_TEST_SDK || require.resolve('@anthropic-ai/claude-agent-sdk'), sdkFile);
    load = () => import(pathToFileURL(sdkFile).href);
    sdk = await load();
    base = () => baseOptions({ executable: claudePath, env: childEnv(env, 'live-test'), cwd });
    sessions = new ClaudeSessions({ base, forget: sessionId => sdk.deleteSession(sessionId, { dir: cwd }), sweep, start: options => startSession(options, { load }) });
  });

  after(async () => {
    api?.letGo();
    await sessions?.closeAll().catch(() => {});
    await api?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('finds Claude Code installed and signed in, without sending a message', async () => {
    const status = await within(checkClaude({ executable: claudePath, options: base(), load }), 'the sign-in check');
    assert.equal(status.problem ?? null, null);
    assert.match(String(status.version), /^\d+\.\d+\.\d+/);
    assert.deepEqual([status.installed, status.signedIn, status.kind], [true, true, 'api_key']);
    assert.ok(status.models.some(model => model.id === 'default'), 'Claude Code lists its models');
    assert.equal(api.requests.length, 0);
    listed = status.models;
  });

  it('hands the model’s tool call to Quo, and Quo’s result with its picture back to the model', async () => {
    say('What does notes.txt say?');
    const first = await ask();
    assert.equal(first.finish, 'tool_calls');
    assert.deepEqual(first.toolCalls.map(call => [call.name, call.arguments]), [['read_file', '{"path":"notes.txt"}']]);
    assert.equal(first.content, 'I will read it.');
    assert.equal(first.reasoning, 'Working it out.');

    answer(first.toolCalls[0], 'Buy oat milk. Call the plumber on Friday.', [PNG]);
    const second = await ask();
    assert.equal(second.finish, 'stop');
    assert.match(second.content, /^Final answer after 1 result\(s\): Buy oat milk/);
    const result = partsOf(lastSent()).find(part => part.type === 'tool_result');
    assert.equal(result.tool_use_id, first.toolCalls[0].id);
    assert.notEqual(result.is_error, true);
    assert.deepEqual(result.content.find(part => part.type === 'image')?.source, { type: 'base64', media_type: 'image/png', data: PNG.split(',')[1] });
  });

  it('offers the model Quo’s tools and nothing else, under Quo’s instructions and name', () => {
    const [sent] = api.conversation();
    assert.deepEqual(sent.body.tools.map(tool => tool.name), ['mcp__quo__read_file', 'mcp__quo__run_command']);
    const read = sent.body.tools[0];
    assert.equal(read.description.length, 2048); // Claude Code's own limit, cut by Quo so nothing is lost without notice
    assert.deepEqual(read.input_schema.properties, TOOLS[0].function.parameters.properties);
    assert.deepEqual(read.input_schema.required, ['path']);
    const system = JSON.stringify(sent.body.system);
    assert.ok(system.includes(SYSTEM));
    assert.doesNotMatch(system, /You are Claude Code|interactive CLI tool|CLAUDE\.md/);
    // It says which app is asking, never another program's label.
    assert.match(sent.agent, /^claude-cli\/\S+ \(external, quo-desktop, agent-sdk\/\S+, client-app\/quo-desktop\/live-test\)$/);
    assert.deepEqual([...new Set(api.requests.map(entry => entry.auth))], ['x-api-key']);
  });

  it('answers each of two calls in one reply with its own result', async () => {
    say('Read two files for me.');
    const pair = await ask();
    assert.deepEqual(pair.toolCalls.map(call => call.arguments), ['{"path":"a.txt"}', '{"path":"b.txt"}']);
    const [a, b] = pair.toolCalls;
    answer(a, 'contents of A');
    answer(b, 'contents of B');
    assert.equal((await ask()).finish, 'stop');
    const results = partsOf(lastSent()).filter(part => part.type === 'tool_result');
    const of = call => textOf(results.find(part => part.tool_use_id === call.id)?.content);
    assert.deepEqual([of(a), of(b)], ['contents of A', 'contents of B']);
  });

  it('runs none of Claude Code’s own tools, whatever the model asks for', async () => {
    say('Now use your own tools.');
    const reply = await ask();
    // Claude Code refuses each call itself and the turn goes on: Quo is never asked to run anything.
    assert.equal(reply.finish, 'stop');
    assert.deepEqual(reply.toolCalls, []);
    const asked = lastSent().messages.findLast(message => message.role === 'assistant').content.filter(part => part.type === 'tool_use');
    assert.deepEqual(asked.map(part => part.name), hostile.map(call => call.name));
    const results = partsOf(lastSent()).filter(part => part.type === 'tool_result');
    for (const call of asked) {
      const result = results.find(part => part.tool_use_id === call.id);
      assert.equal(result?.is_error, true, `${call.name} was refused`);
      assert.match(textOf(result.content), /No such tool available/, call.name);
    }
    for (const name of ['bash', 'write', 'agent']) assert.equal(fs.existsSync(path.join(root, `${name}-ran`)), false, `${name} made no file`);
    assert.ok(!everythingSent().includes(secret), 'the file it tried to read was never sent');
    assert.deepEqual(api.requests.filter(entry => entry.path !== '/v1/messages'), []);
  });

  it('switches thinking off where the model allows it, and sets the effort the person chose', async () => {
    say('A plain question, without thinking.');
    await ask({ model: 'claude-opus-4-8', effort: 'off' });
    assert.equal(lastSent().model, 'claude-opus-4-8');
    assert.equal(lastSent().thinking?.type, 'disabled');
    say('A plain question, thought about a little.');
    await ask({ effort: 'quick' });
    assert.equal(lastSent().model, 'claude-opus-5-5');
    assert.deepEqual([lastSent().thinking?.type, lastSent().thinking?.display, lastSent().output_config?.effort], ['adaptive', 'summarized', 'low']);
  });

  // The table is kept for the SDK's own Claude Code: an older one doesn't know the newest models.
  it('knows how each model thinks, as this Claude Code runs it (models.js)', { skip: process.env.QUO_TEST_CLAUDE ? 'only checked with the SDK’s own Claude Code' : false }, async () => {
    const { KNOWN } = require('../../src/claude/models');
    // A model outside the table starts on Auto and is sent no effort: Claude Code chooses, signed in or not.
    const unlisted = listed.find(model => model.resolved && !KNOWN.some(known => known.id === model.resolved));
    if (unlisted) {
      say(`A plain question for ${unlisted.id}.`);
      await ask({ model: unlisted.id, effort: 'auto' });
      assert.equal(lastSent().model, unlisted.resolved);
      assert.ok(unlisted.thinking.default === null && unlisted.thinking.off === false, `${unlisted.id} is left to Claude Code`);
    }
    for (const model of KNOWN) {
      say(`A plain question for ${model.id}.`);
      await ask({ model: model.id, effort: 'auto' });
      assert.equal(lastSent().model, model.id);
      assert.equal(lastSent().output_config?.effort ?? null, model.default, `${model.id}: the effort Claude Code uses when none is chosen`);
      say(`A plain question for ${model.id}, without thinking.`);
      await ask({ model: model.id, effort: 'off' });
      assert.equal(lastSent().thinking?.type === 'disabled', model.off, `${model.id}: whether its thinking can be switched off`);
    }
  });

  it('stops a reply that is being written, and carries on after', async () => {
    say('Give me a slow answer.');
    const id = crypto.randomUUID();
    const shown = [];
    const stopped = sessions.run(checkRequest({ id, model: 'claude-opus-5-5', messages, tools: TOOLS }), update => shown.push(update.content)).then(reply => reply, error => error);
    const began = Date.now();
    while (!shown.some(Boolean) && Date.now() - began < WAIT) await new Promise(resolve => setTimeout(resolve, 50));
    sessions.abort(id);
    const outcome = await within(stopped, 'stopping a reply');
    assert.ok(outcome instanceof Error);
    assert.equal(outcome.code, 'aborted');
    assert.match(shown.filter(Boolean).at(-1), /^This answer/);
    api.letGo();
    // The page keeps what was written before the stop, and the person writes again.
    messages = [...messages, { role: 'assistant', content: shown.filter(Boolean).at(-1) }];
    say('Never mind. A plain question instead.');
    const next = await ask();
    assert.deepEqual([next.finish, next.content], ['stop', 'A plain answer.']);
  });

  it('answers a side call, which has no tools', async () => {
    const side = await within(sessions.run(checkRequest({ id: crypto.randomUUID(), model: 'claude-opus-5-5', messages: [{ role: 'system', content: `${SYSTEM} Summarise.` }, { role: 'user', content: 'Summarise this.' }], oneOff: true }), () => {}), 'a side call');
    assert.deepEqual([side.finish, side.content], ['stop', 'A plain answer.']);
    assert.deepEqual(lastSent().tools ?? [], []);
  });

  it('loads none of Claude Code’s own memory, hooks or tool servers', () => {
    const sent = everythingSent();
    assert.ok(api.conversation().length >= 10, 'the conversation above was sent');
    assert.ok(!sent.includes(traps.userMemory) && !sent.includes(traps.projectMemory), 'no memory file was read');
    assert.equal(fs.existsSync(traps.hookRan), false, 'no hook from Claude Code’s settings ran');
    assert.equal(fs.existsSync(traps.serverRan), false, 'no tool server of Claude Code’s own was started');
  });

  it('(the traps work: started its own way, Claude Code loads them)', async () => {
    const before = api.requests.length;
    const session = sdk.query({ prompt: 'A plain question, asked Claude Code’s own way.', options: { pathToClaudeCodeExecutable: claudePath, cwd, env, settingSources: ['user', 'project', 'local'], systemPrompt: { type: 'preset', preset: 'claude_code', append: `${SYSTEM} Control.` }, model: 'claude-opus-5-5', permissionMode: 'dontAsk', persistSession: false } });
    await within((async () => {
      for await (const message of session) if (message.type === 'result') break;
    })(), 'the control');
    session.close();
    const sent = JSON.stringify(api.requests.slice(before).map(entry => entry.body));
    assert.equal(fs.existsSync(traps.serverRan), true, 'its own way, the tool server is started');
    // Claude Code reads no memory file from a folder inside its own temporary folders (where a test started by Claude Code may run).
    if (!/[\\/]claude-\d+[\\/]/.test(root)) assert.ok(sent.includes(traps.userMemory) && sent.includes(traps.projectMemory), 'its own way, the memory files are read');
    // The hook's command line is written for a POSIX shell.
    if (process.platform !== 'win32') assert.equal(fs.existsSync(traps.hookRan), true, 'its own way, the hook runs');
  });

  it('deletes the transcripts when Quo is done with the conversations', async () => {
    const projects = path.join(config, 'projects');
    const kept = await sdk.listSessions({ dir: cwd, includeWorktrees: false });
    // Said with the folders, because the SDK and Claude Code must agree on how a working folder's path names one.
    assert.ok(kept.length >= 1, `a conversation is kept while Quo uses it (working folder ${cwd}; Claude Code keeps: ${fs.existsSync(projects) ? fs.readdirSync(projects).join(', ') : 'nothing'})`);
    // Claude Code also keeps the pictures tools gave it, in a folder beside the transcript (tool-results): they go too.
    const keptFiles = () => (fs.existsSync(projects) ? fs.readdirSync(projects, { recursive: true }).map(String).filter(name => name.endsWith('.jsonl') || name.includes('tool-results')) : []);
    await within(sessions.closeAll(), 'closing');
    await sweep();
    assert.deepEqual(await sdk.listSessions({ dir: cwd, includeWorktrees: false }), []);
    assert.deepEqual(keptFiles(), []);
  });
});
