'use strict';

// Signing in to a tool server on the web, the way the MCP specification sets out (OAuth 2.1): the server says where its
// sign-in service is, the person signs in there in their own browser, and the browser hands a one-time code back to a
// listener on this computer that Quo opens for those few minutes. Quo trades the code for a token and keeps it in
// tokens.js. Run only by manager.js, from main, after the person agreed in a native dialog (ipc.js).
//
// What must not erode:
// - The person signs in only in their own browser. Quo never sees a password.
// - Every address learned from the server (where its sign-in details are, the sign-in service, its endpoints) is checked
//   before Quo connects to it: https, no login in the address, and a public address unless it is the tool server's own
//   host, which the person approved. Redirects are never followed.
// - The sign-in service must be the one the server named: its details must carry the same issuer, and a code that
//   comes back naming another issuer is thrown away (RFC 9207).
// - The code is bound to this sign-in by PKCE (S256, required) and a state value only this attempt knows.
// - The token is asked for this tool server only (the `resource` parameter, RFC 8707), and is never sent anywhere but
//   the tool server's own address (remote.js) and, to renew it, the sign-in service that issued it.

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { guardedLookup, isPublicAddress } = require('../web/guard');

/** Quo's description of itself as a sign-in client, for services that read one (website/oauth/desktop.json; a test compares them). */
const CLIENT_DOCUMENT = 'https://quo.computer/oauth/desktop.json';
/** Where the browser hands the code back: this computer only. The ports are fixed because the client document lists them. */
const REDIRECT_PORTS = [41751, 41752, 41753];
const CALLBACK_PATH = '/callback';
const redirectUri = port => `http://127.0.0.1:${port}${CALLBACK_PATH}`;
const SIGN_IN_MS = 5 * 60_000;
const REQUEST_MS = 20_000;
const MAX_JSON = 200 * 1024;
const TOKEN = /^[\x20-\x7e]{1,16384}$/;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

class OAuthError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * An address the server gave, checked before Quo connects to it. `server` is the tool server's own address: its host is
 * the one place that may be on a private network, because the person approved it.
 */
function checkedUrl(input, server, what = 'address') {
  let url;
  try {
    url = new URL(String(input));
  } catch {
    throw new OAuthError('bad_address', `The tool server gave a sign-in ${what} that isn’t a web address.`);
  }
  const own = new URL(server);
  const sameHost = url.host === own.host;
  const local = url.protocol === 'http:' && LOOPBACK.test(url.hostname) && own.protocol === 'http:' && LOOPBACK.test(own.hostname);
  if (String(input).length > 2000 || url.username || url.password || (url.protocol !== 'https:' && !local)) throw new OAuthError('bad_address', `The tool server gave a sign-in ${what} Quo doesn’t use (it must be an https address).`);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!sameHost && !local && (net.isIP(host) ? !isPublicAddress(host) : /^localhost$|\.localhost$|\.local$|\.internal$/i.test(host))) {
    throw new OAuthError('bad_address', `The tool server gave a sign-in ${what} on a private network, which Quo doesn’t connect to.`);
  }
  return { url, allowPrivate: sameHost || local };
}

/** One request for JSON, to an address already checked: no redirects, a size and time limit, public addresses only unless allowed. */
function requestJson({ url, allowPrivate }, { method = 'GET', form = null, json = null } = {}) {
  return new Promise((resolve, reject) => {
    const body = form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : null;
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method,
      lookup: allowPrivate ? undefined : guardedLookup,
      headers: { accept: 'application/json', 'user-agent': 'Quo (+https://quo.computer)', ...(body ? { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json', 'content-length': Buffer.byteLength(body) } : {}) },
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_JSON) return request.destroy(new OAuthError('too_large', 'The sign-in service sent more than Quo reads.'));
        chunks.push(chunk);
      });
      response.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          // Not JSON: the caller decides what a status without a body means.
        }
        resolve({ status: response.statusCode ?? 0, body: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null });
      });
      response.on('error', () => reject(new OAuthError('unreachable', 'The sign-in service’s answer couldn’t be read.')));
    });
    const timer = setTimeout(() => request.destroy(new OAuthError('timeout', 'The sign-in service took too long to answer.')), REQUEST_MS);
    request.on('close', () => clearTimeout(timer));
    request.on('error', error => reject(error instanceof OAuthError ? error : new OAuthError(error?.code === 'blocked' ? 'bad_address' : 'unreachable', error?.code === 'blocked' ? 'That sign-in address is on a private network, which Quo doesn’t connect to.' : 'The sign-in service couldn’t be reached.')));
    if (body) request.write(body);
    request.end();
  });
}

