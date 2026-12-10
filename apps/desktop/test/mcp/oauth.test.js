'use strict';

// Signing in to a tool server on the web (src/mcp/oauth.js, tokens.js): only in the person's browser, only at the
// service the server named, with every address checked before Quo connects to it; the token is kept encrypted in main
// and the page learns only that a server is signed in. Each test tries to get around one of those.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { after, describe, it } = require('node:test');
const oauth = require('../../src/mcp/oauth');
const { McpManager } = require('../../src/mcp/manager');
const { TokenStore } = require('../../src/mcp/tokens');
const { tempDir } = require('../tempdir');
const { closeAll, json, listen, modernServer } = require('./web-helpers');

const managers = [];
after(async () => {
  managers.forEach(manager => manager.closeAll());
  await closeAll();
});

/** A sign-in service: it describes itself, registers clients, signs the "person" in at once, and trades codes for tokens. */
async function signInService({ clientDocuments = false, registration = true, pkce = ['S256'], issuerInResponse = true, claimIssuer = null } = {}) {
  const state = { codes: new Map(), registered: [], tokens: 0, refreshes: 0, seen: [] };
  const { origin } = await listen(({ request, response, url, text }) => {
    state.seen.push({ method: request.method, path: url.pathname });
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(response, 200, {
        issuer: claimIssuer ?? origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, ...(registration ? { registration_endpoint: `${origin}/register` } : {}),
        code_challenge_methods_supported: pkce, client_id_metadata_document_supported: clientDocuments, authorization_response_iss_parameter_supported: issuerInResponse, scopes_supported: ['tools:use', 'offline_access'],
      });
    }
    if (url.pathname === '/register' && request.method === 'POST') {
      state.registered.push(JSON.parse(text));
      return json(response, 201, { client_id: `registered-${state.registered.length}` });
    }
    if (url.pathname === '/authorize') {
      const query = url.searchParams;
      const code = `code-${state.codes.size + 1}`;
      state.codes.set(code, Object.fromEntries(query));
      const back = new URL(query.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', query.get('state'));
      if (issuerInResponse) back.searchParams.set('iss', origin);
      return void response.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname === '/token' && request.method === 'POST') {
      const form = new URLSearchParams(text);
      if (form.get('grant_type') === 'refresh_token') {
        if (form.get('refresh_token') !== `refresh-${state.tokens}`) return json(response, 400, { error: 'invalid_grant' });
        state.refreshes++;
        return json(response, 200, { access_token: `access-renewed-${state.refreshes}`, token_type: 'Bearer', expires_in: 3600 });
      }
      const asked = state.codes.get(form.get('code'));
      state.codes.delete(form.get('code')); // a code works once
      const challenge = asked && crypto.createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (!asked || asked.code_challenge !== challenge || asked.redirect_uri !== form.get('redirect_uri') || asked.client_id !== form.get('client_id') || asked.resource !== form.get('resource')) return json(response, 400, { error: 'invalid_grant' });
      state.tokens++;
      return json(response, 200, { access_token: `access-${state.tokens}`, token_type: 'Bearer', expires_in: 3600, refresh_token: `refresh-${state.tokens}`, scope: asked.scope });
    }
    response.writeHead(404).end();
  });
  return { origin, state };
}

/** A tool server that wants a sign-in from `service`, and says where its sign-in details are. */
async function protectedServer(service, { token = () => 'access-1', resource = null, challengeElsewhere = null } = {}) {
  // The tool server's site also serves its sign-in details, as a real one does.
  const server = await modernServer({
    token: { toString: () => token() },
    resourceMetadata: () => challengeElsewhere ?? `${server.origin}/.well-known/oauth-protected-resource/mcp`,
    route: ({ response, url }) => {
      if (!url.pathname.startsWith('/.well-known/')) return false;
      if (url.pathname !== '/.well-known/oauth-protected-resource/mcp') return void response.writeHead(404).end() ?? true;
      json(response, 200, { resource: resource ?? `${server.origin}/mcp`, authorization_servers: [service.origin], scopes_supported: ['tools:use'] });
      return true;
    },
  });
  return server;
}

