/**
 * A system notification when a reply is ready, couldn't be finished, or the model has a question, in the desktop app
 * (apps/desktop/src/notify.js), which shows it only while Quo isn't the window in front. The page says which of the
 * three and the chat's name; the words are the desktop app's own. On by default, turned off in Settings → Chat, and
 * kept on this device.
 */

const KEY = 'quo.notify';

export type Notice = 'done' | 'failed' | 'question';

/** Whether this app can notify at all (the desktop app, from 1.9.0). */
export const canNotify = (): boolean => typeof window !== 'undefined' && typeof window.quoDesktop?.notify === 'function';

export function notifyOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export function setNotify(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // Not kept: it holds until Quo closes only if storage works, so nothing more to do.
  }
}

/** Tells the desktop app what happened in a chat. It decides whether anything is shown. */
export function announce(kind: Notice, chat: string): void {
  if (!canNotify() || !notifyOn()) return;
  void window.quoDesktop?.notify?.(kind, chat)?.catch(() => {});
}