/** Where the server's sign-in details may be: the address its refusal named (same site only), then the standard places. */
function resourceMetadataUrls(serverUrl, challenge) {
  const server = new URL(serverUrl);
  const urls = [];
  if (challenge?.resourceMetadata) {
    try {
      // On the tool server's own site only: this address comes from the server, and nothing says it may send Quo elsewhere.
      if (new URL(challenge.resourceMetadata).origin === server.origin) urls.push(challenge.resourceMetadata);
    } catch {
      // Not an address: the standard places are tried.
    }
  }
  const path = server.pathname.replace(/\/+$/, '');
  if (path) urls.push(`${server.origin}/.well-known/oauth-protected-resource${path}`);
  urls.push(`${server.origin}/.well-known/oauth-protected-resource`);
  return [...new Set(urls)];
}

/** Where a sign-in service describes itself, in the order the specification gives. */
function issuerMetadataUrls(issuer) {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, '');
  return path
    ? [`${url.origin}/.well-known/oauth-authorization-server${path}`, `${url.origin}/.well-known/openid-configuration${path}`, `${url.origin}${path}/.well-known/openid-configuration`]
    : [`${url.origin}/.well-known/oauth-authorization-server`, `${url.origin}/.well-known/openid-configuration`];
}

/** Whether a token for `resource` is a token for the tool server at `serverUrl`: the same site, and its path at or above the server's. */
function resourceCovers(resource, serverUrl) {
  try {
    const named = new URL(resource);
    const server = new URL(serverUrl);
    if (named.origin !== server.origin || named.hash || named.search) return false;
    const base = named.pathname.replace(/\/+$/, '');
    const path = server.pathname.replace(/\/+$/, '');
    return path === base || path.startsWith(`${base}/`);
  } catch {
    return false;
  }
}

/** The tool server's address as a token is asked for it: no fragment, and no lone "/" after the host. */
function canonical(serverUrl) {
  const url = new URL(serverUrl);
  url.hash = '';
  return url.pathname === '/' && !url.search ? url.origin : url.href;
}