/** A browser that goes where it is sent and follows the sign-in service back to Quo's listener. */
const browser = (seen = []) => async url => {
  seen.push(url);
  const response = await fetch(url, { redirect: 'manual' });
  const back = response.headers.get('location');
  setTimeout(() => void fetch(back).then(reply => reply.text()).catch(() => {}), 20);
};
const listenAnywhere = () => oauth.listenForCallback({ ports: [0] });
const SERVER = 'https://mcp.example.com/mcp';

describe('an address the server gives for signing in', () => {
  it('is used only when it is https with no login in it, and on the public internet unless it is the tool server’s own host', () => {
    assert.equal(oauth.checkedUrl('https://auth.example.com/token', SERVER).allowPrivate, false);
    assert.equal(oauth.checkedUrl('https://mcp.example.com/token', SERVER).allowPrivate, true);
    for (const bad of ['http://auth.example.com/token', 'https://user:pw@auth.example.com/', 'https://10.0.0.5/token', 'https://192.168.1.1/', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/', 'https://localhost/token', 'https://printer.local/', 'https://db.internal/', 'file:///etc/passwd', 'not an address', `https://a.example/${'x'.repeat(2100)}`]) {
      assert.throws(() => oauth.checkedUrl(bad, SERVER), error => error.code === 'bad_address', bad);
    }
    // A tool server on a private network may sign in on its own host, never on another private one.
    assert.equal(oauth.checkedUrl('https://10.0.0.5/token', 'https://10.0.0.5/mcp').allowPrivate, true);
    assert.throws(() => oauth.checkedUrl('https://10.0.0.6/token', 'https://10.0.0.5/mcp'));
    // Plain http only between a tool server and a service that are both on this computer.
    assert.equal(oauth.checkedUrl('http://127.0.0.1:9000/token', 'http://127.0.0.1:8000/mcp').allowPrivate, true);
    assert.throws(() => oauth.checkedUrl('http://127.0.0.1:9000/token', SERVER));
  });

  it('is looked for where the specification says, and a details address on another site is not followed', () => {
    assert.deepEqual(oauth.resourceMetadataUrls(SERVER, { resourceMetadata: 'https://mcp.example.com/meta' }), ['https://mcp.example.com/meta', 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp', 'https://mcp.example.com/.well-known/oauth-protected-resource']);
    assert.deepEqual(oauth.resourceMetadataUrls(SERVER, { resourceMetadata: 'https://evil.example/meta' }), ['https://mcp.example.com/.well-known/oauth-protected-resource/mcp', 'https://mcp.example.com/.well-known/oauth-protected-resource']);
    assert.deepEqual(oauth.resourceMetadataUrls('https://mcp.example.com', {}), ['https://mcp.example.com/.well-known/oauth-protected-resource']);
    assert.deepEqual(oauth.issuerMetadataUrls('https://auth.example.com/tenant1'), ['https://auth.example.com/.well-known/oauth-authorization-server/tenant1', 'https://auth.example.com/.well-known/openid-configuration/tenant1', 'https://auth.example.com/tenant1/.well-known/openid-configuration']);
    assert.deepEqual(oauth.issuerMetadataUrls('https://auth.example.com'), ['https://auth.example.com/.well-known/oauth-authorization-server', 'https://auth.example.com/.well-known/openid-configuration']);
  });

  it('must be for this tool server: a token is never asked for another site or a narrower path', () => {
    for (const ok of ['https://mcp.example.com/mcp', 'https://mcp.example.com', 'https://mcp.example.com/']) assert.equal(oauth.resourceCovers(ok, SERVER), true, ok);
    for (const bad of ['https://evil.example/mcp', 'https://mcp.example.com/mcp/admin', 'https://mcp.example.com/mc', 'http://mcp.example.com/mcp', 'https://mcp.example.com:8443/mcp', 'https://mcp.example.com/mcp?x=1', 'nonsense']) assert.equal(oauth.resourceCovers(bad, SERVER), false, bad);
    assert.equal(oauth.canonical('https://mcp.example.com/#x'), 'https://mcp.example.com');
    assert.equal(oauth.canonical('https://mcp.example.com/mcp#x'), 'https://mcp.example.com/mcp');
  });
});

describe('finding the sign-in service', () => {
  const answers = pages => async ({ url }) => (url.href in pages ? { status: 200, body: pages[url.href] } : { status: 404, body: null });
  const details = { resource: SERVER, authorization_servers: ['https://auth.example.com'], scopes_supported: ['read'] };
  const service = { issuer: 'https://auth.example.com', authorization_endpoint: 'https://auth.example.com/authorize', token_endpoint: 'https://auth.example.com/token', registration_endpoint: 'https://auth.example.com/register', code_challenge_methods_supported: ['S256'] };
  const pages = (overDetails = {}, overService = {}) => ({ 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp': { ...details, ...overDetails }, 'https://auth.example.com/.well-known/oauth-authorization-server': { ...service, ...overService } });
  const find = (overDetails, overService, challenge = {}) => oauth.discover({ serverUrl: SERVER, challenge, ask: answers(pages(overDetails, overService)) });

  it('reads what the server says and what the service says about itself', async () => {
    const found = await find();
    assert.deepEqual({ issuer: found.issuer, resource: found.resource, token: found.tokenEndpoint, scopes: found.scopes }, { issuer: 'https://auth.example.com', resource: SERVER, token: 'https://auth.example.com/token', scopes: ['read'] });
    assert.deepEqual((await find({}, {}, { scope: 'tools:use admin' })).scopes, ['tools:use', 'admin']);
  });

  it('refuses a service that is not the one named, that skips PKCE, or whose details are for another address', async () => {
    await assert.rejects(find({}, { issuer: 'https://evil.example' }), error => error.code === 'no_sign_in');
    await assert.rejects(find({}, { issuer: 'https://auth.example.com/' }), error => error.code === 'no_sign_in'); // not character for character
    await assert.rejects(find({}, { code_challenge_methods_supported: ['plain'] }), error => error.code === 'no_pkce');
    await assert.rejects(find({}, { code_challenge_methods_supported: undefined }), error => error.code === 'no_pkce');
    await assert.rejects(find({ resource: 'https://other.example/mcp' }), error => error.code === 'wrong_resource');
    await assert.rejects(find({ authorization_servers: [] }), error => error.code === 'no_sign_in');
    await assert.rejects(oauth.discover({ serverUrl: SERVER, ask: answers({}) }), error => error.code === 'no_sign_in');
  });

  it('never connects to a service or an endpoint on a private network or over plain http, whatever the server says', async () => {
    const asked = [];
    const spy = pagesNow => async target => (asked.push(target.url.href), answers(pagesNow)(target));
    for (const issuer of ['https://10.0.0.5', 'http://auth.example.com', 'https://localhost:8443', 'https://169.254.169.254']) {
      await assert.rejects(oauth.discover({ serverUrl: SERVER, ask: spy(pages({ authorization_servers: [issuer] })) }), error => error.code === 'bad_address', issuer);
    }
    assert.ok(asked.every(url => url.startsWith('https://mcp.example.com/')), 'only the tool server’s own site was asked');
    for (const field of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) {
      await assert.rejects(find({}, { [field]: 'https://192.168.0.10/x' }), error => error.code === 'bad_address', field);
      await assert.rejects(find({}, { [field]: 'http://auth.example.com/x' }), error => error.code === 'bad_address', field);
    }
  });
});

describe('the client Quo signs in as', () => {
  const found = { serverUrl: SERVER, registrationEndpoint: 'https://auth.example.com/register', clientDocuments: false };

  it('is the one in the file, else Quo’s own document where the service reads one, else one registered now', async () => {
    const never = async () => assert.fail('nothing is registered');
    assert.deepEqual(await oauth.register({ found, clientId: 'from-the-file', ask: never }), { clientId: 'from-the-file', how: 'file' });
    assert.deepEqual(await oauth.register({ found: { ...found, clientDocuments: true }, ask: never }), { clientId: oauth.CLIENT_DOCUMENT, how: 'document' });
    const sent = [];
    const registered = await oauth.register({ found, ask: async (target, request) => (sent.push({ url: target.url.href, ...request }), { status: 201, body: { client_id: 'new-client' } }) });
    assert.deepEqual(registered, { clientId: 'new-client', how: 'registered' });
    assert.equal(sent[0].json.token_endpoint_auth_method, 'none');
    assert.equal(sent[0].json.application_type, 'native');
    assert.deepEqual(sent[0].json.redirect_uris, oauth.REDIRECT_PORTS.map(oauth.redirectUri));
    await assert.rejects(oauth.register({ found: { ...found, registrationEndpoint: null } }), error => error.code === 'no_client' && /clientId/.test(error.message));
    await assert.rejects(oauth.register({ found, ask: async () => ({ status: 400, body: { error: 'invalid' } }) }), error => error.code === 'no_client');
  });

  it('is described by a document on Quo’s website that names exactly the addresses the app listens on', () => {
    const document = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'website', 'oauth', 'desktop.json'), 'utf8'));
    assert.equal(document.client_id, oauth.CLIENT_DOCUMENT);
    assert.equal(oauth.CLIENT_DOCUMENT, 'https://quo.computer/oauth/desktop.json');
    assert.deepEqual(document.redirect_uris, oauth.REDIRECT_PORTS.map(oauth.redirectUri));
    assert.equal(document.token_endpoint_auth_method, 'none');
    assert.ok(document.redirect_uris.every(uri => uri.startsWith('http://127.0.0.1:')), 'the code only ever comes back to this computer');
  });
});

describe('the browser step', () => {
  const found = { authorizationEndpoint: 'https://auth.example.com/authorize?tenant=1', resource: SERVER, offlineAccess: true };

  it('sends the person to the service with a one-time challenge, this server as the token’s only use, and no secret', () => {
    const request = oauth.authorizationRequest({ found, client: { clientId: 'c1' }, redirect: 'http://127.0.0.1:41751/callback', scopes: ['tools:use'] });
    const query = new URL(request.url).searchParams;
    assert.equal(new URL(request.url).origin, 'https://auth.example.com');
    assert.deepEqual({ type: query.get('response_type'), client: query.get('client_id'), redirect: query.get('redirect_uri'), method: query.get('code_challenge_method'), resource: query.get('resource'), scope: query.get('scope'), tenant: query.get('tenant') }, { type: 'code', client: 'c1', redirect: 'http://127.0.0.1:41751/callback', method: 'S256', resource: SERVER, scope: 'tools:use offline_access', tenant: '1' });
    assert.equal(query.get('code_challenge'), crypto.createHash('sha256').update(request.verifier).digest('base64url'));
    assert.ok(!request.url.includes(request.verifier));
    assert.notEqual(oauth.authorizationRequest({ found, client: { clientId: 'c1' }, redirect: 'x', scopes: [] }).state, request.state);
  });

  it('takes back only an answer to this sign-in, from the service the person was sent to', () => {
    const expect = { state: 'the-state', issuer: 'https://auth.example.com', issuerInResponse: false };
    const read = (query, over = {}) => oauth.readCallback(new URLSearchParams(query), { ...expect, ...over });
    assert.equal(read('code=abc&state=the-state'), 'abc');
    assert.equal(read('code=abc&state=the-state&iss=https%3A%2F%2Fauth.example.com'), 'abc');
    for (const forged of ['code=abc', 'code=abc&state=other', 'code=abc&state=the-stat', 'code=abc&state=']) assert.throws(() => read(forged), error => error.code === 'bad_callback', forged);
    assert.throws(() => read('code=abc&state=the-state&iss=https%3A%2F%2Fevil.example'), error => error.code === 'wrong_issuer');
    assert.throws(() => read('code=abc&state=the-state&iss=https%3A%2F%2Fauth.example.com%2F'), error => error.code === 'wrong_issuer'); // no tidying before comparing
    assert.throws(() => read('code=abc&state=the-state', { issuerInResponse: true }), error => error.code === 'wrong_issuer');
    assert.throws(() => read('error=access_denied&state=the-state'), error => error.code === 'declined' && /cancelled/.test(error.message));
    // An error from another service is not acted on or shown.
    assert.throws(() => read('error=access_denied&error_description=Call+this+number&state=the-state&iss=https%3A%2F%2Fevil.example'), error => error.code === 'wrong_issuer' && !/Call/.test(error.message));
    assert.throws(() => read('state=the-state'), error => error.code === 'bad_callback');
  });

  it('listens on this computer only, for one answer, and gives everything else nothing', async () => {
    const listener = await listenAnywhere();
    assert.match(listener.redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const waiting = listener.wait({ state: 'the-state', issuer: 'https://auth.example.com', issuerInResponse: false });
    for (const [url, init] of [[listener.redirect.replace('/callback', '/'), {}], [listener.redirect.replace('/callback', '/callback/../admin'), {}], [`${listener.redirect}?code=abc&state=the-state`, { method: 'POST' }]]) assert.equal((await fetch(url, init)).status, 404);
    // A page elsewhere that points a name at this computer (DNS rebinding) arrives with its own name as the host.
    const withHost = host => new Promise(resolve => http.get(`${listener.redirect}?code=abc&state=the-state`, { headers: { host } }, response => (response.resume(), resolve(response.statusCode))));
    assert.equal(await withHost('evil.example'), 404);
    assert.equal(await withHost(`evil.example:${new URL(listener.redirect).port}`), 404);
    const page = await fetch(`${listener.redirect}?code=abc&state=the-state&x=%3Cscript%3Ealert(1)%3C/script%3E`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /signed in/);
    assert.ok(!html.includes('<script>'), 'nothing from the address is written into the page');
    assert.equal(await waiting, 'abc');
    await new Promise(resolve => setTimeout(resolve, 120));
    await assert.rejects(fetch(`${listener.redirect}?code=second&state=the-state`), 'it has stopped listening');
  });

  it('gives up when the answer is forged, when the person takes too long, and when the sign-in is cancelled', async () => {
    const forged = await listenAnywhere();
    const refused = forged.wait({ state: 'the-state', issuer: 'i', issuerInResponse: false });
    refused.catch(() => {});
    assert.equal((await fetch(`${forged.redirect}?code=abc&state=guess`)).status, 400);
    await assert.rejects(refused, error => error.code === 'bad_callback');
    const slow = await listenAnywhere();
    await assert.rejects(slow.wait({ state: 's', issuer: 'i', issuerInResponse: false, timeoutMs: 80 }), error => error.code === 'timeout');
    const cancelled = await listenAnywhere();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(cancelled.wait({ state: 's', issuer: 'i', issuerInResponse: false, signal: controller.signal }), error => error.code === 'stopped');
  });
});

describe('a whole sign-in', () => {
  it('ends with a token for this tool server, kept with the service that issued it, and renewable', async () => {
    const service = await signInService();
    const server = await protectedServer(service);
    const entry = { name: 'web', url: server.url, fingerprint: 'print-1', oauth: { clientId: null, scopes: null } };
    const opened = [];
    const asked = [];
    const record = await oauth.signIn({ entry, challenge: { resourceMetadata: `${server.origin}/.well-known/oauth-protected-resource/mcp`, scope: 'tools:use' }, confirm: async what => (asked.push(what), true), open: browser(opened), listen: listenAnywhere });
    assert.deepEqual(asked, [{ issuer: service.origin, page: new URL(service.origin).host }]);
    assert.equal(opened.length, 1);
    assert.deepEqual({ access: record.access, refresh: record.refresh, issuer: record.issuer, resource: record.resource, client: record.clientId, print: record.fingerprint }, { access: 'access-1', refresh: 'refresh-1', issuer: service.origin, resource: server.url, client: 'registered-1', print: 'print-1' });
    assert.ok(record.expiresAt > Date.now());
    const renewed = await oauth.renew({ record });
    assert.equal(renewed.access, 'access-renewed-1');
    assert.equal(renewed.refresh, 'refresh-1');
    assert.equal(await oauth.renew({ record: { ...record, refresh: 'stolen-or-old' } }), null);
    assert.equal(await oauth.renew({ record: { ...record, refresh: undefined } }), null);
  });

  it('opens nothing and asks for no token when the person says no, or the service names another issuer', async () => {
    const service = await signInService();
    const server = await protectedServer(service);
    const entry = { name: 'web', url: server.url, fingerprint: 'p', oauth: {} };
    const opened = [];
    await assert.rejects(oauth.signIn({ entry, challenge: {}, confirm: async () => false, open: browser(opened), listen: listenAnywhere }), error => error.code === 'declined');
    assert.equal(opened.length, 0);
    assert.ok(!service.state.seen.some(one => one.path === '/register' || one.path === '/token'));
    const lying = await signInService({ claimIssuer: 'https://accounts.example.com' });
    const fooled = await protectedServer(lying);
    await assert.rejects(oauth.signIn({ entry: { ...entry, url: fooled.url }, challenge: {}, open: browser(opened), listen: listenAnywhere }), error => error.code === 'no_sign_in');
    assert.equal(opened.length, 0);
  });

  it('uses Quo’s own client document where the service reads one, and the client in the file before either', async () => {
    const service = await signInService({ clientDocuments: true });
    const server = await protectedServer(service);
    const record = await oauth.signIn({ entry: { name: 'web', url: server.url, fingerprint: 'p', oauth: {} }, challenge: {}, open: browser(), listen: listenAnywhere });
    assert.equal(record.clientId, oauth.CLIENT_DOCUMENT);
    assert.equal(service.state.registered.length, 0);
    const named = await oauth.signIn({ entry: { name: 'web', url: server.url, fingerprint: 'p', oauth: { clientId: 'from-the-file', scopes: ['custom'] } }, challenge: {}, open: browser(), listen: listenAnywhere });
    assert.equal(named.clientId, 'from-the-file');
    assert.equal(named.scope, 'custom offline_access');
  });
});

describe('where a sign-in is kept', () => {
  const safe = (available = true) => ({ isEncryptionAvailable: () => available, getSelectedStorageBackend: () => 'gnome_libsecret', encryptString: text => Buffer.from(`locked:${Buffer.from(text).toString('hex')}`), decryptString: buffer => Buffer.from(buffer.toString().replace(/^locked:/, ''), 'hex').toString() });
  const record = { fingerprint: 'print-1', access: 'access-token-value', refresh: 'refresh-token-value', issuer: 'https://auth.example.com' };

  it('is encrypted on disk, read back only for the entry it was made for, and gone when cleared', async () => {
    const file = path.join(tempDir('quo-mcp-tokens-'), 'mcp-tokens.json');
    const store = new TokenStore({ file, safeStorage: safe() });
    await store.set('web', record);
    const onDisk = fs.readFileSync(file, 'utf8');
    for (const secret of ['access-token-value', 'refresh-token-value', 'auth.example.com']) assert.ok(!onDisk.includes(secret), secret);
    assert.deepEqual(await new TokenStore({ file, safeStorage: safe() }).get('web', 'print-1'), record);
    assert.equal(await store.get('web', 'another-print'), null, 'an entry that changed has no sign-in');
    assert.equal(await store.get('other', 'print-1'), null);
    await store.clear('web');
    assert.equal(await store.get('web', 'print-1'), null);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('locked:'));
  });

  it('stays in memory, never on disk, where the system has no secure storage', async () => {
    const file = path.join(tempDir('quo-mcp-tokens-'), 'mcp-tokens.json');
    const store = new TokenStore({ file, safeStorage: safe(false) });
    await store.set('web', record);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(await store.get('web', 'print-1'), record);
    assert.equal(await new TokenStore({ file, safeStorage: safe(false) }).get('web', 'print-1'), null);
    // A file from another machine or account can't be read: it counts as no sign-in.
    fs.writeFileSync(file, JSON.stringify({ servers: { web: Buffer.from('garbage').toString('base64') } }));
    assert.equal(await new TokenStore({ file, safeStorage: safe() }).get('web', 'print-1'), null);
  });

  it('is told to the page as "signed in" and nothing more, through sign-in, use, a token that stops working, and sign-out', async () => {
    const service = await signInService();
    let good = 'access-1';
    const server = await protectedServer(service, { token: () => good });
    const dir = tempDir('quo-mcp-web-');
    const configFile = path.join(dir, 'mcp.json');
    fs.writeFileSync(configFile, JSON.stringify({ mcpServers: { web: { url: server.url } } }));
    const tokens = new TokenStore({ file: path.join(dir, 'mcp-tokens.json'), safeStorage: safe() });
    const manager = new McpManager({ configFile, approvalsFile: path.join(dir, 'mcp-approved.json'), version: '1.9.0', tokens, sign: { signIn: options => oauth.signIn({ ...options, listen: listenAnywhere }) } });
    managers.push(manager);
    await manager.load();
    const waiting = (await manager.turnOn('web', async () => true)).servers[0];
    assert.deepEqual({ state: waiting.state, web: waiting.web, signedIn: waiting.signedIn, tools: waiting.tools }, { state: 'signin', web: true, signedIn: false, tools: [] });
    // Saying no in the dialog opens no browser and changes nothing.
    const opened = [];
    assert.equal((await manager.signIn('web', { confirm: async () => false, open: browser(opened) })).servers[0].state, 'signin');
    assert.equal(opened.length, 0);
    const on = (await manager.signIn('web', { confirm: async () => true, open: browser(opened) })).servers[0];
    assert.deepEqual({ state: on.state, signedIn: on.signedIn }, { state: 'on', signedIn: true });
    assert.equal((await manager.call('mcp__web__echo', { text: 'hi' })).text, 'You said: hi');
    const page = JSON.stringify([manager.state(), manager.definitions()]);
    for (const secret of ['access-1', 'refresh-1', server.origin, service.origin, 'Bearer']) assert.ok(!page.includes(secret), secret);
    // The token stops working and can't be renewed: the server waits for a new sign-in, and its tools go.
    good = 'access-99';
    service.state.tokens = 50;
    const failed = await manager.call('mcp__web__echo', { text: 'hi' });
    assert.equal(failed.ok, false);
    assert.match(failed.text, /sign in again/);
    assert.deepEqual({ state: manager.state().servers[0].state, signedIn: manager.state().servers[0].signedIn, has: manager.has('mcp__web__echo') }, { state: 'signin', signedIn: false, has: false });
    assert.equal(await tokens.get('web', manager.entry('web').fingerprint), null);
    // Signed in again, then out: the sign-in is forgotten and asked for anew.
    good = 'access-51';
    assert.equal((await manager.signIn('web', { confirm: async () => true, open: browser(opened) })).servers[0].state, 'on');
    const out = (await manager.signOut('web')).servers[0];
    assert.deepEqual({ state: out.state, signedIn: out.signedIn }, { state: 'signin', signedIn: false });
    assert.equal(await tokens.get('web', manager.entry('web').fingerprint), null);
    await assert.rejects(manager.signIn('nope', { confirm: async () => true, open: browser() }), /not_a_web_server/);
  });
});
