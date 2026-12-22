import { describe, expect, it, vi } from 'vitest';
import { installLocalStorage } from '../providers/__tests__/helpers';

installLocalStorage();

async function fresh() {
  vi.resetModules();
  return import('../codeSettings');
}

describe('Code mode settings', () => {
  it('start the way Code mode always worked', async () => {
    localStorage.clear();
    const { codeSettings, DEFAULT_CODE_SETTINGS } = await fresh();
    expect(codeSettings()).toEqual(DEFAULT_CODE_SETTINGS);
    expect(DEFAULT_CODE_SETTINGS).toEqual({ autoReadOnly: true, autoStart: true, creditQuo: true, allowPush: true, useNotes: true, startInPlan: false, maxSteps: 40, helperModel: '' });
  });

  it('keep what is changed, across a reload, and tell listeners', async () => {
    localStorage.clear();
    const first = await fresh();
    first.setCodeSettings({ startInPlan: true, maxSteps: 10 });
    first.setCodeSettings({ autoReadOnly: false, helperModel: 'own:x' });
    expect(first.codeSettings()).toEqual({ autoReadOnly: false, autoStart: true, creditQuo: true, allowPush: true, useNotes: true, startInPlan: true, maxSteps: 10, helperModel: 'own:x' });
    const second = await fresh();
    expect(second.codeSettings()).toEqual({ autoReadOnly: false, autoStart: true, creditQuo: true, allowPush: true, useNotes: true, startInPlan: true, maxSteps: 10, helperModel: 'own:x' });
  });

  it('ignore anything in storage that isn’t a valid choice', async () => {
    localStorage.setItem('quo.codeSettings', JSON.stringify({ autoReadOnly: 'yes', autoStart: 'yes', creditQuo: 'no', allowPush: 'off', useNotes: 0, startInPlan: null, maxSteps: 7000, helperModel: 7 }));
    expect((await fresh()).codeSettings()).toEqual({ autoReadOnly: true, autoStart: true, creditQuo: true, allowPush: true, useNotes: true, startInPlan: false, maxSteps: 40, helperModel: '' });
    localStorage.setItem('quo.codeSettings', '{broken');
    expect((await fresh()).codeSettings().maxSteps).toBe(40);
  });

  it('keep "No limit" for the steps in a reply, and nothing else outside the choices', async () => {
    const { NO_STEP_LIMIT } = await fresh();
    localStorage.setItem('quo.codeSettings', JSON.stringify({ maxSteps: NO_STEP_LIMIT }));
    expect((await fresh()).codeSettings().maxSteps).toBe(0);
    for (const bad of [-1, 5, null, '0', 1e9]) {
      localStorage.setItem('quo.codeSettings', JSON.stringify({ maxSteps: bad }));
      expect((await fresh()).codeSettings().maxSteps, String(bad)).toBe(40);
    }
  });
});