/** Finds the server's sign-in service and what it supports. `ask` is requestJson (tests give their own). */
async function discover({ serverUrl, challenge = {}, ask = requestJson }) {
  let resource = null;
  for (const candidate of resourceMetadataUrls(serverUrl, challenge)) {
    const answer = await ask(checkedUrl(candidate, serverUrl, 'details address')).catch(() => null);
    if (answer?.status === 200 && answer.body && Array.isArray(answer.body.authorization_servers)) {
      resource = answer.body;
      break;
    }
  }
  if (!resource) throw new OAuthError('no_sign_in', 'This tool server doesn’t say how to sign in to it. If it gave you a token, put it in "headers" in the file.');
  // The token will be asked for the resource the server names, which must be this server.
  const named = typeof resource.resource === 'string' && resourceCovers(resource.resource, serverUrl) ? resource.resource : null;
  if (typeof resource.resource === 'string' && !named) throw new OAuthError('wrong_resource', 'The sign-in details this tool server gave are for another address, so Quo didn’t use them.');
  const issuer = resource.authorization_servers.find(value => typeof value === 'string');
  if (!issuer) throw new OAuthError('no_sign_in', 'This tool server names no sign-in service.');
  checkedUrl(issuer, serverUrl, 'service');
  let metadata = null;
  for (const candidate of issuerMetadataUrls(issuer)) {
    const answer = await ask(checkedUrl(candidate, serverUrl, 'service')).catch(() => null);
    // The details must be the named service's own: the same issuer, character for character.
    if (answer?.status === 200 && answer.body?.issuer === issuer) {
      metadata = answer.body;
      break;
    }
  }
  if (!metadata) throw new OAuthError('no_sign_in', 'The tool server’s sign-in service didn’t describe itself in a way Quo could check.');
  if (typeof metadata.authorization_endpoint !== 'string' || typeof metadata.token_endpoint !== 'string') throw new OAuthError('no_sign_in', 'The sign-in service doesn’t offer the kind of sign-in Quo uses.');
  if (!Array.isArray(metadata.code_challenge_methods_supported) || !metadata.code_challenge_methods_supported.includes('S256')) throw new OAuthError('no_pkce', 'The sign-in service doesn’t protect the sign-in the way Quo requires (PKCE), so Quo didn’t use it.');
  checkedUrl(metadata.authorization_endpoint, serverUrl, 'page');
  checkedUrl(metadata.token_endpoint, serverUrl, 'service');
  if (metadata.registration_endpoint !== undefined) checkedUrl(metadata.registration_endpoint, serverUrl, 'service');
  const offered = Array.isArray(resource.scopes_supported) ? resource.scopes_supported.filter(scope => typeof scope === 'string') : [];
  return {
    serverUrl,
    resource: named ?? canonical(serverUrl),
    issuer,
    authorizationEndpoint: metadata.authorization_endpoint,
    tokenEndpoint: metadata.token_endpoint,
    registrationEndpoint: typeof metadata.registration_endpoint === 'string' ? metadata.registration_endpoint : null,
    clientDocuments: metadata.client_id_metadata_document_supported === true,
    issuerInResponse: metadata.authorization_response_iss_parameter_supported === true,
    offlineAccess: Array.isArray(metadata.scopes_supported) && metadata.scopes_supported.includes('offline_access'),
    // What the server's refusal asked for comes first; otherwise what its details list.
    scopes: challenge.scope ? challenge.scope.split(/\s+/).filter(Boolean) : offered,
  };
}

