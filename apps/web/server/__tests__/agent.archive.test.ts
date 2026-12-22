// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ALL_TOOLS, READ_TOOLS, ctx, loadServer, signIn, step, stubUpstream } from './agentHelpers.js';

vi.stubEnv('OPENROUTER_API_KEY', '');
vi.stubEnv('STRIPE_SECRET_KEY', '');
vi.stubEnv('RESEND_API_KEY', '');

beforeAll(loadServer);
afterEach(() => {
  ctx.config.openRouterKey = null;
  vi.unstubAllGlobals();
});

const ARCHIVE = ['search_chats', 'read_chat'];
const reply = { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] };
const toolNames = (request: { body: Record<string, unknown> }) => ((request.body.tools ?? []) as { function: { name: string } }[]).map(tool => tool.function.name);

describe('the person’s saved chats (search_chats, read_chat)', () => {
  it('go to the agent with a folder, and to a chat with no folder yet beside open_project', async () => {
    const token = await signIn('archive-main@example.com');
    const requests = stubUpstream([reply, reply]);
    await (await step(token, { agent: { tools: [...ALL_TOOLS, ...ARCHIVE], project: 'demo' } })).text();
    await (await step(token, { agent: { tools: ['open_project', ...ARCHIVE], project: 'demo' } })).text();
    expect(toolNames(requests[0])).toEqual(expect.arrayContaining(ARCHIVE));
    expect(toolNames(requests[1]).sort()).toEqual(['open_project', ...ARCHIVE].sort());
  });

  it('never reach a helper or the summariser, whatever the app asks for', async () => {
    const token = await signIn('archive-helpers@example.com');
    const requests = stubUpstream([reply, reply, reply]);
    await (await step(token, { agent: { tools: [...ALL_TOOLS, ...ARCHIVE], project: 'demo', role: 'explore' } })).text();
    await (await step(token, { agent: { tools: [...ALL_TOOLS, ...ARCHIVE], project: 'demo', role: 'worker' } })).text();
    await (await step(token, { agent: { tools: ARCHIVE, project: 'demo', role: 'summarize' } })).text();
    expect(toolNames(requests[0])).toEqual([...READ_TOOLS, 'run_command']);
    for (const request of requests) for (const name of ARCHIVE) expect(toolNames(request)).not.toContain(name);
  });
});
