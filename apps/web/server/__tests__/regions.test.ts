// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { countryOf, freeModelId, servedIn } from '../regions.js';
import { config } from '../env.js';

const from = (headers: Record<string, string>) => countryOf(new Request('http://localhost/api/models', { headers }));

describe('where a cloud request comes from', () => {
  it('reads the country Cloudflare or Vercel reports, and nothing else', () => {
    expect(from({ 'cf-ipcountry': 'ru' })).toBe('RU');
    expect(from({ 'x-vercel-ip-country': 'CN' })).toBe('CN');
    expect(from({})).toBeNull();
    // Unknown (XX), Tor (T1) and anything that isn't two letters count as not known.
    for (const value of ['XX', 'T1', 'RUS', '', '1', 'R U']) expect(from({ 'cf-ipcountry': value }), value).toBeNull();
  });
});

describe('which models are offered there', () => {
  it('leaves out a maker’s models where it doesn’t serve, and refuses nobody whose country isn’t known', () => {
    for (const id of ['openai/gpt-6-luna', 'anthropic/claude-opus-5.5', 'google/gemini-4-carbon']) {
      expect(servedIn(id, 'RU'), id).toBe(false);
      expect(servedIn(id, 'CN'), id).toBe(false);
      expect(servedIn(id, 'GB'), id).toBe(true);
      expect(servedIn(id, null), id).toBe(true);
    }
    expect(servedIn('qwen/qwen4-35b-a3b', 'RU')).toBe(true);
  });

  it('makes an open model the free one where the usual free model’s maker doesn’t serve', () => {
    expect(freeModelId('GB')).toBe(config.defaultCloudModel);
    expect(freeModelId(null)).toBe(config.defaultCloudModel);
    expect(freeModelId('RU')).toBe(config.openFreeModel);
    expect(servedIn(config.openFreeModel, 'RU')).toBe(true);
  });
});
