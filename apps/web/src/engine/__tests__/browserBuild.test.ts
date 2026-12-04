import { afterEach, describe, expect, it, vi } from 'vitest';

/** What the browser build offers and runs where wllama's main build can't: no model it can't load, no engine from a CDN. */

vi.mock('../../native', () => ({ hasNativeEngine: () => false }));

async function browserCatalog(bigFiles: boolean) {
  vi.resetModules();
  vi.doMock('../wasm', () => ({ loadsBigFiles: () => bigFiles, usesCompatBuild: () => false, hasJspi: () => bigFiles, hasRelaxedSimd: () => true }));
  return import('../../catalog');
}

afterEach(() => vi.doUnmock('../wasm'));

describe('the browser catalog', () => {
  it('offers Gemma 4 E2B and Phi-4 Mini, files over 2 GiB, where the build reads files in pieces', async () => {
    const { LOCAL_MODELS } = await browserCatalog(true);
    expect(LOCAL_MODELS.map(m => m.id)).toEqual(['qwen35-0.8b', 'qwen35-2b', 'llama32-3b', 'gemma4-e2b', 'smollm3-3b', 'ministral-3b', 'phi4-mini']);
    const gemma = LOCAL_MODELS.find(m => m.id === 'gemma4-e2b')!;
    expect(gemma.files[0].sizeBytes).toBeGreaterThan(2 ** 31);
    expect(gemma.native).toBeUndefined();
    expect(gemma.supportsThinking).toBe(true);
  });

  it('leaves them out where the whole file must fit in memory (Firefox’s main build without JSPI)', async () => {
    const { LOCAL_MODELS } = await browserCatalog(false);
    expect(LOCAL_MODELS.map(m => m.id)).toEqual(['qwen35-0.8b', 'qwen35-2b', 'llama32-3b', 'smollm3-3b', 'ministral-3b']);
    for (const m of LOCAL_MODELS) for (const f of m.files) expect(f.sizeBytes, m.id).toBeLessThan(2 ** 31);
  });
});

describe('the compatibility build', () => {
  it('is the app’s own copy, never wllama’s default from jsDelivr', async () => {
    const { WLLAMA_COMPAT } = await import('../compat');
    expect(WLLAMA_COMPAT.wasm).not.toMatch(/^https?:/);
    expect(WLLAMA_COMPAT.wasm).toMatch(/wllama-compat/);
    // wllama 4 keeps the worker inside the wasm file: nothing else is given, so nothing else can come from its CDN.
    expect(Object.keys(WLLAMA_COMPAT)).toEqual(['wasm']);
  });

  it('is always set by the engine before a model loads, so wllama never falls back to its CDN', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../localEngine.ts', import.meta.url), 'utf8');
    const created = source.indexOf('new Wllama(');
    expect(source.indexOf('wllama.setCompat(await compatBuild())', created)).toBeGreaterThan(created);
    expect(source.indexOf('wllama.setCompat(await compatBuild())', created)).toBeLessThan(source.indexOf('wllama.loadModel(', created));
  });
});

describe('which build runs', () => {
  it('follows wllama 4’s rule: the compatibility build without JSPI or relaxed SIMD, but Firefox only without relaxed SIMD', async () => {
    const { usesCompatBuild, loadsBigFiles } = await vi.importActual<typeof import('../wasm')>('../wasm');
    const at = (firefox: boolean, jspi: boolean, relaxedSimd: boolean) => [usesCompatBuild({ firefox, jspi, relaxedSimd }), loadsBigFiles({ firefox, jspi, relaxedSimd })];
    expect(at(false, true, true), 'Chrome').toEqual([false, true]);
    expect(at(false, false, true), 'Safari').toEqual([true, true]);
    expect(at(false, true, false), 'an older Chrome').toEqual([true, true]);
    expect(at(true, false, true), 'Firefox without JSPI').toEqual([false, false]);
    expect(at(true, true, true), 'Firefox with JSPI').toEqual([false, true]);
    expect(at(true, false, false), 'an older Firefox').toEqual([true, true]);
  });

  it('detects relaxed SIMD without throwing', async () => {
    const { hasRelaxedSimd } = await vi.importActual<typeof import('../wasm')>('../wasm');
    expect(typeof hasRelaxedSimd()).toBe('boolean');
  });
});
