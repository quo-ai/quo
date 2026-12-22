import { afterEach, describe, expect, it, vi } from 'vitest';
import { installLocalStorage } from '../../providers/__tests__/helpers';
import { askAgentModel } from '../stream';

installLocalStorage();
afterEach(() => vi.unstubAllGlobals());

const event = (name: string, data: unknown) => new TextEncoder().encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
/** One request to Quo's server that answers with these pieces, then ends, or breaks with an error. */
function ask(pieces: Uint8Array[], broken?: Error, options: Record<string, unknown> = {}) {
  const sent: { agent: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    let at = 0;
    return new Response(new ReadableStream({ pull: controller => (at < pieces.length ? controller.enqueue(pieces[at++]) : broken ? controller.error(broken) : controller.close()) }), { status: 200 });
  });
  const reply = askAgentModel('m', [{ role: 'user', content: 'hi' }], { tools: ['read_file', 'task'], project: 'p', platform: 'linux', signal: new AbortController().signal, onText: () => {}, ...options });
  return { reply, sent };
}
const words = event('delta', { c: 'Half of the ans' });

describe('a Code mode request to Quo’s server', () => {
  it('gives the whole reply once the server says it is done', async () => {
    const { reply } = ask([words, event('tool_calls', { calls: [{ id: 'a', name: 'read_file', arguments: '{}' }], finish: 'tool_calls' }), event('done', { charged: 0.2, balance: 5, finish: 'tool_calls', tokens: { input: 90, output: 10 } })]);
    expect(await reply).toMatchObject({ content: 'Half of the ans', toolCalls: [{ id: 'a' }], charged: 0.2, balance: 5, usage: { input: 90, output: 10 } });
  });

  it('never passes off a reply that was cut short as a whole one', async () => {
    await expect(ask([words]).reply).rejects.toMatchObject({ status: 0, code: 'connection_cut' });
    await expect(ask([words], new TypeError('network error')).reply).rejects.toMatchObject({ status: 0, code: 'connection_cut' });
    await expect(ask([words], new DOMException('Aborted', 'AbortError')).reply).rejects.toMatchObject({ name: 'AbortError' });
    await expect(ask([words, event('error', { error: 'upstream_error', message: 'The model didn’t respond.' })]).reply).rejects.toMatchObject({ status: 502, code: 'upstream_error' });
  });

  it('says what this app’s helpers can do for the agent’s own requests, and nothing of it for a helper’s', async () => {
    const done = [event('done', {})];
    const main = ask(done, undefined, { helpers: { web: true } });
    await main.reply;
    expect(main.sent[0].agent).toMatchObject({ helpers: { web: true } });
    const helper = ask(done, undefined, { helpers: { web: true }, role: 'explore' });
    await helper.reply;
    expect(helper.sent[0].agent.role).toBe('explore');
    expect('helpers' in helper.sent[0].agent).toBe(false);
  });
});
