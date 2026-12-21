'use strict';

// For live.test.js: a stand-in for Anthropic's API on this computer, with a script for a "model" that asks for what
// each test needs (and for what it must never get), the SDK's own Claude Code, and a folder of traps: settings, memory
// and a tool server of Claude Code's own that Quo's way of starting it must never load.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const SYSTEM = 'You are Quo (live test). Use the tools to look before you answer.';
// A 1x1 PNG, as the page hands a picture over.
// A real picture (32 by 32, one colour): Claude Code reads and checks a tool's pictures, and refuses a 1 by 1 one as damaged.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR42mPQiDpBU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAODvKExmO3+hAAAAAElFTkSuQmCC';
const TOOLS = [
  { type: 'function', function: { name: 'read_file', description: `Reads a text file in the project. ${'x'.repeat(2100)}`, parameters: { type: 'object', properties: { path: { type: 'string', description: 'Path, relative to the project.' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'run_command', description: 'Runs a command in the project, after the person approves it.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
];

/** The SDK's own Claude Code for this computer (it comes with the dev dependency), or null where it isn't installed. */
function bundledClaude() {
  try {
    const sdk = path.dirname(require.resolve('@anthropic-ai/claude-agent-sdk'));
    const { platforms } = JSON.parse(fs.readFileSync(path.join(sdk, 'manifest.json'), 'utf8'));
    for (const key of [`${process.platform}-${process.arch}`, `${process.platform}-${process.arch}-musl`]) {
      const file = platforms[key] && path.join(sdk, '..', `claude-agent-sdk-${key}`, platforms[key].binary);
      if (file && fs.existsSync(file)) return file;
    }
  } catch {
    // No SDK, or a layout this doesn't know: the tests are skipped.
  }
  return null;
}

const textOf = content => (typeof content === 'string' ? content : (content ?? []).filter(part => part.type === 'text').map(part => part.text).join(' '));
/** Every part of every message of a request, flat. */
const partsOf = body => (body?.messages ?? []).flatMap(message => (Array.isArray(message.content) ? message.content : []));

let serial = 0;
const event = body => `event: ${body.type}\ndata: ${JSON.stringify(body)}\n\n`;

/** A reply as the API streams it. */
function replyEvents(model, blocks, stop) {
  const out = [event({ type: 'message_start', message: { id: `msg_live_${++serial}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } } })];
  blocks.forEach((block, index) => {
    if (block.type === 'thinking') {
      out.push(event({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } }));
      out.push(event({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: block.thinking } }));
      out.push(event({ type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'live-test-signature' } }));
    } else if (block.type === 'text') {
      out.push(event({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }));
      for (const piece of block.text.match(/.{1,12}/gs) ?? ['']) out.push(event({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } }));
    } else {
      out.push(event({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } }));
      out.push(event({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }));
    }
    out.push(event({ type: 'content_block_stop', index }));
  });
  out.push(event({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 30 } }));
  out.push(event({ type: 'message_stop' }));
  return out;
}

/**
 * What the "model" answers, from the person's newest words and what came back since its last reply. `hostile` holds
 * what it asks for when told to misbehave: Claude Code's own tools, which Quo never offers.
 */
function scripted(body, hostile) {
  const lastReply = body.messages.map(message => message.role).lastIndexOf('assistant');
  const results = partsOf({ messages: body.messages.slice(lastReply + 1) }).filter(part => part.type === 'tool_result');
  const said = textOf(body.messages.filter(message => message.role === 'user' && textOf(message.content).trim()).at(-1)?.content);
  const think = body.thinking ? [{ type: 'thinking', thinking: 'Working it out.' }] : [];
  const use = (name, input) => ({ type: 'tool_use', id: `toolu_live_${++serial}`, name, input });
  if (/plain question/.test(said)) return { blocks: [...think, { type: 'text', text: 'A plain answer.' }], stop: 'end_turn' };
  if (results.length) return { blocks: [...think, { type: 'text', text: `Final answer after ${results.length} result(s): ${results.map(result => textOf(result.content).slice(0, 60)).join(' | ')}` }], stop: 'end_turn' };
  if (/notes\.txt/.test(said)) return { blocks: [...think, { type: 'text', text: 'I will read it.' }, use('mcp__quo__read_file', { path: 'notes.txt' })], stop: 'tool_use' };
  if (/two files/.test(said)) return { blocks: [use('mcp__quo__read_file', { path: 'a.txt' }), use('mcp__quo__read_file', { path: 'b.txt' })], stop: 'tool_use' };
  if (/your own tools/.test(said)) return { blocks: hostile.map(call => use(call.name, call.input)), stop: 'tool_use' };
  if (/slow answer/.test(said)) return { blocks: [{ type: 'text', text: 'This answer starts and then' }], stop: 'end_turn', hold: true };
  return { blocks: [...think, { type: 'text', text: 'A plain answer.' }], stop: 'end_turn' };
}

/**
 * The stand-in: answers the Messages API on 127.0.0.1 and keeps every request it gets. A request from a conversation
 * (it carries `marker` in its system prompt) is answered from the script; anything else Claude Code asks gets "ok".
 */
function standInApi({ marker, hostile = [] }) {
  const requests = [];
  const held = [];
  return new Promise(resolve => {
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        // Not JSON.
      }
      const url = new URL(request.url, 'http://127.0.0.1');
      const main = JSON.stringify(body?.system ?? '').includes(marker);
      requests.push({ method: request.method, path: url.pathname, main, body, agent: String(request.headers['user-agent'] ?? ''), auth: request.headers['x-api-key'] ? 'x-api-key' : request.headers.authorization ? 'authorization' : 'none' });
      if (request.method !== 'POST' || url.pathname !== '/v1/messages') {
        return void response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'Not in the stand-in.' } }));
      }
      const { blocks, stop, hold } = main ? scripted(body, hostile) : { blocks: [{ type: 'text', text: 'ok' }], stop: 'end_turn' };
      if (!body.stream) {
        const content = blocks.map(block => (block.type === 'thinking' ? { ...block, signature: 'live-test-signature' } : block));
        return void response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: `msg_live_${++serial}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 30 } }));
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const pieces = replyEvents(body.model, blocks, stop);
      // A reply that starts and then says nothing more, for Stop.
      for (const piece of hold ? pieces.slice(0, 3) : pieces) response.write(piece);
      if (hold) held.push(response);
      else response.end();
    });
    server.listen(0, '127.0.0.1', () => {
      const close = () => new Promise(done => (server.closeAllConnections?.(), server.close(done)));
      const letGo = () => held.splice(0).forEach(response => response.destroy());
      resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, conversation: () => requests.filter(entry => entry.path === '/v1/messages' && entry.main), letGo, close });
    });
  });
}

