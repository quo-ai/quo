import { beforeEach, describe, expect, it, vi } from 'vitest';
import { levelsFor, reasoningParam, specFromOpenRouter } from '../../../shared/thinking';
import { anthropic } from '../anthropic';
import { openai } from '../openai';
import { detailsOf, resetDetails, withDetails } from '../details';
import { listProviderModels } from '../listing';
import { addOwnModel, getOwnModel, outputLimit, OUTPUT_CAP, removeProviderModels } from '../ownModels';
import type { ProviderInfo } from '../registry';
import type { ChatReply } from '../wire';
import { ANTHROPIC, OPENAI, chopped, installLocalStorage, sse, streamOf } from './helpers';

// What a provider's model list says about a model (window, output limit, thinking), and what Quo does with it.
installLocalStorage();
const OPENROUTER: ProviderInfo = { id: 'openrouter', name: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', usage: true };
const list = (body: unknown) => ({ send: vi.fn(async () => ({ status: 200, ok: true, body: streamOf(JSON.stringify(body)) })) });
const yes = { supported: true };
const no = { supported: false };

const OPUS = {
  id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', lifecycle: 'active', max_input_tokens: 1_000_000, max_tokens: 128_000,
  capabilities: { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: yes, max: yes }, thinking: { supported: true, types: { adaptive: yes, disabled: no, enabled: no } } },
};
const OLD_HAIKU = { id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', lifecycle: 'active', max_input_tokens: 200_000, max_tokens: 64_000, capabilities: { effort: { supported: false, low: no, medium: no, high: no, max: no, xhigh: null }, thinking: { supported: true, types: { adaptive: no, disabled: yes, enabled: yes } } } };

describe('what Anthropic’s model list says', () => {
  it('gives the window, the output limit, the efforts the model takes, and whether it thinks adaptively', async () => {
    const models = await listProviderModels(ANTHROPIC, list({ data: [OPUS, OLD_HAIKU] }));
    expect(models.find(m => m.id === 'claude-opus-5-5')).toEqual({ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextTokens: 1_000_000, maxOutput: 128_000, thinking: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'], thinkingHints: expect.objectContaining({ auto: 'The model’s own default', low: expect.stringMatching(/least thinking/) }), thinkingDefault: 'auto', adaptive: true });
    // A model with no efforts gets no Thinking choice, and no adaptive thinking is asked of it.
    expect(models.find(m => m.id === 'claude-haiku-4-5')).toEqual({ id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', contextTokens: 200_000, maxOutput: 64_000 });
  });

  it('offers only the efforts a model lists, and leaves out a retired model', async () => {
    const some = { ...OPUS, id: 'claude-x', display_name: 'X', capabilities: { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: null, max: no }, thinking: null } };
    const models = await listProviderModels(ANTHROPIC, list({ data: [some, { ...OPUS, id: 'claude-gone', lifecycle: 'retired' }] }));
    expect(models).toEqual([{ id: 'claude-x', name: 'X', contextTokens: 1_000_000, maxOutput: 128_000, thinking: ['auto', 'low', 'medium', 'high'], thinkingHints: expect.any(Object), thinkingDefault: 'auto' }]);
    expect(Object.keys(models[0].thinkingHints!)).toEqual(['auto', 'low', 'medium', 'high']);
  });

  it('is not read into another provider’s models, whatever their list holds', async () => {
    expect(await listProviderModels(OPENAI, list({ data: [OPUS] }))).toEqual([{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }]);
  });
});

describe('what OpenRouter’s model list says', () => {
  const SONNET = { mandatory: true, supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low'], default_effort: 'high' };
  const FLASH = { mandatory: false, default_enabled: true, supported_efforts: ['max', 'high', 'low', 'none'], default_effort: 'high' };
  const GEMMA = { mandatory: false, default_enabled: false };

  it('reads thinking as the cloud catalog describes the same models', () => {
    expect(specFromOpenRouter(SONNET)).toEqual({ mandatory: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], off: false, defaultOn: true, default: 'high' });
    expect(specFromOpenRouter(FLASH)).toEqual({ mandatory: false, efforts: ['low', 'high', 'max'], off: 'effort', defaultOn: true, default: 'high' });
    expect(specFromOpenRouter(GEMMA)).toEqual({ mandatory: false, efforts: [], off: 'enabled', defaultOn: false });
    for (const junk of [null, undefined, 'high', [], 7]) expect(specFromOpenRouter(junk)).toBeNull();
    // Efforts it doesn't know, and a default the model doesn't list, are left out: never sent.
    expect(specFromOpenRouter({ mandatory: false, supported_efforts: ['ultra', 'high'], default_effort: 'ultra' })).toEqual({ mandatory: false, efforts: ['high'], off: false, defaultOn: false });
  });

  it('gives each model its levels and output limit, and nothing for a model with no choice', async () => {
    const models = await listProviderModels(OPENROUTER, list({ data: [
      { id: 'deepseek/flash', name: 'Flash', context_length: 1_048_576, reasoning: FLASH, top_provider: { max_completion_tokens: 393_216 } },
      { id: 'x/plain', name: 'Plain', reasoning: null, top_provider: null },
      { id: 'x/always', name: 'Always', reasoning: { mandatory: true } },
    ] }));
    const flash = models.find(m => m.id === 'deepseek/flash')!;
    expect(flash).toMatchObject({ contextTokens: 1_048_576, maxOutput: 393_216, thinking: ['off', 'quick', 'auto'], thinkingDefault: 'auto' }); // its default effort is already "high": no Deep above it
    expect(reasoningParam(flash.reasoning, 'off')).toEqual({ effort: 'none' });
    expect(reasoningParam(flash.reasoning, 'quick')).toEqual({ effort: 'low' });
    expect(reasoningParam(flash.reasoning, 'auto')).toBeUndefined();
    expect(models.find(m => m.id === 'x/plain')).toEqual({ id: 'x/plain', name: 'Plain' });
    expect(models.find(m => m.id === 'x/always')).toEqual({ id: 'x/always', name: 'Always' });
    expect(levelsFor(specFromOpenRouter({ mandatory: true }))).toEqual([]);
  });
});

describe('a saved model’s details', () => {
  beforeEach(() => {
    localStorage.clear();
    removeProviderModels('anthropic');
    removeProviderModels('openrouter');
    removeProviderModels('openai');
    resetDetails();
  });

  it('are kept with it, and a figure that isn’t one is dropped when it is read back', () => {
    const [listed] = [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextTokens: 1_000_000, maxOutput: 128_000, thinking: ['auto', 'high'] as never, adaptive: true }];
    addOwnModel(ANTHROPIC, listed.id, { ...detailsOf(listed), name: listed.name });
    expect(getOwnModel('anthropic:claude-opus-5-5')).toMatchObject({ contextTokens: 1_000_000, maxOutput: 128_000, thinking: ['auto', 'high'], adaptive: true });
    expect(outputLimit(getOwnModel('anthropic:claude-opus-5-5')!, 4096)).toBe(OUTPUT_CAP);
    expect(outputLimit({ maxOutput: 8192 }, 4096)).toBe(8192);
    expect(outputLimit({}, 4096)).toBe(4096);
  });

  it('are learned once from the provider’s list for models saved before Quo read them', async () => {
    addOwnModel(ANTHROPIC, 'claude-opus-5-5', { name: 'Opus' });
    addOwnModel(ANTHROPIC, 'claude-typed-by-hand', { name: 'Mine' });
    const asked = vi.fn(async () => [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextTokens: 1_000_000, maxOutput: 128_000, adaptive: true }]);
    const model = await withDetails(ANTHROPIC, getOwnModel('anthropic:claude-opus-5-5')!, asked);
    expect(model).toMatchObject({ name: 'Opus', contextTokens: 1_000_000, maxOutput: 128_000, adaptive: true });
    // The name the person sees and a model the list doesn't have stay as they were.
    expect(getOwnModel('anthropic:claude-typed-by-hand')).toEqual({ id: 'anthropic:claude-typed-by-hand', provider: 'anthropic', apiModel: 'claude-typed-by-hand', name: 'Mine', agent: true });
    await withDetails(ANTHROPIC, model, asked);
    resetDetailsInMemoryOnly();
    await withDetails(ANTHROPIC, model, asked);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('never hold up or break a reply: a list that fails leaves the model as it was, and is asked for again another time', async () => {
    addOwnModel(ANTHROPIC, 'claude-opus-5-5', { name: 'Opus' });
    const before = getOwnModel('anthropic:claude-opus-5-5')!;
    const failing = vi.fn(async () => Promise.reject(new Error('offline')));
    expect(await withDetails(ANTHROPIC, before, failing)).toEqual(before);
    resetDetailsInMemoryOnly();
    const working = vi.fn(async () => [{ id: 'claude-opus-5-5', name: 'x', maxOutput: 64_000 }]);
    expect(await withDetails(ANTHROPIC, before, working)).toMatchObject({ maxOutput: 64_000 });
  });

  it('are not asked of a provider whose list says nothing more', async () => {
    addOwnModel(OPENAI, 'gpt-x', { name: 'GPT' });
    const asked = vi.fn(async () => []);
    await withDetails(OPENAI, getOwnModel('openai:gpt-x')!, asked);
    expect(asked).not.toHaveBeenCalled();
  });
});

/** A new session on the same device: what was learned is remembered in storage, the requests in flight are not. */
function resetDetailsInMemoryOnly(): void {
  const kept = localStorage.getItem('quo.ownDetails');
  resetDetails();
  if (kept) localStorage.setItem('quo.ownDetails', kept);
}

describe('what is asked of the provider', () => {
  const noop = () => {};
  const read = (adapter: typeof anthropic, text: string): Promise<ChatReply> => adapter.read(streamOf(...chopped(text, 9)), noop);
  const messages = [{ role: 'user' as const, content: 'hi' }];
  const tool = { type: 'function' as const, function: { name: 'read_file', description: 'd', parameters: { type: 'object' } } };

  it('Anthropic: adaptive thinking with a summary in a chat, never with tools of ours, and an effort as it is named', () => {
    expect(anthropic.body({ model: 'm', maxTokens: 32_000, messages, adaptive: true, effort: 'high' }, true)).toMatchObject({ max_tokens: 32_000, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'high' } });
    const withTools = anthropic.body({ model: 'm', maxTokens: 8192, messages, adaptive: true, tools: [tool] }, true) as Record<string, unknown>;
    expect(withTools.thinking).toBeUndefined();
    // A level that isn't one of Anthropic's efforts (Auto, or Quo's own names) sends nothing.
    for (const effort of ['auto', 'deep', 'quick', 'off'] as const) expect((anthropic.body({ model: 'm', maxTokens: 10, messages, effort }, true) as Record<string, unknown>).output_config).toBeUndefined();
    expect((anthropic.body({ model: 'm', maxTokens: 10, messages }, true) as Record<string, unknown>).thinking).toBeUndefined();
  });

  it('a reply that stops at the output limit says so, also in the middle of a tool call', async () => {
    const cutText = await read(anthropic, sse(['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Half an ans' } }], ['message_delta', { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }]));
    expect(cutText).toMatchObject({ content: 'Half an ans', finish: 'length', cut: true });
    const cutCall = await read(anthropic, sse(
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'write_file' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a.ts","content":"half' } }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }],
    ));
    expect(cutCall).toMatchObject({ finish: 'tool_calls', cut: true });
    expect((await read(anthropic, sse(['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } }]))).cut).toBeUndefined();
    const openaiCut = await read(openai, sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'write_file', arguments: '{"path":"a' } }] } }] }, { choices: [{ delta: {}, finish_reason: 'length' }] }, '[DONE]'));
    expect(openaiCut).toMatchObject({ finish: 'tool_calls', cut: true });
    expect((await read(openai, sse({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]'))).cut).toBeUndefined();
  });
});