/** The client Quo signs in as: the one the person named in the file, else Quo's own document where the service reads one, else one registered now. */
async function register({ found, clientId = null, ask = requestJson }) {
  if (clientId) return { clientId, how: 'file' };
  if (found.clientDocuments) return { clientId: CLIENT_DOCUMENT, how: 'document' };
  if (!found.registrationEndpoint) throw new OAuthError('no_client', 'This sign-in service needs Quo to be registered with it first. Put the client id it gave you under "oauth": { "clientId": … } in the file.');
  const answer = await ask(checkedUrl(found.registrationEndpoint, found.serverUrl, 'service'), {
    method: 'POST',
    json: { client_name: 'Quo', client_uri: 'https://quo.computer', redirect_uris: REDIRECT_PORTS.map(redirectUri), grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native' },
  });
  const id = answer.body?.client_id;
  if (answer.status < 200 || answer.status >= 300 || typeof id !== 'string' || !TOKEN.test(id)) throw new OAuthError('no_client', 'The sign-in service didn’t accept Quo as a client.');
  const secret = typeof answer.body.client_secret === 'string' && TOKEN.test(answer.body.client_secret) ? answer.body.client_secret : null;
  return { clientId: id, ...(secret ? { clientSecret: secret } : {}), how: 'registered' };
}

const base64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The page the browser is sent to, with the secret only this attempt knows (kept here) and its challenge (sent). */
function authorizationRequest({ found, client, redirect, scopes }) {
  const verifier = base64url(crypto.randomBytes(48));
  const state = base64url(crypto.randomBytes(24));
  const url = new URL(found.authorizationEndpoint);
  const wanted = [...new Set([...scopes, ...(found.offlineAccess ? ['offline_access'] : [])])];
  for (const [key, value] of Object.entries({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: redirect,
    code_challenge: base64url(crypto.createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    state,
    resource: found.resource,
    ...(wanted.length ? { scope: wanted.join(' ') } : {}),
  })) url.searchParams.set(key, value);
  return { url: url.href, verifier, state };
}

const same = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/**
 * What the browser brought back, checked: it must carry this attempt's state, and name the sign-in service Quo sent the
 * person to whenever it names one (always, when the service says it does). Returns the code, or throws.
 */
function readCallback(query, { state, issuer, issuerInResponse }) {
  if (!query.has('state') || !same(query.get('state'), state)) throw new OAuthError('bad_callback', 'Something else answered the sign-in, so Quo ignored it.');
  const named = query.get('iss');
  if (named !== null ? named !== issuer : issuerInResponse) throw new OAuthError('wrong_issuer', 'The sign-in came back from a different service than the one Quo sent you to, so Quo didn’t use it.');
  if (query.has('error')) throw new OAuthError('declined', query.get('error') === 'access_denied' ? 'The sign-in was cancelled.' : 'The sign-in service didn’t complete the sign-in.');
  const code = query.get('code');
  if (!code || !TOKEN.test(code)) throw new OAuthError('bad_callback', 'The sign-in came back without a code.');
  return code;
}

const PAGE = message => `<!doctype html><meta charset="utf-8"><title>Quo</title><body style="font:16px system-ui,sans-serif;margin:15vh auto;max-width:28em;text-align:center"><h1 style="font-size:1.3em">${message}</h1><p>You can close this tab and go back to Quo.</p>`;

/**
 * Opens the listener the browser comes back to: on this computer only, on the first of Quo's ports that is free. It
 * answers one sign-in and closes; anything that isn't the callback gets nothing.
 */
async function listenForCallback({ ports = REDIRECT_PORTS, createServer = http.createServer } = {}) {
  let settle = null;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const host = String(request.headers.host ?? '');
    if (request.method !== 'GET' || url.pathname !== CALLBACK_PATH || !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host) || !settle) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      return void response.end('Not found');
    }
    const outcome = settle(url.searchParams);
    response.writeHead(outcome.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
    response.end(PAGE(outcome.ok ? 'You’re signed in.' : 'The sign-in didn’t work.'));
  });
  let port = null;
  for (const candidate of ports) {
    const bound = await new Promise(resolve => {
      server.once('error', () => resolve(false));
      server.listen(candidate, '127.0.0.1', () => resolve(true));
    });
    if (bound) {
      port = server.address().port;
      break;
    }
    server.removeAllListeners('error');
  }
  if (port === null) throw new OAuthError('busy', 'Quo couldn’t listen for the sign-in on this computer (its ports are in use). Close other sign-ins and try again.');
  const close = () => {
    settle = null;
    server.close();
    server.closeAllConnections?.();
  };
  return {
    redirect: redirectUri(port),
    close,
    /** Waits for the browser, at most a few minutes, or until `signal` stops it. */
    wait: ({ state, issuer, issuerInResponse, timeoutMs = SIGN_IN_MS, signal }) =>
      new Promise((resolve, reject) => {
        const done = (finish, value) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', stop);
          setTimeout(close, 50); // after the page has gone to the browser
          finish(value);
        };
        const timer = setTimeout(() => done(reject, new OAuthError('timeout', 'The sign-in wasn’t finished in time.')), timeoutMs);
        const stop = () => done(reject, new OAuthError('stopped', 'The sign-in was cancelled.'));
        if (signal?.aborted) return stop();
        signal?.addEventListener('abort', stop, { once: true });
        settle = query => {
          settle = null; // one answer only
          try {
            const code = readCallback(query, { state, issuer, issuerInResponse });
            done(resolve, code);
            return { ok: true };
          } catch (error) {
            done(reject, error);
            return { ok: false };
          }
        };
      }),
  };
}

