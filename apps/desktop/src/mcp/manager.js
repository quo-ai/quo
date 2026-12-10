'use strict';

// The tool servers (MCP) the person added and turned on: started from main only, after a native dialog approved exactly
// what each runs (config.js keeps the fingerprint), stopped when turned off, when their entry changes and when Quo quits.
// Models see each tool as `mcp__<server>__<tool>`; every call goes through Code mode's approvals first (agent/session.js,
// ipc.js for chats without a folder). What a tool returns reaches the model as text, secrets redacted, within a limit.

const os = require('node:os');
const { EventEmitter } = require('node:events');
const { McpClient } = require('./client');
const { RemoteClient } = require('./remote');
const oauth = require('./oauth');
const { readConfig, readApprovals, writeApprovals } = require('./config');
const { redactSecrets, scrubbedEnv } = require('../agent/safety');
const { baseEnv } = require('../flatpak');

const MAX_TOOLS = 40;
const MAX_DESCRIPTION = 1000;
const MAX_SCHEMA = 16_000;
const MAX_RESULT = 40_000;
const PREFIX = 'mcp__';

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}… (cut: the tool returned more than Quo passes on)` : text);
const wordOf = value => String(value).replace(/[^A-Za-z0-9_-]/g, '_');

/** A tool's result as text for the model: words kept, pictures and sounds left out (said so), secrets redacted. */
function resultText(result, maxChars = MAX_RESULT) {
  const parts = [];
  for (const item of Array.isArray(result?.content) ? result.content : []) {
    if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
    else if (item?.type === 'image' || item?.type === 'audio') parts.push(`[${item.type === 'image' ? 'A picture' : 'A sound'} (${String(item.mimeType ?? '').slice(0, 40)}) was left out: Quo passes on text only.]`);
    else if (item?.type === 'resource') parts.push(typeof item.resource?.text === 'string' ? item.resource.text : `[A file: ${String(item.resource?.uri ?? '').slice(0, 300)}]`);
    else if (item?.type === 'resource_link') parts.push(`[${String(item.name ?? 'Link').slice(0, 100)}: ${String(item.uri ?? '').slice(0, 300)}]`);
  }
  if (!parts.length && result?.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
  return clip(redactSecrets(parts.join('\n\n') || '(The tool returned nothing.)'), maxChars);
}

class McpManager extends EventEmitter {
  /**
   * @param {{ configFile: string, approvalsFile: string, version: string, env?: NodeJS.ProcessEnv, platform?: string, spawnImpl?: Function,
   *   tokens?: import('./tokens').TokenStore | null, fetchImpl?: typeof fetch, sign?: Partial<typeof oauth> }} options
   * `tokens` keeps sign-ins to servers on the web; `fetchImpl` reaches them; `sign` stands in for oauth.js in tests.
   */
  constructor({ configFile, approvalsFile, version, env = baseEnv(), platform = process.platform, spawnImpl, tokens = null, fetchImpl, sign = {} }) {
    super();
    Object.assign(this, { configFile, approvalsFile, version, env, platform, spawnImpl, tokens, fetchImpl });
    this.sign = { signIn: oauth.signIn, renew: oauth.renew, ...sign };
    this.signedIn = new Set(); // names of servers on the web with a sign-in kept
    this.signing = new Map(); // name → AbortController of a sign-in in progress
    this.entries = [];
    this.problem = null;
    this.approvals = {};
    this.running = new Map(); // name → { client, fingerprint, state, message }
    this.tools = new Map(); // full name → { server, tool, description, parameters }
  }

  /** Reads the file and what was approved, and starts what is on (at launch, and after the file changed). */
  async load() {
    const config = await readConfig(this.configFile);
    this.entries = config.servers;
    this.problem = config.problem ?? null;
    this.approvals = await readApprovals(this.approvalsFile);
    for (const [name, run] of this.running) {
      const entry = this.entries.find(one => one.name === name);
      if (!entry || entry.fingerprint !== run.fingerprint || entry.disabled) this.stopOne(name);
    }
    await Promise.all(this.entries.filter(entry => this.isOn(entry) && !this.running.has(entry.name)).map(entry => this.startOne(entry)));
    this.changed();
  }

  entry(name) {
    return this.entries.find(one => one.name === name && !one.problem) ?? null;
  }

  approved(entry) {
    return this.approvals[entry.name]?.fingerprint === entry.fingerprint;
  }

  isOn(entry) {
    return !entry.problem && !entry.disabled && this.approved(entry) && this.approvals[entry.name].on;
  }

  /** What settings show: names, states, tool names and descriptions, problems. Never a command, an argument or a value. */
  state() {
    const servers = this.entries.map(entry => {
      if (entry.problem) return { name: entry.name, state: 'problem', message: entry.problem, tools: [] };
      const run = this.running.get(entry.name);
      const changed = Boolean(this.approvals[entry.name]) && !this.approved(entry);
      const state = run ? run.state : entry.disabled ? 'disabled' : changed ? 'changed' : 'off';
      const tools = [...this.tools.values()].filter(tool => tool.server === entry.name).map(tool => ({ name: tool.tool, description: tool.description.slice(0, 200) }));
      // For a server on the web the page learns that it is one and whether it is signed in. Never its address or headers.
      const web = entry.remote ? { web: true, signedIn: this.signedIn.has(entry.name), ...(this.signing.has(entry.name) ? { signingIn: true } : {}) } : {};
      return { name: entry.name, state, tools, ...web, ...(run?.message ? { message: run.message } : changed ? { message: `Its entry in the file changed. Turn it on again to approve ${entry.remote ? 'where it connects' : 'what it runs'} now.` } : {}) };
    });
    return { servers, ...(this.problem ? { problem: this.problem } : {}) };
  }

  /** Turns a server on: `confirm(entry)` (a native dialog showing what it runs) unless that exact entry was approved. */
  async turnOn(name, confirm) {
    const entry = this.entry(name);
    if (!entry) throw new Error('unknown_server');
    if (entry.disabled) throw new Error('disabled');
    if (!this.approved(entry) && !(await confirm(entry))) return this.state();
    this.approvals[name] = { fingerprint: entry.fingerprint, on: true };
    await writeApprovals(this.approvalsFile, this.approvals);
    if (!this.running.has(name)) await this.startOne(entry);
    this.changed();
    return this.state();
  }

  async turnOff(name) {
    if (this.approvals[name]) {
      this.approvals[name].on = false;
      await writeApprovals(this.approvalsFile, this.approvals);
    }
    this.stopOne(name);
    this.changed();
    return this.state();
  }

  /** The person's sign-in for a server on the web, as remote.js uses it: the token for each request, renewed when it has run out. */
  authFor(entry) {
    const kept = () => (this.tokens ? this.tokens.get(entry.name, entry.fingerprint) : Promise.resolve(null));
    const renewed = async record => {
      const next = record ? await this.sign.renew({ record }) : null;
      if (next) await this.tokens.set(entry.name, next);
      else if (record) {
        // It can't be renewed any more: the person signs in again.
        await this.tokens.clear(entry.name);
        this.signedIn.delete(entry.name);
      }
      return next;
    };
    return {
      header: async () => {
        let record = await kept();
        if (record?.expiresAt && record.expiresAt - Date.now() < 60_000) record = (await renewed(record)) ?? null;
        if (record) this.signedIn.add(entry.name);
        return record ? `Bearer ${record.access}` : null;
      },
      refresh: async () => Boolean(await renewed(await kept())),
    };
  }

  async startOne(entry) {
    let client;
    if (entry.remote) {
      // An entry that brings its own Authorization header signs in with that: no sign-in of Quo's is added to it.
      const own = Object.keys(entry.headers).some(name => name.toLowerCase() === 'authorization');
      client = new RemoteClient({ name: entry.name, url: entry.url, headers: entry.headers, version: this.version, auth: own ? null : this.authFor(entry), ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}) });
    } else {
      // Scrubbed like Code mode's commands (no tokens or keys of Quo's own environment), plus what the person put in "env".
      const env = { ...scrubbedEnv(this.env), ...entry.env };
      client = new McpClient({ name: entry.name, command: entry.command, args: entry.args, env, cwd: entry.cwd ?? os.homedir(), version: this.version, platform: this.platform, ...(this.spawnImpl ? { spawnImpl: this.spawnImpl } : {}) });
    }
    const run = { client, fingerprint: entry.fingerprint, state: 'starting', message: '' };
    this.running.set(entry.name, run);
    this.changed();
    client.on('tools', () => {
      this.indexTools();
      this.changed();
    });
    client.on('exit', reason => {
      if (this.running.get(entry.name) !== run) return;
      run.state = 'error';
      run.message = reason;
      this.indexTools();
      this.changed();
    });
    try {
      await client.start();
      if (this.running.get(entry.name) === run && run.state === 'starting') run.state = 'on';
    } catch (error) {
      if (this.running.get(entry.name) !== run) return; // turned off or restarted meanwhile
      const ownToken = entry.remote && client.auth === null;
      if (entry.remote && error?.code === 'signin' && !ownToken) {
        // The server wants a sign-in: it waits, turned on, until the person signs in (signIn below).
        run.state = 'signin';
        run.message = 'Sign in to use it.';
        run.challenge = error.challenge ?? {};
      } else {
        run.state = 'error';
        run.message = error?.code === 'signin' ? 'The server refused the token in "headers" in the file.' : error?.message ?? 'The tool server couldn’t be started.';
      }
      client.close();
    }
    this.indexTools();
    this.changed();
  }

  /**
   * Signs in to a server on the web that asked for it. `confirm` is a native dialog naming the sign-in service; `open`
   * shows its page in the person's browser. The sign-in is kept by tokens.js, and the server is connected to again.
   */
  async signIn(name, { confirm, open }) {
    const entry = this.entry(name);
    const run = this.running.get(name);
    if (!entry?.remote || !this.tokens) throw new Error('not_a_web_server');
    if (!this.isOn(entry) || !run) throw new Error('not_on');
    if (this.signing.has(name)) return this.state();
    const controller = new AbortController();
    this.signing.set(name, controller);
    this.changed();
    try {
      const record = await this.sign.signIn({ entry, challenge: run.challenge ?? {}, confirm, open, signal: controller.signal });
      await this.tokens.set(name, record);
      this.signedIn.add(name);
    } catch (error) {
      if (this.running.get(name) === run && error?.code !== 'declined' && error?.code !== 'stopped') run.message = `${error instanceof oauth.OAuthError ? error.message : 'The sign-in didn’t work.'} Sign in to try again.`;
      this.changed();
      return this.state();
    } finally {
      this.signing.delete(name);
    }
    // Connected to again, now with the sign-in.
    if (this.running.get(name) === run && this.isOn(entry)) {
      this.stopOne(name);
      await this.startOne(entry);
    }
    this.changed();
    return this.state();
  }

  /** Forgets the sign-in kept for a server on the web, and connects again without it (which asks for a new one). */
  async signOut(name) {
    const entry = this.entry(name);
    if (!entry?.remote || !this.tokens) throw new Error('not_a_web_server');
    this.signing.get(name)?.abort();
    await this.tokens.clear(name);
    this.signedIn.delete(name);
    if (this.running.has(name)) {
      this.stopOne(name);
      if (this.isOn(entry)) await this.startOne(entry);
    }
    this.changed();
    return this.state();
  }

  stopOne(name) {
    const run = this.running.get(name);
    this.signing.get(name)?.abort();
    if (!run) return;
    this.running.delete(name);
    run.client.close();
    this.indexTools();
  }

  /** The tools of running servers, under names models accept (letters, digits, _ and -, at most 64), first ones first. */
  indexTools() {
    this.tools.clear();
    for (const [server, run] of this.running) {
      if (run.state !== 'on') continue;
      for (const tool of run.client.tools) {
        if (this.tools.size >= MAX_TOOLS) return;
        const name = `${PREFIX}${server}__${wordOf(tool.name)}`.slice(0, 64);
        if (this.tools.has(name)) continue;
        const schema = tool.inputSchema && typeof tool.inputSchema === 'object' && tool.inputSchema.type === 'object' ? tool.inputSchema : { type: 'object', properties: {} };
        if (JSON.stringify(schema).length > MAX_SCHEMA) continue;
        this.tools.set(name, { server, tool: tool.name, description: String(tool.description ?? '').slice(0, MAX_DESCRIPTION), parameters: schema });
      }
    }
  }

  has(name) {
    return this.tools.has(name);
  }

  describe(name) {
    const tool = this.tools.get(name);
    return tool ? { server: tool.server, tool: tool.tool, web: Boolean(this.entry(tool.server)?.remote) } : null;
  }

  /** Definitions for models, as the agent's own tools are given (shared/agentTools.ts). */
  definitions() {
    return [...this.tools.entries()].map(([name, tool]) => ({ name, description: `${tool.description || tool.tool} (From the tool server “${tool.server}” the user added.)`, parameters: tool.parameters }));
  }

  /** Runs a tool the person already approved (the caller asks). A failure is a result the model can read, not a throw. */
  async call(name, args, { signal, maxChars = MAX_RESULT } = {}) {
    const tool = this.tools.get(name);
    const run = tool ? this.running.get(tool.server) : null;
    const display = { kind: 'tool', server: tool?.server ?? '', tool: tool?.tool ?? name };
    if (!tool || !run || run.state !== 'on') return { ok: false, text: 'That tool server isn’t running. The user can turn it on in Settings → Tool servers.', display: { ...display, error: true } };
    try {
      const result = await run.client.call(tool.tool, args, { signal });
      const text = resultText(result, maxChars);
      return { ok: result?.isError !== true, text, display: { ...display, ...(result?.isError ? { error: true } : {}) } };
    } catch (error) {
      // A sign-in that stopped working in the middle of things: the server waits for a new one, and its tools go.
      if (error?.code === 'signin' && run.client.auth) {
        run.state = 'signin';
        run.message = 'Sign in to use it.';
        run.challenge = error.challenge ?? {};
        this.signedIn.delete(tool.server);
        this.indexTools();
        this.changed();
        return { ok: false, text: 'That tool server needs the user to sign in again, in Settings → Tool servers.', display: { ...display, error: true } };
      }
      return { ok: false, text: error?.message ?? 'The tool server didn’t answer.', display: { ...display, error: true } };
    }
  }

  changed() {
    this.emit('changed', this.state());
  }

  closeAll() {
    for (const name of [...this.running.keys()]) this.stopOne(name);
  }
}

module.exports = { McpManager, resultText, PREFIX, MAX_TOOLS };
