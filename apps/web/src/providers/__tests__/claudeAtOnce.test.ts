import { beforeEach, describe, expect, it } from 'vitest';
import { installLocalStorage } from './helpers';
import { applyClaudeAtOnce, claudeAtOnce, setClaudeAtOnce } from '../claudeAtOnce';

installLocalStorage();

describe('how many replies Claude Agent writes at once', () => {
  beforeEach(() => localStorage.clear());

  it('is six until the person picks another of the offered numbers, and a damaged value means six', () => {
    expect(claudeAtOnce()).toBe(6);
    setClaudeAtOnce(10);
    expect(claudeAtOnce()).toBe(10);
    setClaudeAtOnce(7);
    expect(claudeAtOnce()).toBe(10);
    localStorage.setItem('quo.claudeAtOnce', 'many');
    expect(claudeAtOnce()).toBe(6);
  });

  it('goes to the desktop app, which checks it', async () => {
    const sent: unknown[] = [];
    setClaudeAtOnce(4);
    applyClaudeAtOnce({ setLimits: async (limits: unknown) => (sent.push(limits), { ok: { maxLive: 4 } }) } as never);
    expect(sent).toEqual([{ maxLive: 4 }]);
    expect(() => applyClaudeAtOnce({} as never)).not.toThrow(); // an older desktop app without the setting
  });
});
