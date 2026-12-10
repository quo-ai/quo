'use strict';

// Tool servers (MCP) the person added. The list is a file of theirs, mcp.json in Quo's settings folder, opened in their
// own editor (ipc.js), in the shape other apps use, so a block from a server's instructions can be pasted in. Main reads
// it; the page never writes it and never sees a command, an argument, an environment value, an address or a header. A
// server runs (or is connected to) only after the person approved exactly what it runs or where it is, in a native
// dialog; an entry that changes is off until approved again.
//
// An entry with a "command" is a program on this computer; one with a "url" is a server on the web (remote.js), reached
// over https with the headers the entry gives, or after the person signs in to it (oauth.js).

const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const NAME = /^[A-Za-z0-9_-]{1,32}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_SERVERS = 20;
const LIMITS = { command: 1000, args: 100, arg: 4000, env: 50, value: 8000, url: 2000, headers: 20, scopes: 30 };
// A header name (RFC 9110 token). These are Quo's to set, or would change where and how the request goes.
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
const OWN_HEADERS = /^(host|content-length|content-type|accept|connection|transfer-encoding|upgrade|origin|cookie|mcp-protocol-version|mcp-session-id|mcp-method|mcp-name|last-event-id)$|^mcp-param-/i;
const CLIENT_ID = /^[\x21-\x7e]{1,300}$/;
const SCOPE = /^[\x21\x23-\x5b\x5d-\x7e]{1,100}$/; // an OAuth scope token: printable, no space, quote or backslash
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

/** An entry for a server on the web: its address, checked, and the headers and sign-in settings that go with it. */
function readRemote(name, entry) {
  if (entry.command !== undefined) return { name, problem: 'An entry has a "command" or a "url", not both.' };
  if (typeof entry.url !== 'string' || entry.url.length > LIMITS.url) return { name, problem: 'The "url" is missing or too long.' };
  const type = entry.type ?? entry.transport;
  if (type !== undefined && !['http', 'streamable-http', 'streamableHttp', 'streamable_http'].includes(type)) {
    return { name, problem: type === 'sse' ? 'Quo doesn’t speak the older "sse" kind of tool server. Use the server’s HTTP address if it has one.' : 'The "type" of a server on the web must be "http".' };
  }
  let url;
  try {
    url = new URL(entry.url.trim());
  } catch {
    return { name, problem: 'The "url" isn’t a web address.' };
  }
  if (url.username || url.password) return { name, problem: 'The "url" can’t hold a user name or password. Put a token in "headers".' };
  // Over https, so what models send and what the server returns can't be read or changed on the way. A server on this
  // computer may use plain http.
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.test(url.hostname))) return { name, problem: 'The "url" must start with https:// (http:// only for a server on this computer).' };
  url.hash = '';
  const headers = entry.headers ?? {};
  if (typeof headers !== 'object' || Array.isArray(headers) || Object.keys(headers).length > LIMITS.headers) return { name, problem: '"headers" must be a list of names and values.' };
  for (const [key, value] of Object.entries(headers)) {
    if (!HEADER_NAME.test(key) || OWN_HEADERS.test(key)) return { name, problem: `The header "${key.slice(0, 40)}" can’t be set.` };
    if (typeof value !== 'string' || !value || value.length > LIMITS.value || /[\r\n\0]/.test(value)) return { name, problem: `The header "${key.slice(0, 40)}" has a value that can’t be used.` };
  }
  if (new Set(Object.keys(headers).map(key => key.toLowerCase())).size !== Object.keys(headers).length) return { name, problem: 'A header is listed twice in "headers".' };
  const oauth = entry.oauth ?? {};
  if (typeof oauth !== 'object' || Array.isArray(oauth)) return { name, problem: '"oauth" must be a list of settings.' };
  const clientId = oauth.clientId ?? oauth.client_id ?? null;
  if (clientId !== null && (typeof clientId !== 'string' || !CLIENT_ID.test(clientId))) return { name, problem: 'The "clientId" in "oauth" can’t be used.' };
  const scopes = oauth.scopes ?? null;
  if (scopes !== null && (!Array.isArray(scopes) || scopes.length > LIMITS.scopes || !scopes.every(scope => typeof scope === 'string' && SCOPE.test(scope)))) return { name, problem: 'The "scopes" in "oauth" must be a list of words.' };
  const sorted = Object.fromEntries(Object.entries(headers).sort(([a], [b]) => a.localeCompare(b)));
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(['remote', url.href, sorted, clientId, scopes])).digest('hex');
  return { name, remote: true, url: url.href, headers: sorted, oauth: { clientId, scopes }, disabled: entry.disabled === true, fingerprint };
}