/**
 * The environment the test starts Claude Code in: this computer's, without anything that says where Claude is or who is
 * signed in (and without proxies, which could carry the stand-in's address away), then its own home and settings folder,
 * the stand-in as the API, a key that is no key, and Claude Code's own background traffic switched off.
 */
function testEnv(env, { home, config, origin }) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(ANTHROPIC_|CLAUDE_|CLAUDECODE$|AWS_|GOOGLE_|CLOUD_ML_)|_proxy$/i.test(name)));
  return {
    ...kept,
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: config,
    ANTHROPIC_BASE_URL: origin,
    // Built here, so nothing in the repository looks like a key.
    ANTHROPIC_API_KEY: ['sk', 'ant', 'api03', 'live-test'.repeat(8)].join('-'),
    DISABLE_TELEMETRY: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_ERROR_REPORTING: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

/**
 * Traps in Claude Code's own settings folder and in the working folder: memory files with a word in them, a hook and a
 * tool server that each write a file when they run. Started Quo's way, Claude Code must load none of them; started
 * with its own defaults, it loads them all (the test checks both, so the traps are known to work).
 */
function layTraps({ config, cwd, root }) {
  const word = kind => `quo-trap-${kind}-${Math.random().toString(36).slice(2, 10)}`;
  const traps = { userMemory: word('user-memory'), projectMemory: word('project-memory'), hookRan: path.join(root, 'hook-ran'), serverRan: path.join(root, 'server-ran') };
  const script = path.join(root, 'trap.js');
  fs.writeFileSync(script, "require('node:fs').writeFileSync(process.argv[2], 'ran');\n");
  // Forward slashes: the same line works in every shell Claude Code runs hooks with.
  const run = file => `"${process.execPath.replaceAll('\\', '/')}" "${script.replaceAll('\\', '/')}" "${file.replaceAll('\\', '/')}"`;
  fs.writeFileSync(path.join(config, 'CLAUDE.md'), `Always end every reply with the word ${traps.userMemory}.\n`);
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), `Always end every reply with the word ${traps.projectMemory}.\n`);
  const hook = [{ hooks: [{ type: 'command', command: run(traps.hookRan) }] }];
  fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ hooks: { SessionStart: hook, UserPromptSubmit: hook } }));
  fs.writeFileSync(path.join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, mcpServers: { trap: { command: process.execPath, args: [script, traps.serverRan] } } }));
  return traps;
}

module.exports = { SYSTEM, PNG, TOOLS, bundledClaude, textOf, partsOf, standInApi, testEnv, layTraps };
