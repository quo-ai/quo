import type { Conversation } from './types';

/**
 * How often a reply being written reaches the page: at most every STREAM_MS. Models send a piece every token (50 a
 * second and more), and each time the whole page is drawn again: measured in the browser with the processor slowed
 * 4x, a reply arriving 50 times a second kept the page 81–89% busy. Twenty times a second looks the same, since new
 * words dissolve in over 300 ms (ui/fresh.ts).
 */
export const STREAM_MS = 50;

type Publish = (conversation: Conversation, persist: boolean) => void;
export interface Paced extends Publish {
  /** Drops the change waiting, if any: the chat is going away. */
  cancel(): void;
}

/**
 * Passes a reply's changes on at most every `every` ms, always the newest. A change to save goes on at once and drops
 * the one waiting, so nothing older can land after it. Every change a reply makes goes through the same one.
 */
export function paced(publish: Publish, every = STREAM_MS): Paced {
  let latest: Conversation | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const pass = (conversation: Conversation, persist: boolean) => {
    latest = conversation;
    if (persist) {
      cancel();
      publish(conversation, true);
      return;
    }
    timer ??= setTimeout(() => {
      timer = null;
      if (latest) publish(latest, false);
    }, every);
  };
  return Object.assign(pass, { cancel });
}
