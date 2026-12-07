'use strict';

const { WebError } = require('./errors');
const { entities, plain } = require('./extract');

/**
 * Search services behind one function. Each takes a query and returns [{ title, url, snippet }]. Four need an address
 * or key from the user (Brave, Tavily, Exa, SearXNG). Three need nothing: DuckDuckGo first (it keeps no record of the
 * person), which reads its results page and so can stop working or ask for a CAPTCHA; then, only when it fails, Exa's
 * and Parallel's own search services for tools, which take a few searches without a key (as OpenCode uses them).
 */

const BACKENDS = {
  brave: { name: 'Brave Search', needsKey: true, keyUrl: 'https://api.search.brave.com/app/keys' },
  tavily: { name: 'Tavily', needsKey: true, keyUrl: 'https://app.tavily.com/home' },
  exa: { name: 'Exa', needsKey: true, keyUrl: 'https://dashboard.exa.ai/api-keys' },
  searxng: { name: 'SearXNG', needsUrl: true },
  duckduckgo: { name: 'DuckDuckGo' },
  exa_free: { name: 'Exa without a key' },
  parallel: { name: 'Parallel' },
};
/** What "automatic" tries, in order: a service with a key, the user's own SearXNG, DuckDuckGo, then the keyless services. */
const AUTO_ORDER = ['brave', 'tavily', 'exa', 'searxng', 'duckduckgo', 'exa_free', 'parallel'];
const UA = 'Mozilla/5.0 (compatible; Quo/1.3; +https://quo.computer)';

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const web = url => /^https?:\/\//i.test(url);

async function ask(fetchFn, name, url, init = {}) {
  let response;
  try {
    response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(15_000), redirect: 'error' });
  } catch {
    throw new WebError('unreachable', `Couldn’t reach ${name}. Check the connection.`);
  }
  if (response.status === 401 || response.status === 403) throw new WebError('auth', `${name} didn’t accept the key or the request.`);
  if (response.status === 402 || response.status === 429) throw new WebError('limit', `${name} says the searches are used up, or Quo is searching too fast.`);
  if (!response.ok) throw new WebError('failed', `${name} answered ${response.status}.`);
  return (await response.text()).slice(0, 1_500_000);
}

const json = (text, name) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new WebError('failed', `${name} gave an answer Quo couldn’t read.`);
  }
};
const shape = list => list.filter(item => item.title && web(item.url)).map(item => ({ title: clip(plain(item.title), 140), url: item.url, snippet: clip(plain(item.snippet ?? ''), 300) }));
const post = (key, header, body) => ({ method: 'POST', headers: { 'content-type': 'application/json', [header]: key }, body: JSON.stringify(body) });

/**
 * One call to a search tool on a service's own MCP address: a single JSON-RPC request, answered as JSON or as an event
 * stream (anything else on the stream before the answer is skipped). A service out of free searches says so in the result.
 */