/** A token answer, checked and turned into what tokens.js keeps. */
function readTokens(answer, now) {
  const body = answer.body;
  if (answer.status < 200 || answer.status >= 300 || !body || typeof body.access_token !== 'string' || !TOKEN.test(body.access_token) || String(body.token_type ?? '').toLowerCase() !== 'bearer') return null;
  const seconds = Number(body.expires_in);
  return {
    access: body.access_token,
    ...(typeof body.refresh_token === 'string' && TOKEN.test(body.refresh_token) ? { refresh: body.refresh_token } : {}),
    ...(Number.isFinite(seconds) && seconds > 0 ? { expiresAt: now + Math.min(seconds, 366 * 86400) * 1000 } : {}),
    ...(typeof body.scope === 'string' ? { scope: body.scope.slice(0, 2000) } : {}),
  };
}

const clientFields = client => ({ client_id: client.clientId, ...(client.clientSecret ? { client_secret: client.clientSecret } : {}) });

/** Trades the browser's code for a token, at the sign-in service the person was sent to. */
async function exchange({ found, client, code, verifier, redirect, ask = requestJson, now = Date.now() }) {
  const answer = await ask(checkedUrl(found.tokenEndpoint, found.serverUrl, 'service'), { method: 'POST', form: { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, resource: found.resource, ...clientFields(client) } });
  const tokens = readTokens(answer, now);
  if (!tokens) throw new OAuthError('no_token', 'The sign-in service didn’t give Quo a token.');
  return tokens;
}

/** Renews a sign-in with the token kept for that. Null when the service won't: the person signs in again. */
async function renew({ record, ask = requestJson, now = Date.now() }) {
  if (!record?.refresh || !record.tokenEndpoint) return null;
  let answer;
  try {
    answer = await ask(checkedUrl(record.tokenEndpoint, record.serverUrl, 'service'), { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: record.refresh, resource: record.resource, client_id: record.clientId, ...(record.clientSecret ? { client_secret: record.clientSecret } : {}) } });
  } catch {
    return null;
  }
  const tokens = readTokens(answer, now);
  // A service that doesn't send a new renewal token leaves the old one in use.
  return tokens ? { ...record, ...tokens, refresh: tokens.refresh ?? record.refresh, expiresAt: tokens.expiresAt } : null;
}

/**
 * The whole sign-in for one entry. `open(url)` shows the sign-in page in the person's browser. Returns the record
 * tokens.js keeps; throws an OAuthError that says what went wrong.
 */
async function signIn({ entry, challenge, open, confirm = async () => true, ask = requestJson, listen = listenForCallback, signal, now = Date.now }) {
  const found = await discover({ serverUrl: entry.url, challenge, ask });
  // The person sees which service their browser is about to open, and agrees, before anything more happens (ipc.js).
  if (!(await confirm({ issuer: found.issuer, page: new URL(found.authorizationEndpoint).host }))) throw new OAuthError('declined', 'The sign-in was cancelled.');
  const listener = await listen();
  try {
    const client = await register({ found, clientId: entry.oauth?.clientId ?? null, ask });
    const request = authorizationRequest({ found, client, redirect: listener.redirect, scopes: entry.oauth?.scopes ?? found.scopes });
    await open(request.url);
    const code = await listener.wait({ state: request.state, issuer: found.issuer, issuerInResponse: found.issuerInResponse, signal });
    const tokens = await exchange({ found, client, code, verifier: request.verifier, redirect: listener.redirect, ask, now: now() });
    return { fingerprint: entry.fingerprint, serverUrl: entry.url, issuer: found.issuer, resource: found.resource, tokenEndpoint: found.tokenEndpoint, clientId: client.clientId, ...(client.clientSecret ? { clientSecret: client.clientSecret } : {}), ...tokens };
  } catch (error) {
    listener.close();
    throw error;
  }
}

module.exports = { OAuthError, canonical, CLIENT_DOCUMENT, REDIRECT_PORTS, redirectUri, checkedUrl, requestJson, resourceMetadataUrls, issuerMetadataUrls, resourceCovers, discover, register, authorizationRequest, readCallback, listenForCallback, readTokens, exchange, renew, signIn };
