import type { Message } from './types';

/**
 * Stop, pressed before the model has written anything, takes the person's message back: it leaves the chat and returns to
 * the message box to change, instead of staying behind with an empty reply under it (OpenCode does the same). Thinking
 * doesn't count as written: only words, steps and pictures do.
 */

/** A reply with nothing in it yet. */
export const isBlank = (reply: Message | undefined): boolean => !reply || (!reply.content.trim() && !reply.steps?.length && !reply.images?.length);

/** The chat ends with the person's message and a reply that has nothing in it yet. */
export function unanswered(messages: Message[]): boolean {
  const reply = messages.at(-1);
  const asked = messages.at(-2);
  return Boolean(reply && asked && reply.role === 'assistant' && !reply.summary && asked.role === 'user' && isBlank(reply));
}