async function mcpTool(fetchFn, name, endpoint, tool, args) {
  const body = await ask(fetchFn, name, endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': UA }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) });
  const message = mcpAnswer(body);
  if (!message) throw new WebError('failed', `${name} gave an answer Quo couldn’t read.`);
  if (message.error) throw new WebError('failed', `${name} couldn’t search: ${String(message.error.message ?? 'no reason given').slice(0, 200)}`);
  const result = message.result ?? {};
  if (result.isError) throw new WebError('limit', `${name} has no free searches left for now. Add a search key in Models & storage → Web.`);
  return result;
}

/** The answer to request 1 in an MCP reply: plain JSON, or the matching `data:` line of an event stream. */
function mcpAnswer(body) {
  const parse = text => {
    try {
      const message = JSON.parse(text.trim());
      return message && typeof message === 'object' && 'id' in message && !('method' in message) ? message : null;
    } catch {
      return null;
    }
  };
  const direct = body.trim().startsWith('{') ? parse(body) : null;
  if (direct) return direct;
  for (const line of body.split('\n')) {
    const message = line.startsWith('data: ') ? parse(line.slice(6)) : null;
    if (message) return message;
  }
  return null;
}

/** Exa's results as text blocks: "Title: …", "URL: …", then the page's highlights or text. */
function parseExaBlocks(text) {
  return String(text ?? '').split(/\n\n---\n\n/).map(block => ({
    title: block.match(/^Title:\s*(.+)$/m)?.[1]?.trim() ?? '',
    url: block.match(/^URL:\s*(.+)$/m)?.[1]?.trim() ?? '',
    snippet: block.match(/^(?:Highlights|Text):\s*\n?([\s\S]*)$/m)?.[1]?.trim() ?? '',
  })).filter(item => item.url && item.title && item.title !== 'N/A');
}

const run = {
  async brave({ query, count, key, fetchFn }) {
    const data = json(await ask(fetchFn, 'Brave Search', `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`, { headers: { accept: 'application/json', 'x-subscription-token': key } }), 'Brave Search');
    return shape((data.web?.results ?? []).map(r => ({ title: r.title, url: r.url, snippet: r.description })));
  },
  async tavily({ query, count, key, fetchFn }) {
    const data = json(await ask(fetchFn, 'Tavily', 'https://api.tavily.com/search', post(`Bearer ${key}`, 'authorization', { query, max_results: count, search_depth: 'basic' })), 'Tavily');
    return shape((data.results ?? []).map(r => ({ title: r.title, url: r.url, snippet: r.content })));
  },
  async exa({ query, count, key, fetchFn }) {
    const data = json(await ask(fetchFn, 'Exa', 'https://api.exa.ai/search', post(key, 'x-api-key', { query, numResults: count, contents: { text: { maxCharacters: 400 } } })), 'Exa');
    return shape((data.results ?? []).map(r => ({ title: r.title, url: r.url, snippet: r.text })));
  },
  async searxng({ query, count, url, fetchFn }) {
    let text;
    try {
      text = await ask(fetchFn, 'SearXNG', `${url}/search?q=${encodeURIComponent(query)}&format=json`, { headers: { accept: 'application/json' } });
    } catch (error) {
      if (error.code === 'auth') throw new WebError('auth', 'That SearXNG doesn’t allow JSON results. Turn on the json format in its settings (search → formats).');
      throw error;
    }
    return shape((json(text, 'SearXNG').results ?? []).slice(0, count).map(r => ({ title: r.title, url: r.url, snippet: r.content })));
  },
  async exa_free({ query, count, fetchFn }) {
    const result = await mcpTool(fetchFn, 'Exa', 'https://mcp.exa.ai/mcp', 'web_search_exa', { query, numResults: count });
    return shape(parseExaBlocks((result.content ?? []).find(item => typeof item?.text === 'string')?.text).slice(0, count));
  },
  async parallel({ query, count, fetchFn }) {
    const result = await mcpTool(fetchFn, 'Parallel', 'https://search.parallel.ai/mcp', 'web_search', { objective: query, search_queries: [query] });
    const found = Array.isArray(result.structuredContent?.results) ? result.structuredContent.results : [];
    return shape(found.slice(0, count).map(r => ({ title: r?.title ?? '', url: r?.url ?? '', snippet: Array.isArray(r?.excerpts) ? r.excerpts.join(' ') : '' })));
  },
  async duckduckgo({ query, count, fetchFn }) {
    const html = await ask(fetchFn, 'DuckDuckGo', `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Quo/1.3; +https://quo.computer)', accept: 'text/html' } });
    return parseDuckDuckGo(html, count);
  },
};

/** The results on DuckDuckGo's plain page. Their links are sometimes wrapped in a redirect, which is undone here. */
function parseDuckDuckGo(html, count) {
  const found = [];
  const starts = [...html.matchAll(/<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>/g)];
  starts.forEach((start, index) => {
    const end = starts[index + 1]?.index ?? html.length;
    const block = html.slice(start.index, end);
    let url = entities(/href="([^"]*)"/.exec(start[0])?.[1] ?? '');
    const wrapped = /[?&]uddg=([^&]+)/.exec(url);
    if (wrapped) url = decodeURIComponent(wrapped[1]);
    if (url.startsWith('//')) url = `https:${url}`;
    if (/^https?:\/\/duckduckgo\.com\/y\.js/.test(url)) return; // an advert
    const title = /<a\b[^>]*result__a[^>]*>([\s\S]*?)<\/a>/.exec(block)?.[1] ?? '';
    const snippet = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(block)?.[1] ?? '';
    found.push({ title, url, snippet });
  });
  if (!found.length && /anomaly|captcha|unusual traffic/i.test(html)) {
    throw new WebError('blocked', 'DuckDuckGo wants a CAPTCHA right now. Try again later, or add a search key (Brave, Tavily or Exa) in Models & storage → Web.');
  }
  return shape(found.slice(0, count));
}

module.exports = { BACKENDS, AUTO_ORDER, search: (backend, options) => run[backend](options), parseDuckDuckGo, parseExaBlocks, mcpAnswer };
