import { beforeEach, describe, expect, it } from 'vitest';
import { installLocalStorage } from '../../providers/__tests__/helpers';
import { saveThinking, savedThinking } from '../thinking';

installLocalStorage();

const claude = (thinking?: string[], id = 'opus') => ({ kind: 'own', model: { id, ...(thinking ? { thinking } : {}) }, provider: { id: 'claude-agent' } }) as never;
const cloud = (id: string) => ({ kind: 'cloud', model: { id, supportsThinking: true, thinking: { mandatory: false, efforts: ['low', 'medium', 'high'], off: 'effort', defaultOn: true, default: 'medium' } } }) as never;

describe('the Thinking choice kept for each model', () => {
  beforeEach(() => localStorage.clear());

  it('starts a model where it was left, after a restart or a switch, and keeps each model’s own', () => {
    saveThinking(claude(['low', 'medium', 'high', 'xhigh', 'max']), 'xhigh');
    saveThinking(cloud('openai/gpt'), 'deep');
    expect(savedThinking(claude(['low', 'medium', 'high', 'xhigh', 'max']))).toBe('xhigh');
    expect(savedThinking(cloud('openai/gpt'))).toBe('deep');
    expect(savedThinking(cloud('google/gemini'))).toBeNull(); // another model: its own default
    expect(savedThinking(claude(['low', 'high'], 'sonnet'))).toBeNull();
  });

  it('keeps a choice while a model’s levels are still unknown, and drops one it no longer has', () => {
    saveThinking(claude(['low', 'high', 'xhigh']), 'xhigh');
    expect(savedThinking(claude())).toBe('xhigh'); // Claude Agent before Claude Code has said its levels
    expect(savedThinking(claude(['low', 'high']))).toBeNull();
  });

  it('ignores a damaged or tampered store', () => {
    localStorage.setItem('quo.thinking', '{not json');
    expect(savedThinking(cloud('openai/gpt'))).toBeNull();
    localStorage.setItem('quo.thinking', JSON.stringify({ 'cloud:openai/gpt': 'ultra', 'cloud:x': 7 }));
    expect(savedThinking(cloud('openai/gpt'))).toBeNull();
    expect(savedThinking(null)).toBeNull();
  });
});
