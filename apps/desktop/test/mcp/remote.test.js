'use strict';

// Tool servers on the web (src/mcp/remote.js): reached only at the address the person approved, never through a
// redirect; both generations of the protocol; the server is given nothing but tool calls; what the page sees of one is
// its name and state. Each test tries to make it do otherwise.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { after, describe, it } = require('node:test');
const { readEntry } = require('../../src/mcp/config');
const { McpManager } = require('../../src/mcp/manager');
const { RemoteClient, headerParams, headerValue, paramHeaders, parseChallenge } = require('../../src/mcp/remote');
const { callWithApproval } = require('../../src/mcp/approve');
const { tempDir } = require('../tempdir');
const { closeAll, legacyServer, listen, modernServer } = require('./web-helpers');

const clients = [];
const managers = [];
const connect = (url, extra = {}) => {
  const client = new RemoteClient({ name: 'web', url, version: '1.9.0', ...extra });
  clients.push(client);
  return client;
};
const textOf = result => result.content.map(part => part.text).join('');
after(async () => {
  clients.forEach(client => client.close());
  managers.forEach(manager => manager.closeAll());
  await closeAll();
});

describe('an entry for a server on the web', () => {
  const entry = extra => readEntry('web', { url: 'https://mcp.example.com/mcp', ...extra });

  it('is an https address, or a plain one on this computer only', () => {
    assert.equal(entry().url, 'https://mcp.example.com/mcp');
    assert.equal(readEntry('web', { url: 'http://127.0.0.1:8080/mcp' }).url, 'http://127.0.0.1:8080/mcp');
    for (const url of ['http://mcp.example.com/mcp', 'http://192.168.1.5/mcp', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'example.com/mcp', '', 7, `https://example.com/${'a'.repeat(2100)}`]) assert.ok(readEntry('web', { url }).problem, String(url));
    assert.match(entry({ url: 'https://user:secret@mcp.example.com/mcp' }).problem, /user name or password/);
    assert.equal(entry({ url: 'https://mcp.example.com/mcp#token=abc' }).url, 'https://mcp.example.com/mcp');
  });

  it('can’t set the headers that say where a request goes or what it is, nor smuggle a second header in a value', () => {
    for (const name of ['Host', 'content-length', 'Cookie', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Mcp-Method', 'Mcp-Name', 'Mcp-Param-Region', 'Origin', 'Transfer-Encoding', 'bad name', 'bad:name', '']) assert.ok(entry({ headers: { [name]: 'x' } }).problem, name);
    for (const value of ['a\r\nX-Injected: 1', 'a\nb', 'a\0b', '', 7, null]) assert.ok(entry({ headers: { 'X-Token': value } }).problem, String(value));
    assert.ok(entry({ headers: { 'X-A': '1', 'x-a': '2' } }).problem);
    assert.deepEqual(entry({ headers: { 'X-Team': 'a', Authorization: 'Bearer abc' } }).headers, { Authorization: 'Bearer abc', 'X-Team': 'a' });
  });

  it('is one thing or the other, and only the kind Quo speaks', () => {
    assert.match(entry({ command: 'npx' }).problem, /not both/);
    assert.match(entry({ type: 'sse' }).problem, /older "sse"/);
    assert.ok(entry({ type: 'websocket' }).problem);
    assert.equal(entry({ type: 'http' }).remote, true);
  });

  it('needs approving again when its address, a header or its sign-in settings change', () => {
    const prints = [entry(), entry({ url: 'https://mcp.example.com/other' }), entry({ headers: { 'X-Team': 'a' } }), entry({ headers: { 'X-Team': 'b' } }), entry({ oauth: { clientId: 'abc' } }), entry({ oauth: { scopes: ['read'] } })].map(one => one.fingerprint);
    assert.equal(new Set(prints).size, prints.length);
    assert.ok(entry({ oauth: { clientId: 'has space' } }).problem);
    assert.ok(entry({ oauth: { scopes: ['a b'] } }).problem);
  });
});

describe('the current protocol', () => {
  it('needs no handshake: each request says its version, who is asking, and mirrors its method in a header', async () => {
    const server = await modernServer();
    const client = connect(server.url);
    await client.start();
    assert.equal(client.era, 'modern');
    assert.deepEqual(client.tools.map(tool => tool.name), ['echo', 'stream', 'needs input', 'regional', 'huge']);
    assert.equal(textOf(await client.call('echo', { text: 'hi' })), 'You said: hi');
    assert.ok(server.seen.every(one => one.body.method !== 'initialize'));
    const call = server.seen.at(-1);
    assert.equal(call.headers['mcp-method'], 'tools/call');
    assert.equal(call.headers['mcp-name'], 'echo');
    assert.equal(call.body.params._meta['io.modelcontextprotocol/clientInfo'].name, 'Quo');
  });

  it('reads an answer that comes as a stream, and answers nothing the server asks on it', async () => {
    const server = await modernServer();
    const client = connect(server.url);
    await client.start();
    assert.equal(textOf(await client.call('stream', {})), 'streamed');
    assert.ok(server.seen.every(one => one.body.method), 'Quo sent no answer to the server’s own request');
  });

  it('mirrors the parameters a tool asks for into headers, encoded when they aren’t plain, and leaves out a tool whose annotation breaks the rules', async () => {
    const server = await modernServer();
    const client = connect(server.url);
    await client.start();
    assert.ok(!client.tools.some(tool => tool.name === 'badly annotated'));
    assert.match(textOf(await client.call('regional', { region: 'us-west1', nested: { count: 42 } })), /raw header us-west1/);
    assert.match(textOf(await client.call('regional', { region: 'Hello, 世界' })), /raw header =\?base64\?SGVsbG8sIOS4lueVjA==\?=/);
    assert.match(textOf(await client.call('regional', {})), /raw header none/);
    // A tool name that isn't plain goes encoded too, and a value can't carry a second header.
    assert.equal(headerValue('needs input'), 'needs input');
    assert.equal(headerValue(' padded '), '=?base64?IHBhZGRlZCA=?=');
    assert.equal(headerValue('line1\r\nX-Injected: 1'), `=?base64?${Buffer.from('line1\r\nX-Injected: 1').toString('base64')}?=`);
    assert.equal(headerValue('=?base64?literal?='), '=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=');
    assert.deepEqual(paramHeaders([{ name: 'Count', path: ['count'], type: 'integer' }], { count: '42; drop' }), {});
    assert.equal(headerParams({ type: 'object', properties: { a: { type: 'number', 'x-mcp-header': 'A' } } }), null);
    assert.equal(headerParams({ type: 'object', properties: { a: { type: 'string', 'x-mcp-header': 'Bad Name' } } }), null);
    assert.equal(headerParams({ type: 'object', properties: { a: { type: 'string', 'x-mcp-header': 'X' }, b: { type: 'string', 'x-mcp-header': 'x' } } }), null);
    assert.equal(headerParams({ type: 'object', oneOf: [{ properties: { a: { type: 'string', 'x-mcp-header': 'A' } } }] }), null);
  });

  it('gives a tool that asks for the model, the person or folders nothing, and says so', async () => {
    const server = await modernServer();
    const client = connect(server.url);
    await client.start();
    const result = await client.call('needs input', {});
    assert.equal(result.isError, true);
    assert.match(textOf(result), /more input than Quo gives/);
  });

  it('stops reading an answer that is far too large', async () => {
    const server = await modernServer();
    const client = connect(server.url);
    await client.start();
    await assert.rejects(client.call('huge', {}), error => error.code === 'too_large');
  });
});

describe('the earlier protocol', () => {
  it('is fallen back to only when the server’s refusal is not one the current protocol defines', async () => {
    const server = await legacyServer();
    const client = connect(server.url);
    await client.start();
    assert.equal(client.era, 'legacy');
    assert.equal(client.protocol, '2025-06-18');
    assert.deepEqual(server.seen.map(one => one.body?.method).slice(0, 4), ['tools/list', 'initialize', 'notifications/initialized', 'tools/list']);
    assert.ok(server.seen.slice(2).every(one => one.headers['mcp-session-id'] === 'session-1'));
    // A server that speaks the current protocol and refuses for a reason of its own is not asked again the old way.
    const modern = await modernServer({ token: null });
    const strict = connect(modern.url);
    strict.meta = () => ({ 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }); // leaves out who is asking
    await assert.rejects(strict.start(), /Missing request metadata/);
    assert.ok(modern.seen.every(one => one.body.method !== 'initialize'));
  });

  it('answers the server’s ping and refuses everything else it asks for', async () => {
    const server = await legacyServer();
    const client = connect(server.url);
    await client.start();
    assert.equal(textOf(await client.call('echo', { text: 'hi' })), 'You said: hi');
    await new Promise(resolve => setTimeout(resolve, 200));
    const answers = server.seen.filter(one => one.body && one.body.method === undefined).map(one => one.body);
    assert.deepEqual(answers.find(answer => answer.id === 902), { jsonrpc: '2.0', id: 902, result: {} });
    for (const id of [900, 901]) assert.equal(answers.find(answer => answer.id === id).error.message, 'Quo does not offer this.');
  });

  it('starts a new session when the server forgot the old one, and ends its session when turned off', async () => {
    const server = await legacyServer();
    const client = connect(server.url);
    await client.start();
    server.state.expire = true;
    assert.equal(textOf(await client.call('echo', { text: 'again' })), 'You said: again');
    assert.equal(client.session, 'session-2');
    client.close();
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.ok(server.seen.some(one => one.method === 'DELETE' && one.headers['mcp-session-id'] === 'session-2'));
    await assert.rejects(client.call('echo', { text: 'x' }), error => error.code === 'stopped');
  });
});

describe('where requests go', () => {
  it('never follows a redirect, so headers and sign-ins reach no other address', async () => {
    const other = await modernServer();
    const { origin } = await listen(({ response }) => response.writeHead(307, { location: other.url }).end());
    const client = connect(`${origin}/mcp`, { headers: { Authorization: 'Bearer secret-token' } });
    await assert.rejects(client.start(), error => error.code === 'redirect' && /another address/.test(error.message));
    assert.equal(other.seen.length, 0);
  });

  it('sends the entry’s headers with every request, and says when the server wants a sign-in', async () => {
    const server = await modernServer({ token: 'good' });
    const signed = connect(server.url, { headers: { Authorization: 'Bearer good', 'X-Team': 'a' } });
    await signed.start();
    assert.ok(server.seen.every(one => one.headers.authorization === 'Bearer good' && one.headers['x-team'] === 'a'));
    const unsigned = connect(server.url);
    await assert.rejects(unsigned.start(), error => error.code === 'signin' && error.challenge.scope === 'tools:use');
    assert.deepEqual(parseChallenge('Basic realm="x", Bearer resource_metadata="https://a.example/.well-known/oauth-protected-resource", scope="a b", error="insufficient_scope"'), { resourceMetadata: 'https://a.example/.well-known/oauth-protected-resource', scope: 'a b', error: 'insufficient_scope' });
    assert.deepEqual(parseChallenge('Basic realm="x"'), {});
    assert.deepEqual(parseChallenge(null), {});
  });

  it('uses the person’s sign-in when there is one, renews it once when it has run out, and never sends it elsewhere', async () => {
    const server = await modernServer({ token: 'fresh' });
    let token = 'stale';
    let renewals = 0;
    const auth = { header: async () => `Bearer ${token}`, refresh: async () => (renewals++, (token = 'fresh'), true) };
    const client = connect(server.url, { auth });
    await client.start();
    assert.equal(renewals, 1);
    assert.equal(server.seen[0].headers.authorization, 'Bearer stale');
    assert.equal(server.seen[1].headers.authorization, 'Bearer fresh');
    // A sign-in that can't be renewed is asked for again, not retried for ever.
    const gone = connect(server.url, { auth: { header: async () => 'Bearer stale', refresh: async () => false } });
    await assert.rejects(gone.start(), error => error.code === 'signin');
  });

  it('gives up on a server that doesn’t answer in time, and on Stop', async () => {
    const { origin } = await listen(() => {}); // never answers
    const slow = connect(`${origin}/mcp`);
    await assert.rejects(slow.post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { timeoutMs: 150 }), error => error.code === 'timeout');
    const controller = new AbortController();
    const pending = slow.post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await assert.rejects(pending, error => error.code === 'stopped');
    await assert.rejects(connect('http://127.0.0.1:9/mcp').start(), error => error.code === 'unreachable');
  });
});

describe('a server on the web among the tool servers', () => {
  async function setup(servers, extra = {}) {
    const dir = tempDir('quo-mcp-web-');
    const configFile = path.join(dir, 'mcp.json');
    fs.writeFileSync(configFile, JSON.stringify({ mcpServers: servers }));
    const manager = new McpManager({ configFile, approvalsFile: path.join(dir, 'mcp-approved.json'), version: '1.9.0', ...extra });
    managers.push(manager);
    await manager.load();
    return manager;
  }

  it('connects only after the person saw its whole address, and the page is never told that address or its headers', async () => {
    const server = await modernServer({ token: 'good' });
    const manager = await setup({ web: { url: server.url, headers: { Authorization: 'Bearer good' } } });
    assert.equal(server.seen.length, 0, 'nothing is connected to before it is turned on');
    const shown = [];
    await manager.turnOn('web', async entry => (shown.push(entry), false));
    assert.equal(server.seen.length, 0, 'saying no connects to nothing');
    assert.equal(shown[0].url, server.url);
    const state = await manager.turnOn('web', async () => true);
    assert.equal(state.servers[0].state, 'on');
    assert.equal(state.servers[0].web, true);
    const page = JSON.stringify([state, manager.definitions()]);
    for (const secret of [server.url, server.origin, 'Bearer', 'good', 'Authorization']) assert.ok(!page.includes(secret), secret);
    assert.ok(manager.has('mcp__web__echo'));
  });

  it('asks before each tool as for any tool server, saying that what is sent leaves this computer', async () => {
    const server = await modernServer();
    const manager = await setup({ web: { url: server.url } });
    await manager.turnOn('web', async () => true);
    const asked = [];
    const refused = await callWithApproval({ mcp: manager, name: 'mcp__web__echo', args: { text: 'hi' }, approve: async request => (asked.push(request), 'deny'), allowed: new Set() });
    assert.equal(refused.ok, false);
    assert.match(asked[0].detail, /is on the web: what is below is sent to it/);
    assert.ok(!server.seen.some(one => one.body.method === 'tools/call'));
    const result = await callWithApproval({ mcp: manager, name: 'mcp__web__echo', args: { text: 'hi' }, approve: async () => 'once', allowed: new Set() });
    assert.deepEqual({ ok: result.ok, text: result.text }, { ok: true, text: 'You said: hi' });
  });

  it('says when the token in the file is refused, and is off again when its entry changes', async () => {
    const server = await modernServer({ token: 'good' });
    const manager = await setup({ web: { url: server.url, headers: { Authorization: 'Bearer wrong' } } });
    const state = await manager.turnOn('web', async () => true);
    assert.equal(state.servers[0].state, 'error');
    assert.match(state.servers[0].message, /refused the token in "headers"/);
    fs.writeFileSync(manager.configFile, JSON.stringify({ mcpServers: { web: { url: server.url, headers: { Authorization: 'Bearer good' } } } }));
    await manager.load();
    assert.equal(manager.state().servers[0].state, 'changed');
    assert.match(manager.state().servers[0].message, /approve where it connects/);
  });
});
