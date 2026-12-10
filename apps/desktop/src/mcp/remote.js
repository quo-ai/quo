'use strict';

// One tool server (MCP) on the web, spoken to over HTTP: every message is its own POST to the one address the person
// approved, and the answer comes back as JSON or as a stream of events for that request. Quo asks it for its tools and
// calls them; it is given nothing else (no files, no model, no questions to the person). Started only by manager.js.
//
// Two generations of the protocol are spoken. The current one (2026-07-28) has no handshake: each request says which
// version it speaks. The earlier ones open with `initialize` and may keep a session id. Quo tries the current one first
// and falls back only when the answer is not one the current protocol defines, as its specification describes.
//
// What must not erode: requests go only to the entry's own address; a redirect ends the request (it would carry the
// person's headers or sign-in somewhere else); the sign-in token comes from main's own store (tokens.js) and is never
// part of anything the page or a model sees; answers are capped in size and time.

const { EventEmitter } = require('node:events');
const { McpError } = require('./client');

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const META = 'io.modelcontextprotocol/';
// Errors only the current protocol sends (its specification reserves -32020 to -32099): a server that answers with one
// speaks it, whatever else is wrong with the request.
const MODERN_ERRORS = new Set([-32020, -32021, -32022]);
const UNSUPPORTED_VERSION = -32022;
const HEADER_MISMATCH = -32020;
const MAX_BODY = 8 * 1024 * 1024;
const MAX_TOOLS = 100;
const START_MS = 30_000;
const CALL_MS = 120_000;
const HEADER_TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/** A value as an HTTP header carries it: as it is when plain, otherwise Base64 between the markers the protocol gives. */
function headerValue(value) {
  const text = typeof value === 'boolean' ? String(value) : typeof value === 'number' ? String(value) : String(value ?? '');
  const plain = /^[\x21-\x7e]([\x20\x09\x21-\x7e]*[\x21-\x7e])?$/.test(text) && !(text.startsWith('=?base64?') && text.endsWith('?='));
  return plain ? text : `=?base64?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

/**
 * The tool parameters a server asked to see as headers too (`x-mcp-header` in its schema), found only where the
 * protocol allows them: on a property reached through `properties` alone, of a plain type. Returns the list, or null
 * when an annotation breaks those rules, which makes the whole tool unusable.
 */
function headerParams(schema) {
  const found = [];
  const names = new Set();
  let valid = true;
  const walk = (node, path, reachable) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return void node.forEach(item => walk(item, path, false));
    if (Object.hasOwn(node, 'x-mcp-header')) {
      const name = node['x-mcp-header'];
      const type = node.type;
      if (!reachable || path.length === 0 || typeof name !== 'string' || !HEADER_TOKEN.test(name) || names.has(name.toLowerCase()) || !['string', 'integer', 'boolean'].includes(type)) valid = false;
      else {
        names.add(name.toLowerCase());
        found.push({ name, path, type });
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [property, child] of Object.entries(value)) walk(child, [...path, property], reachable);
      } else if (key !== 'x-mcp-header') walk(value, path, false);
    }
  };
  walk(schema, [], true);
  return valid ? found : null;
}

/** The `Mcp-Param-*` headers for one call: each annotated parameter that has a value. */
function paramHeaders(params, args) {
  const headers = {};
  for (const { name, path, type } of params ?? []) {
    let value = args;
    for (const key of path) value = value !== null && typeof value === 'object' && !Array.isArray(value) ? value[key] : undefined;
    if (value === undefined || value === null) continue;
    if (type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== type) continue;
    headers[`Mcp-Param-${name}`] = headerValue(value);
  }
  return headers;
}

/** What a `WWW-Authenticate: Bearer …` header says: where the sign-in details are, and the access asked for. */
function parseChallenge(header) {
  const text = String(header ?? '');
  const at = text.search(/\bBearer\b/i);
  if (at < 0) return {};
  const found = {};
  for (const match of text.slice(at + 6).matchAll(/([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    const key = match[1].toLowerCase();
    if (!(key in found)) found[key] = match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3];
  }
  return { ...(found.resource_metadata ? { resourceMetadata: found.resource_metadata } : {}), ...(found.scope ? { scope: found.scope } : {}), ...(found.error ? { error: found.error } : {}) };
}

class RemoteClient extends EventEmitter {
  /**
   * @param {{ name: string, url: string, headers: Record<string,string>, version: string, fetchImpl?: typeof fetch,
   *   auth?: { header: () => Promise<string | null>, refresh: () => Promise<boolean> } | null }} options
   * `auth` gives the person's sign-in for this server (manager.js); left out when the entry's own headers sign in.
   */
  constructor({ name, url, headers = {}, version, fetchImpl = fetch, auth = null }) {
    super();
    Object.assign(this, { name, url, headers, version, fetchImpl, auth });
    this.era = null;
    this.protocol = MODERN;
    this.session = null;
    this.nextId = 1;
    this.tools = [];
    this.params = new Map(); // tool name → its header parameters
    this.closed = false;
    this.active = new Set();
  }

  meta() {
    return { [`${META}protocolVersion`]: this.protocol, [`${META}clientInfo`]: { name: 'Quo', version: this.version }, [`${META}clientCapabilities`]: {} };
  }

  /** One request to the server and its answer, or an McpError. `extra` are headers for this message only. */
  async post(message, { signal, timeoutMs = CALL_MS, extra = {}, retried = false } = {}) {
    if (this.closed) throw new McpError('stopped', 'The tool server is turned off.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    const onAbort = () => controller.abort(new Error('stopped'));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    this.active.add(controller);
    try {
      const token = await this.auth?.header();
      const headers = {
        ...this.headers,
        ...(token ? { Authorization: token } : {}),
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(this.era === 'legacy' ? { ...(message.method === 'initialize' ? {} : { 'MCP-Protocol-Version': this.protocol }), ...(this.session ? { 'Mcp-Session-Id': this.session } : {}) } : { 'MCP-Protocol-Version': this.protocol, ...(message.method ? { 'Mcp-Method': message.method } : {}) }),
        ...extra,
      };
      let response;
      try {
        response = await this.fetchImpl(this.url, { method: 'POST', headers, body: JSON.stringify(message), redirect: 'manual', signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) throw new McpError(controller.signal.reason?.message === 'timeout' ? 'timeout' : 'stopped', controller.signal.reason?.message === 'timeout' ? 'The tool server took too long to answer.' : 'Stopped.');
        if (/redirect/i.test(`${error?.message ?? ''} ${error?.cause?.message ?? ''}`)) throw new McpError('redirect', REDIRECTED);
        throw new McpError('unreachable', `The tool server couldn’t be reached${error?.cause?.code ? ` (${String(error.cause.code).slice(0, 40)})` : ''}.`);
      }
      if (response.status >= 300 && response.status < 400) throw new McpError('redirect', REDIRECTED);
      if (response.status === 401) {
        await response.body?.cancel?.().catch(() => {});
        // A sign-in that ran out is renewed once (tokens.js); otherwise the person has to sign in.
        if (!retried && (await this.auth?.refresh().catch(() => false))) return await this.post(message, { signal, timeoutMs, extra, retried: true });
        throw Object.assign(new McpError('signin', 'Sign in to use this tool server.'), { challenge: parseChallenge(response.headers.get('www-authenticate')) });
      }
      if (response.status === 403) {
        const challenge = parseChallenge(response.headers.get('www-authenticate'));
        await response.body?.cancel?.().catch(() => {});
        throw Object.assign(new McpError('forbidden', challenge.error === 'insufficient_scope' ? 'The sign-in doesn’t allow that. Sign out and in again to give it more access.' : 'The tool server refused the request.'), { challenge });
      }
      if (this.era === 'legacy' && message.method === 'initialize') {
        const session = response.headers.get('mcp-session-id');
        if (session && /^[\x21-\x7e]{1,512}$/.test(session)) this.session = session;
      }
      // A notification is only acknowledged.
      if (message.id === undefined) {
        await response.body?.cancel?.().catch(() => {});
        if (!response.ok) throw new McpError('tool_error', `The tool server answered ${response.status}.`);
        return null;
      }
      let reply;
      try {
        reply = await this.readReply(response, message.id, controller);
      } catch (error) {
        if (error instanceof McpError) throw error;
        const timedOut = controller.signal.reason?.message === 'timeout';
        throw new McpError(timedOut ? 'timeout' : controller.signal.aborted ? 'stopped' : 'unreachable', timedOut ? 'The tool server took too long to answer.' : controller.signal.aborted ? 'Stopped.' : 'The connection to the tool server broke off.');
      }
      if (!reply) throw Object.assign(new McpError('tool_error', `The tool server answered ${response.status} with nothing Quo can read.`), { status: response.status });
      if (reply.error) throw Object.assign(new McpError('tool_error', String(reply.error.message ?? 'The tool server reported an error.').slice(0, 500)), { status: response.status, rpc: reply.error });
      if (!response.ok) throw Object.assign(new McpError('tool_error', `The tool server answered ${response.status}.`), { status: response.status });
      return reply.result ?? {};
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      this.active.delete(controller);
    }
  }

  /** The JSON-RPC answer to request `id` from a response: one JSON object, or the events of a stream up to it. */
  async readReply(response, id, controller) {
    const type = String(response.headers.get('content-type') ?? '').toLowerCase();
    const reader = response.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let total = 0;
    const next = async () => {
      const { done, value } = await reader.read();
      if (done) return null;
      total += value.byteLength;
      if (total > MAX_BODY) {
        controller.abort(new Error('too large'));
        throw new McpError('too_large', 'The tool server sent more than Quo takes in one answer.');
      }
      return decoder.decode(value, { stream: true });
    };
    const mine = message => message && typeof message === 'object' && message.id === id && (message.result !== undefined || message.error !== undefined);
    if (!type.includes('text/event-stream')) {
      let text = '';
      for (let chunk = await next(); chunk !== null; chunk = await next()) text += chunk;
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return null;
      }
      const messages = Array.isArray(parsed) ? parsed : [parsed];
      // An error with no id is still this request's answer (a server that refused before it read the id).
      return messages.find(mine) ?? messages.find(message => message && typeof message === 'object' && message.error && (message.id === null || message.id === undefined)) ?? null;
    }
    let buffer = '';
    let data = [];
    try {
      for (let chunk = await next(); chunk !== null; chunk = await next()) {
        buffer += chunk;
        const lines = buffer.split(/\r\n|\n|\r/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line === '') {
            if (data.length) {
              let message = null;
              try {
                message = JSON.parse(data.join('\n'));
              } catch {
                // Not a message: ignored.
              }
              data = [];
              if (mine(message)) return message;
              // The earlier protocol let a server ask the client things on this stream. Quo answers nothing but `ping`.
              if (message && typeof message === 'object' && typeof message.method === 'string' && message.id !== undefined && this.era === 'legacy') this.refuse(message);
            }
          } else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    return null;
  }

  /** Answers a request the server made of Quo (earlier protocol only): `ping` with nothing, anything else with a refusal. */
  refuse(request) {
    const answer = request.method === 'ping' ? { jsonrpc: '2.0', id: request.id, result: {} } : { jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Quo does not offer this.' } };
    void this.post(answer, { timeoutMs: 10_000 }).catch(() => {});
  }

  request(method, params = {}, options = {}) {
    const id = this.nextId++;
    const body = this.era === 'legacy' ? { jsonrpc: '2.0', id, method, params } : { jsonrpc: '2.0', id, method, params: { ...params, _meta: { ...(params._meta ?? {}), ...this.meta() } } };
    return this.post(body, options);
  }

  /** Finds out which generation of the protocol the server speaks, then asks for its tools. */
  async start() {
    try {
      this.era = 'modern';
      await this.refreshTools();
    } catch (error) {
      if (error?.code !== 'tool_error') throw error;
      const code = error.rpc?.code;
      const offered = Array.isArray(error.rpc?.data?.supported) ? error.rpc.data.supported : [];
      // An answer the current protocol defines: the server speaks it, so there is nothing older to fall back to, unless
      // the versions it lists are all earlier ones.
      if (MODERN_ERRORS.has(code) && !(code === UNSUPPORTED_VERSION && !offered.includes(MODERN) && offered.some(version => LEGACY.includes(version)))) {
        throw new McpError('tool_error', code === UNSUPPORTED_VERSION ? 'The tool server speaks a version of the protocol Quo doesn’t.' : error.message);
      }
      await this.handshake();
      await this.refreshTools();
    }
  }

  /** The earlier protocol's opening: `initialize`, the version both sides speak, then `notifications/initialized`. */
  async handshake() {
    this.era = 'legacy';
    this.session = null;
    this.protocol = LEGACY[1];
    const result = await this.request('initialize', { protocolVersion: this.protocol, capabilities: {}, clientInfo: { name: 'Quo', version: this.version } }, { timeoutMs: START_MS });
    if (!LEGACY.includes(result?.protocolVersion)) throw new McpError('tool_error', 'The tool server speaks a version of the protocol Quo doesn’t.');
    this.protocol = result.protocolVersion;
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { timeoutMs: START_MS });
  }

  async refreshTools() {
    const tools = [];
    let cursor;
    for (let page = 0; page < 10 && tools.length < MAX_TOOLS; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}, { timeoutMs: START_MS });
      if (Array.isArray(result?.tools)) tools.push(...result.tools);
      cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : null;
      if (!cursor) break;
    }
    this.params.clear();
    this.tools = tools.slice(0, MAX_TOOLS).filter(tool => {
      if (!tool || typeof tool.name !== 'string' || !tool.name) return false;
      // A tool whose header annotations break the protocol's rules can't be called correctly: it is left out.
      const params = headerParams(tool.inputSchema);
      if (!params) return false;
      this.params.set(tool.name, params);
      return true;
    });
    this.emit('tools', this.tools);
  }

  /** Calls a tool; the result as the server gave it ({ content, isError, structuredContent }). */
  async call(tool, args, { signal, timeoutMs = CALL_MS } = {}) {
    const send = () => this.request('tools/call', { name: tool, arguments: args }, { signal, timeoutMs, extra: this.era === 'modern' ? { 'Mcp-Name': headerValue(tool), ...paramHeaders(this.params.get(tool), args) } : {} });
    let result;
    try {
      result = await send();
    } catch (error) {
      // The session ran out (earlier protocol), or the tool's header parameters changed (current one): start over once.
      const expired = this.era === 'legacy' && this.session && error?.status === 404;
      const changed = this.era === 'modern' && error?.rpc?.code === HEADER_MISMATCH;
      if (!expired && !changed) throw error;
      if (expired) await this.handshake();
      await this.refreshTools();
      result = await send();
    }
    // The current protocol lets a tool ask for more (a model's answer, a question to the person, folders). Quo gives a
    // tool server none of those.
    if (result?.resultType === 'input_required') return { isError: true, content: [{ type: 'text', text: 'This tool asked Quo for more input than Quo gives tool servers, so it didn’t run.' }] };
    return result;
  }

  /** Ends what is in flight, and the session if the server gave one. */
  close() {
    if (this.closed) return;
    const session = this.era === 'legacy' ? this.session : null;
    this.closed = true;
    for (const controller of this.active) controller.abort(new Error('stopped'));
    if (session) {
      void Promise.resolve(this.auth?.header())
        .then(token => this.fetchImpl(this.url, { method: 'DELETE', headers: { ...this.headers, ...(token ? { Authorization: token } : {}), 'Mcp-Session-Id': session, 'MCP-Protocol-Version': this.protocol }, redirect: 'manual' }))
        .then(response => response.body?.cancel?.())
        .catch(() => {});
    }
  }
}

const REDIRECTED = 'The tool server sent Quo to another address. Quo doesn’t follow that, because it could carry your sign-in somewhere else. Put the server’s final address in the file.';

module.exports = { RemoteClient, headerValue, headerParams, paramHeaders, parseChallenge, MODERN, LEGACY };