const EXAMPLE = `{
  "mcpServers": {
  }
}
`;

/** One entry, checked: what to run, or why it can't be. */
function readEntry(name, entry) {
  if (!NAME.test(name)) return { name: String(name).slice(0, 32), problem: 'Give the server a short name of letters, digits, - or _.' };
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { name, problem: 'This entry isn’t a list of settings.' };
  if (entry.url !== undefined) return readRemote(name, entry);
  if (typeof entry.command !== 'string') return { name, problem: 'This entry has no "command" to run and no "url" to connect to.' };
  const command = entry.command.trim();
  if (!command || command.length > LIMITS.command || command.includes('\0')) return { name, problem: 'The "command" is empty or too long.' };
  const args = entry.args ?? [];
  if (!Array.isArray(args) || args.length > LIMITS.args || !args.every(arg => typeof arg === 'string' && arg.length <= LIMITS.arg && !arg.includes('\0'))) {
    return { name, problem: '"args" must be a list of words.' };
  }
  const env = entry.env ?? {};
  if (typeof env !== 'object' || Array.isArray(env) || Object.keys(env).length > LIMITS.env) return { name, problem: '"env" must be a list of names and values.' };
  for (const [key, value] of Object.entries(env)) {
    if (!ENV_NAME.test(key) || typeof value !== 'string' || value.length > LIMITS.value || value.includes('\0')) return { name, problem: `The setting "${key.slice(0, 40)}" in "env" can’t be used.` };
  }
  const cwd = entry.cwd ?? null;
  if (cwd !== null && (typeof cwd !== 'string' || !path.isAbsolute(cwd))) return { name, problem: '"cwd" must be a full folder path.' };
  const sorted = Object.fromEntries(Object.entries(env).sort(([a], [b]) => a.localeCompare(b)));
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify([command, args, sorted, cwd])).digest('hex');
  return { name, command, args, env: sorted, cwd, disabled: entry.disabled === true, fingerprint };
}

/** The servers in the file (each checked), or why the file can't be read. A missing file is an empty list. */
async function readConfig(file) {
  let raw;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { servers: [] };
    return { servers: [], problem: 'The tool servers file can’t be read.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { servers: [], problem: 'The tool servers file isn’t valid JSON. Check it for a missing comma or quote.' };
  }
  const list = parsed?.mcpServers ?? parsed?.servers;
  if (!list || typeof list !== 'object' || Array.isArray(list)) return { servers: [], problem: 'Put the servers under "mcpServers" in the file.' };
  const entries = Object.entries(list).slice(0, MAX_SERVERS);
  return { servers: entries.map(([name, entry]) => readEntry(name, entry)), ...(Object.keys(list).length > MAX_SERVERS ? { problem: `Only the first ${MAX_SERVERS} servers are used.` } : {}) };
}

/** Makes the file, empty, so there is something to open in an editor. Never overwrites one. */
async function ensureConfig(file) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, EXAMPLE, { flag: 'wx', mode: 0o600 }).catch(error => {
    if (error?.code !== 'EEXIST') throw error;
  });
}

/** What the person approved: per server, the fingerprint of what it runs and whether it is on. Main's own file. */
async function readApprovals(file) {
  try {
    const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
    const servers = saved?.servers && typeof saved.servers === 'object' ? saved.servers : {};
    return Object.fromEntries(Object.entries(servers).filter(([name, value]) => NAME.test(name) && typeof value?.fingerprint === 'string').map(([name, value]) => [name, { fingerprint: value.fingerprint, on: value.on === true }]));
  } catch {
    return {};
  }
}

async function writeApprovals(file, approvals) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify({ servers: approvals }, null, 2), { mode: 0o600 });
}

module.exports = { readConfig, readEntry, ensureConfig, readApprovals, writeApprovals, NAME, MAX_SERVERS };
