import { estimateTokens, userText } from '../chat/context';
import type { Message } from '../chat/types';
import type { ModelChoice } from '../models';
import { AGENT_CONTEXT } from '../agent/local';
import { CONTEXT_CHARS } from '../agent/loop';
import { FREE_CODE_CHARS } from '../../shared/agentTools';
import { modelText } from '../images/tags';
import { CLOUD_CONTEXT } from '../models';

/**
 * How full a model's memory is: the rules and tool list that always go first (context/fixed.ts), plus the conversation as
 * the model is sent it. As pi and OpenCode count it: from the provider's own count of the last reply it counted, plus an
 * estimate (3.5 characters a token, erring a little high) of what came after; estimated throughout when there is no
 * count. While Code mode works, the count after each step, and the reply being written.
 */

export type ContextMode = 'chat' | 'web' | 'code';

export interface ContextUsage {
  used: number;
  /** The window, when known. */
  limit: number | null;
  /** The rules and tools that go first. */
  fixed: number;
  /** Counted by the provider rather than estimated (wholly, or but for what came after its count). */
  exact: boolean;
  /** This reply's own work so far (Code mode, while it runs): tool output and steps that later turns don't carry. */
  work: number;
}

/** A rough figure for each mode, where the real prompt can't be measured. */
export const FIXED_TOKENS: Record<ContextMode, number> = { chat: 370, web: 820, code: 5000 };
const PER_TOKEN = 3.5;
const PHOTO_TOKENS = 800;

type Counted = Pick<Message, 'role' | 'content' | 'attachments' | 'images' | 'steps' | 'stopped' | 'context' | 'modelId'>;

/** The window this chat is using: what Quo loads or sends, not always what the model could take. */
export function contextWindow(choice: ModelChoice | null, mode: ContextMode): number | null {
  if (!choice) return null;
  if (choice.kind === 'local') return mode === 'code' ? AGENT_CONTEXT : choice.model.contextSize;
  if (choice.kind === 'cloud') {
    if (mode === 'chat') return CLOUD_CONTEXT.contextSize;
    // Code mode on Quo's cloud models keeps this much conversation (agent/loop.ts), the free model less.
    if (mode === 'code') return Math.round((choice.model.free && !choice.model.agent ? FREE_CODE_CHARS * 0.85 : CONTEXT_CHARS) / PER_TOKEN);
    return null;
  }
  const known = choice.model.contextTokens;
  return mode === 'chat' ? Math.min(known ?? CLOUD_CONTEXT.contextSize, 64_000) : known ?? null;
}

/** What the conversation takes as the model is sent it: each message's words (with what replies note), attached documents, and a rough count for photos. */
export function conversationTokens(messages: Counted[]): number {
  return messages.reduce((sum, message) => sum + estimateTokens(message.role === 'user' ? userText(message) : modelText(message)) + (message.attachments?.filter(a => a.kind === 'image').length ?? 0) * PHOTO_TOKENS, 0);
}

/**
 * The newest reply the provider counted that the next request still starts from: a plain chat's (Code mode and web chats
 * carry tools and work one count doesn't cover), by the model chosen now. -1 when there is none.
 */
function counted(messages: Counted[], choice: ModelChoice, mode: ContextMode): number {
  if (mode !== 'chat') return -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === 'assistant' && typeof message.context === 'number' && message.context > 0 && !message.steps?.length && message.modelId === choice.model.id) return i;
  }
  return -1;
}

export function contextUsage(choice: ModelChoice | null, mode: ContextMode, messages: Counted[], live: { tokens: number; exact: boolean } | null, fixed = FIXED_TOKENS[mode]): ContextUsage | null {
  if (!choice || (messages.length === 0 && !live)) return null;
  const limit = contextWindow(choice, mode);
  if (live) {
    // Before each step Quo estimates what it sends; after it, the provider's count, which includes what was written.
    const last = messages.at(-1);
    const writing = !live.exact && last?.role === 'assistant' ? estimateTokens(last.content) : 0;
    const used = (live.exact ? live.tokens : live.tokens + fixed) + writing;
    const history = conversationTokens(messages.slice(0, last?.role === 'assistant' ? -1 : undefined));
    return { used, limit, fixed, exact: live.exact, work: Math.max(0, used - fixed - history) };
  }
  const at = counted(messages, choice, mode);
  if (at >= 0) return { used: messages[at].context! + conversationTokens(messages.slice(at + 1)), limit, fixed, exact: true, work: 0 };
  return { used: fixed + conversationTokens(messages), limit, fixed, exact: false, work: 0 };
}

export const ratio = (usage: ContextUsage): number | null => (usage.limit ? usage.used / usage.limit : null);

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
