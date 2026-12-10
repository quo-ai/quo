import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce, canNotify, notifyOn, setNotify } from '../notify';

// The page's side of "a reply is ready" (notify.ts): it only tells the desktop app, and only while the setting is on.
describe('telling the person a reply is ready', () => {
  const data = new Map<string, string>();
  const notify = vi.fn(async () => ({ shown: true }));
  beforeEach(() => {
    data.clear();
    notify.mockClear();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) });
    vi.stubGlobal('window', { quoDesktop: { notify } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is on until turned off, and says only what happened and the chat’s name', () => {
    expect(notifyOn()).toBe(true);
    announce('done', 'Fix the login tests');
    expect(notify).toHaveBeenCalledWith('done', 'Fix the login tests');
  });

  it('says nothing once turned off, and again once turned back on', () => {
    setNotify(false);
    expect(notifyOn()).toBe(false);
    announce('failed', 'A chat');
    expect(notify).not.toHaveBeenCalled();
    setNotify(true);
    announce('question', 'A chat');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('does nothing in a browser or an older desktop app, and never breaks a reply when the app refuses', async () => {
    vi.stubGlobal('window', {});
    expect(canNotify()).toBe(false);
    expect(() => announce('done', 'x')).not.toThrow();
    vi.stubGlobal('window', { quoDesktop: { notify: vi.fn(async () => Promise.reject(new Error('gone'))) } });
    expect(() => announce('done', 'x')).not.toThrow();
    await Promise.resolve();
  });
});
