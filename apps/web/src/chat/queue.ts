import { useSyncExternalStore } from 'react';
import type { Attachment } from './types';

/**
 * Messages the person sent while a reply was running in a chat, waiting their turn (as Claude Code, pi and OpenCode
 * queue them). In Code mode the words reach the model as soon as the tools running now finish, inside the same reply
 * (takeSteering, agent/loop.ts); whatever is left goes out as the next message once the reply ends. Stop gives them back
 * to the message box instead, so nothing is sent that the person didn't mean to send after a stop. Kept in memory only.
 */

export interface Queued {
  id: string;
  text: string;
  attachments: Attachment[];
}

const queues = new Map<string, Queued[]>();
const listeners = new Set<() => void>();
const EMPTY: Queued[] = [];
let counter = 0;

const changed = (chatId: string, next: Queued[]) => {
  if (next.length) queues.set(chatId, next);
  else queues.delete(chatId);
  for (const listener of listeners) listener();
};

export function enqueue(chatId: string, text: string, attachments: Attachment[] = []): void {
  if (!text.trim() && !attachments.length) return;
  changed(chatId, [...queued(chatId), { id: `q${++counter}`, text: text.trim(), attachments }]);
}

export const queued = (chatId: string | undefined): Queued[] => (chatId ? queues.get(chatId) ?? EMPTY : EMPTY);

export function removeQueued(chatId: string, id: string): Queued | null {
  const item = queued(chatId).find(entry => entry.id === id) ?? null;
  if (item) changed(chatId, queued(chatId).filter(entry => entry.id !== id));
  return item;
}

/** Everything waiting, taken out of the queue (to send as the next message, or to put back in the message box). */
export function takeQueued(chatId: string): Queued[] {
  const all = queued(chatId);
  if (all.length) changed(chatId, []);
  return all;
}

/**
 * The words to give the model inside the reply that is running: the queued messages from the front that are words only
 * (Code mode's conversation is text; one with files waits for the next message, and so does everything after it).
 */
export function takeSteering(chatId: string): string | null {
  const all = queued(chatId);
  const cut = all.findIndex(entry => entry.attachments.length > 0);
  const taken = cut < 0 ? all : all.slice(0, cut);
  if (!taken.length) return null;
  changed(chatId, all.slice(taken.length));
  return joinQueued(taken);
}

export const joinQueued = (items: Queued[]): string => items.map(item => item.text).filter(Boolean).join('\n\n');

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** This chat's queue, kept current. */
export function useQueued(chatId: string | undefined): Queued[] {
  return useSyncExternalStore(subscribe, () => queued(chatId));
}

/** For tests. */
export function resetQueues(): void {
  queues.clear();
  for (const listener of listeners) listener();
}
