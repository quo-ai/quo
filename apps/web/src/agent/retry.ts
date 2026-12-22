import { ApiError } from '../cloud/api';
import { LOCAL_PROVIDER } from '../engine/localTransport';
import { ProviderError } from '../providers/errors';

/**
 * A request that failed for a passing reason (the provider is busy or asks to slow down, or the connection dropped) is
 * tried again, as Claude Code, OpenCode and pi do. One of these used to end a long reply, with every helper in it. No
 * tool has run when a request fails, so asking again repeats nothing.
 */

/** How long to wait before each new try; after the last one the failure is told as it is. */
export const RETRY_WAITS_MS = [2_000, 8_000, 20_000];

/** Answers another try won't change, whatever their status says: something isn't set up, a model is gone, an allowance is used up. */
const FINAL = new Set(['setup_required', 'cloud_unavailable', 'model_unavailable', 'free_limit', 'free_budget', 'free_code_limit', 'free_code_turn_limit']);

/**
 * Whether the same request may well work in a moment. Not for Claude Agent or the offline model, which have tried again
 * themselves by then: Claude Code does, and agent/local.ts loads the model once more (one that runs out of memory each
 * time must not be loaded again and again).
 */
export function isPassing(error: unknown): boolean {
  if (!(error instanceof ApiError) || FINAL.has(error.code) || error.code.startsWith('claude_')) return false;
  if (error instanceof ProviderError && error.provider === LOCAL_PROVIDER.id) return false;
  return error.status === 0 || error.status >= 500 || error.code === 'provider_limit';
}

/** What happened, for the line the chat shows while it waits. */
export function whyWaiting(error: unknown): string {
  if (!(error instanceof ApiError)) return 'That didn’t work.';
  if (error.code === 'provider_limit') return 'The provider asked to slow down.';
  return error.status === 0 ? 'The connection dropped.' : 'The provider had a problem.';
}

/** Waits, or stops waiting as soon as the reply is stopped. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}
