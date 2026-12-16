import { ARCHIVE_TOOLS } from '../../shared/agentTools';
import { listConversations } from '../chat/store';
import type { Conversation, Message } from '../chat/types';
import type { ToolResult } from './types';

/**
 * The user's saved chats, for a model to search and read when it decides to (search_chats and read_chat in
 * shared/agentTools.ts): another chat the person mentions, or a part of this one that was summarised. Nothing goes into
 * the prompt; only what a call asks for comes back, and every answer has a size limit, so a long history costs nothing
 * until it is used. Every model that works with tools gets them (the person's choice), so for a cloud model, their own
 * key or Claude Agent, what it reads goes to that model's provider: the privacy page says so. Read only: nothing is
 * changed, and pictures and documents stay out (their names and prompts are given).
 */

export { ARCHIVE_TOOLS };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Chats a search gives, and excerpts for each. */
const MAX_CHATS = 8;
const MAX_EXCERPTS = 2;
/** What one read gives back at most, and one message within it; offline models get less (their windows are small). */
const READ_CHARS = { full: 10_000, compact: 4_000 };
const MESSAGE_CHARS = { full: 2_000, compact: 800 };
const MAX_WORDS = 10;

type Args = Record<string, unknown>;
const fail = (text: string): ToolResult => ({ ok: false, text, display: { kind: 'error' } });
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

/** A YYYY-MM-DD day as the time it starts (UTC), or null; `false` when it is there but isn't a day. */
function dayOf(value: unknown): number | null | false {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : false;
}

/** The words of a message a model can read: its text, what was attached by name, pictures by prompt, steps by title. */
export function messageText(message: Message): string {
  const parts = [message.content];
  const files = (message.attachments ?? []).map(item => item.name).filter(Boolean);
  if (files.length) parts.push(`(attached: ${files.join(', ')})`);
  for (const image of message.images ?? []) if (image.status === 'done') parts.push(`(made a picture: ${oneLine(image.prompt)})`);
  if (message.steps?.length) parts.push(`(worked in ${message.steps.length} step${message.steps.length === 1 ? '' : 's'}: ${message.steps.slice(0, 6).map(step => step.title).join('; ')}${message.steps.length > 6 ? '; …' : ''})`);
  return parts.filter(Boolean).join('\n');
}

const who = (message: Message) => (message.summary ? 'Summary of earlier messages' : message.role === 'user' ? 'User' : `Reply${message.modelName ? ` (${message.modelName})` : ''}`);

/** search_chats over these chats: all the words in a chat (any order, any case) and/or the days, newest first. */
export function searchChats(chats: Conversation[], args: Args, currentId: string | null): ToolResult {
  const words = typeof args.words === 'string' ? args.words.toLowerCase().split(/\s+/).filter(word => word.length > 1).slice(0, MAX_WORDS) : [];
  const from = dayOf(args.from);
  const to = dayOf(args.to);
  if (from === false || to === false) return fail('Give days as YYYY-MM-DD, for example 2026-12-03.');
  if (!words.length && from === null && to === null) return fail('Give words to find, or days (from, to), or both.');
  const found = chats
    .filter(chat => (from === null || chat.updatedAt >= from) && (to === null || chat.createdAt < to + DAY_MS))
    .map(chat => {
      const texts = chat.messages.map(messageText);
      const all = `${chat.title}\n${texts.join('\n')}`.toLowerCase();
      if (!words.every(word => all.includes(word))) return null;
      const hits = words.reduce((n, word) => n + all.split(word).length - 1, 0);
      const excerpts: string[] = [];
      texts.forEach((text, index) => {
        if (excerpts.length >= MAX_EXCERPTS || !words.length) return;
        const lower = text.toLowerCase();
        const at = Math.min(...words.map(word => lower.indexOf(word)).filter(i => i >= 0));
        if (!Number.isFinite(at)) return;
        const start = Math.max(0, at - 80);
        excerpts.push(`  message ${index + 1} (${who(chat.messages[index]).toLowerCase()}): ${start > 0 ? '…' : ''}${oneLine(text.slice(start, at + 160))}…`);
      });
      return { chat, hits, excerpts };
    })
    .filter((hit): hit is NonNullable<typeof hit> => hit !== null)
    .sort((a, b) => (words.length ? b.hits - a.hits : 0) || b.chat.updatedAt - a.chat.updatedAt)
    .slice(0, MAX_CHATS)
    .sort((a, b) => b.chat.updatedAt - a.chat.updatedAt);
  const what = [words.length ? `“${words.join(' ')}”` : '', from !== null ? `from ${day(from)}` : '', to !== null ? `to ${day(to)}` : ''].filter(Boolean).join(' ');
  if (!found.length) return { ok: true, text: `No saved chat matches ${what}.`, display: { kind: 'chats', words: words.join(' '), found: 0, titles: [] } };
  const lines = found.map(({ chat, excerpts }, i) => [
    `${i + 1}. “${oneLine(chat.title)}”${chat.id === currentId ? ' (this chat)' : ''}: id ${chat.id}, from ${day(chat.createdAt)} to ${day(chat.updatedAt)}, ${chat.messages.length} messages`,
    ...excerpts,
  ].join('\n'));
  return {
    ok: true,
    text: `${found.length} saved chat${found.length === 1 ? '' : 's'} match ${what}, newest first:\n${lines.join('\n')}\nRead one with read_chat and its id.`,
    display: { kind: 'chats', words: words.join(' '), found: found.length, titles: found.map(({ chat }) => oneLine(chat.title)) },
  };
}

