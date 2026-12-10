'use strict';

// Stand-ins for the tests of tool servers on the web (remote.test.js, oauth.test.js): a tool server that speaks the
// current protocol, one that speaks the earlier one, and a sign-in service. Each listens on this computer only, on a
// port the system picks, for the length of a test. They answer like real ones, and misbehave where a test asks them to.

const http = require('node:http');

const servers = [];
const closeAll = () => Promise.all(servers.splice(0).map(server => new Promise(resolve => (server.closeAllConnections?.(), server.close(resolve)))));

function listen(handler) {
  return new Promise(resolve => {
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = JSON.parse(text);
      } catch {
        // Not JSON (a form, or nothing).
      }
      try {
        await handler({ request, response, body, text, url: new URL(request.url, 'http://127.0.0.1') });
      } catch (error) {
        response.writeHead(500).end(String(error?.message));
      }
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

const json = (response, status, body, headers = {}) => response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
const decoded = value => (/^=\?base64\?(.*)\?=$/.exec(String(value ?? ''))?.[1] !== undefined ? Buffer.from(/^=\?base64\?(.*)\?=$/.exec(value)[1], 'base64').toString('utf8') : value);

const TOOLS = [
  { name: 'echo', description: 'Says back what it is given.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'stream', description: 'Answers as a stream, with progress first.', inputSchema: { type: 'object' } },
  { name: 'needs input', description: 'Asks for more than Quo gives.', inputSchema: { type: 'object' } },
  { name: 'regional', description: 'Wants a parameter as a header too.', inputSchema: { type: 'object', properties: { region: { type: 'string', 'x-mcp-header': 'Region' }, nested: { type: 'object', properties: { count: { type: 'integer', 'x-mcp-header': 'Count' } } } } } },
  { name: 'badly annotated', description: 'Its header annotation is on a list item, which the protocol forbids.', inputSchema: { type: 'object', properties: { list: { type: 'array', items: { type: 'string', 'x-mcp-header': 'Item' } } } } },
  { name: 'huge', description: 'Returns far too much.', inputSchema: { type: 'object' } },
];

/** A tool server on the current protocol (2026-07-28): no handshake, every request says its version, headers mirror the body. */
async function modernServer({ token = null, resourceMetadata = null, route = null } = {}) {
  const seen = [];
  const { origin } = await listen(({ request, response, body, url }) => {
    // Pages of the site that aren't the tool server itself (its sign-in details).
    if (route?.({ request, response, url })) return;
    seen.push({ method: request.method, headers: request.headers, body });
    if (token && request.headers.authorization !== `Bearer ${token}`) {
      return void response.writeHead(401, { 'www-authenticate': `Bearer ${resourceMetadata ? `resource_metadata="${resourceMetadata()}", ` : ''}scope="tools:use"` }).end();
    }
    if (request.method !== 'POST') return void response.writeHead(405).end();
    const fail = (code, message, data) => json(response, 400, { jsonrpc: '2.0', id: body?.id ?? null, error: { code, message, ...(data ? { data } : {}) } });
    const meta = body?.params?._meta ?? {};
    if (body?.method === 'initialize') return json(response, 400, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'This server speaks 2026-07-28 only.' } });
    if (request.headers['mcp-protocol-version'] !== '2026-07-28' || meta['io.modelcontextprotocol/protocolVersion'] !== '2026-07-28') return fail(-32022, 'Unsupported protocol version', { supported: ['2026-07-28'], requested: request.headers['mcp-protocol-version'] ?? null });
    if (request.headers['mcp-method'] !== body.method) return fail(-32020, 'Header mismatch: Mcp-Method');
    if (!meta['io.modelcontextprotocol/clientInfo'] || !meta['io.modelcontextprotocol/clientCapabilities']) return fail(-32020, 'Missing request metadata');
    const done = result => json(response, 200, { jsonrpc: '2.0', id: body.id, result: { resultType: 'complete', ...result } });
    if (body.method === 'tools/list') return done({ tools: TOOLS, ttlMs: 1000, cacheScope: 'private' });
    if (body.method !== 'tools/call') return json(response, 404, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } });
    const { name, arguments: args = {} } = body.params;
    if (decoded(request.headers['mcp-name']) !== name) return fail(-32020, 'Header mismatch: Mcp-Name');
    if (name === 'echo') return done({ content: [{ type: 'text', text: `You said: ${args.text}` }] });
    if (name === 'regional') {
      if (args.region !== undefined && decoded(request.headers['mcp-param-region']) !== args.region) return fail(-32020, 'Header mismatch: Mcp-Param-Region');
      if (args.nested?.count !== undefined && request.headers['mcp-param-count'] !== String(args.nested.count)) return fail(-32020, 'Header mismatch: Mcp-Param-Count');
      return done({ content: [{ type: 'text', text: `region ${args.region ?? 'none'}, raw header ${request.headers['mcp-param-region'] ?? 'none'}` }] });
    }
    if (name === 'needs input') return json(response, 200, { jsonrpc: '2.0', id: body.id, result: { resultType: 'input_required', inputRequests: [{ method: 'sampling/createMessage', params: { messages: [] } }] } });
    if (name === 'huge') return done({ content: [{ type: 'text', text: 'x'.repeat(9 * 1024 * 1024) }] });
    if (name === 'stream') {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': keep-alive\r\n\r\n');
      response.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 1 } })}\n\n`);
      // A request of the server's own on the stream: the current protocol forbids it, and Quo must not answer it.
      response.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'sampling/createMessage', params: { messages: [] } })}\n\n`);
      response.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resultType: 'complete', content: [{ type: 'text', text: 'streamed' }] } })}\n\n`);
      return void response.end();
    }
    return fail(-32602, 'Unknown tool');
  });
  return { url: `${origin}/mcp`, origin, seen };
}

/** A tool server on the earlier protocol: `initialize`, a session id, and requests of its own on its streams. */
async function legacyServer() {
  const seen = [];
  const state = { sessions: new Set(), next: 1, expire: false };
  const { origin } = await listen(({ request, response, body }) => {
    seen.push({ method: request.method, headers: request.headers, body });
    if (request.method === 'DELETE') return void (state.sessions.delete(request.headers['mcp-session-id']), response.writeHead(200).end());
    if (request.method !== 'POST') return void response.writeHead(405).end();
    if (body?.method === 'initialize') {
      const session = `session-${state.next++}`;
      state.sessions.add(session);
      return json(response, 200, { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'legacy', version: '1' } } }, { 'mcp-session-id': session });
    }
    const session = request.headers['mcp-session-id'];
    // A request without a session (the current protocol's way) gets an answer that is not one of that protocol's own.
    if (!session) return void response.writeHead(400, { 'content-type': 'text/plain' }).end('Bad Request: Server not initialized');
    if (state.expire || !state.sessions.has(session)) {
      state.expire = false;
      state.sessions.delete(session);
      return void response.writeHead(404).end();
    }
    if (body?.method === 'notifications/initialized') return void response.writeHead(202).end();
    if (body?.method === undefined) return void response.writeHead(202).end(); // Quo's answer to a request of ours
    if (body.method === 'tools/list') return json(response, 200, { jsonrpc: '2.0', id: body.id, result: { tools: TOOLS.slice(0, 1) } });
    if (body.method === 'tools/call') {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      // Asks Quo for the model and for its folders, and pings it, before answering.
      for (const [id, method] of [[900, 'sampling/createMessage'], [901, 'roots/list'], [902, 'ping']]) response.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id, method })}\n\n`);
      setTimeout(() => response.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `You said: ${body.params.arguments.text}` }] } })}\n\n`), 150);
      return;
    }
    return json(response, 200, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } });
  });
  return { url: `${origin}/mcp`, origin, seen, state };
}

module.exports = { listen, json, closeAll, modernServer, legacyServer, TOOLS };
