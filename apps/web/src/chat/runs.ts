import { useSyncExternalStore } from 'react';

/**
 * Replies in progress, one per chat, so several chats can be answering at once: a reply belongs to its conversation, not
 * to the chat on screen. Switching chats leaves it running; Stop stops the chat you're in. Each reply has its own
 * AbortController, which every route takes (cloud, own keys, Claude Agent, Code mode). The offline engine answers one chat
 * at a time (one model loaded, one slot), so `local` marks the reply that holds it.
 */

export type RunStatus = 'idle' | 'loading' | 'generating';

interface Run {
  status: RunStatus;
  controller: AbortController;
  local: boolean;
}

const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
let version = 0;
let reported = 0;
const changed = () => {
  version++;
  for (const listener of listeners) listener();
  // The desktop app is told how many replies are running, so restarting into an update waits for them (updater.js).
  if (runs.size !== reported && typeof window !== 'undefined') {
    reported = runs.size;
    void window.quoDesktop?.updates?.busy?.(reported)?.catch(() => {});
  }
};

/** Starts a chat's reply (or takes over the one it has): its controller is what Stop aborts. */
export function startRun(chatId: string, local: boolean): AbortController {
  const controller = new AbortController();
  runs.set(chatId, { status: 'generating', controller, local });
  changed();
  return controller;
}

/** loading → generating as the reply goes; idle ends it (only for the reply that started, not a newer one). */
export function setRunStatus(chatId: string, status: RunStatus, controller?: AbortController): void {
  const run = runs.get(chatId);
  if (!run || (controller && run.controller !== controller)) return;
  if (status === 'idle') runs.delete(chatId);
  else runs.set(chatId, { ...run, status });
  changed();
}

/** Stops a chat's reply. Returns whether it held the offline engine (which has its own stop). */
export function stopRun(chatId: string): boolean {
  const run = runs.get(chatId);
  run?.controller.abort();
  return Boolean(run?.local);
}

export const runStatus = (chatId: string | undefined): RunStatus => (chatId ? runs.get(chatId)?.status ?? 'idle' : 'idle');
export const isRunning = (chatId: string | undefined): boolean => runStatus(chatId) !== 'idle';

/** Another chat's reply is using the offline engine. */
export const offlineBusyElsewhere = (chatId: string | undefined): boolean => [...runs].some(([id, run]) => id !== chatId && run.local);

/** Runs the callback once this chat's reply has finished (now, if none is running). */
export function whenIdle(chatId: string, callback: () => void): void {
  if (!isRunning(chatId)) return callback();
  const check = () => {
    if (isRunning(chatId)) return;
    listeners.delete(check);
    callback();
  };
  listeners.add(check);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Re-renders when any chat's reply starts, moves on or ends. */
export function useRuns(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/** For tests. */
export function resetRuns(): void {
  runs.clear();
  changed();
}