/** read_chat on one chat: numbered messages from `from`, or the newest that fit, within the size limit. */
export function readChat(chat: Conversation, args: Args, compact = false): ToolResult {
  const budget = compact ? READ_CHARS.compact : READ_CHARS.full;
  const perMessage = compact ? MESSAGE_CHARS.compact : MESSAGE_CHARS.full;
  const total = chat.messages.length;
  if (!total) return { ok: true, text: `“${oneLine(chat.title)}” has no messages.`, display: { kind: 'chat', title: chat.title, from: 0, to: 0, total: 0 } };
  const shown = chat.messages.map((message, index) => {
    const text = messageText(message);
    const clipped = text.length > perMessage ? `${text.slice(0, perMessage)}… (${text.length - perMessage} more characters)` : text;
    return `[${index + 1}] ${who(message)}${message.timestamp ? `, ${when(message.timestamp)}` : ''}:\n${clipped}`;
  });
  let first: number;
  let last: number;
  const asked = typeof args.from === 'number' && Number.isFinite(args.from) ? Math.floor(args.from) : null;
  if (asked !== null) {
    first = Math.min(Math.max(1, asked), total);
    last = first;
    let used = shown[first - 1].length;
    while (last < total && used + shown[last].length <= budget) used += shown[last++].length;
  } else {
    last = total;
    first = total;
    let used = shown[total - 1].length;
    while (first > 1 && used + shown[first - 2].length <= budget) used += shown[--first - 1].length;
  }
  const more = [first > 1 ? `Earlier: read_chat from ${Math.max(1, first - 20)}.` : '', last < total ? `Later: read_chat from ${last + 1}.` : ''].filter(Boolean).join(' ');
  return {
    ok: true,
    text: `“${oneLine(chat.title)}”, from ${day(chat.createdAt)} to ${day(chat.updatedAt)}. Messages ${first}–${last} of ${total}:\n\n${shown.slice(first - 1, last).join('\n\n')}${more ? `\n\n${more}` : ''}`,
    display: { kind: 'chat', title: chat.title, from: first, to: last, total },
  };
}

/** Runs search_chats or read_chat against the chats saved on this device. */
export async function runArchiveTool(name: string, args: Args, { chatId, compact = false }: { chatId: string | null | undefined; compact?: boolean }): Promise<ToolResult> {
  const chats = await listConversations();
  if (name === 'search_chats') return searchChats(chats, args, chatId ?? null);
  if (name !== 'read_chat') return fail(`There’s no tool called ${name}.`);
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  const wanted = id === 'this' ? chatId : id;
  const chat = wanted ? chats.find(one => one.id === wanted) : undefined;
  if (!chat) return fail(id ? `No saved chat has the id ${id.slice(0, 60)}. Find it with search_chats.` : 'read_chat needs the id of a chat, from search_chats, or "this".');
  return readChat(chat, args, compact);
}
