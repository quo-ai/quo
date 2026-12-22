import { reachedWith } from '../providers/claudeAgent';
import { readableModel } from './modelName';
import { newId, type Conversation, type Message } from './types';

/**
 * A chat saved to a file the person keeps, and a chat branched from one of its replies. Both happen on this device:
 * the file is written by the browser's own save, and a branch is a new chat like any other.
 *
 * The file is Markdown: the messages in order, each under who wrote it, with the names of attached files, the steps a
 * Code mode reply took, the pictures it made (by their prompts) and its sources. A model's thinking is left out.
 */

const who = (message: Message): string => {
  if (message.role === 'user') return 'You';
  if (message.summary) return 'Summary of the earlier messages';
  const name = readableModel(message.served) ?? message.modelName ?? 'Quo';
  return message.own ? `${name} (${reachedWith(message.own)})` : message.cloud ? `${name} (Quo’s cloud)` : `${name} (on this device)`;
};

/** A line of text that can't start or end a Markdown construct by accident: one line, no pipes or brackets broken open. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

function section(message: Message): string {
  const parts: string[] = [`## ${who(message)}`];
  if (message.content.trim()) parts.push(message.content.trim());
  const files = (message.attachments ?? []).map(file => plain(file.name)).filter(Boolean);
  if (files.length) parts.push(`Attached: ${files.join(', ')}`);
  const steps = (message.steps ?? []).filter(step => step.tool !== 'user');
  if (steps.length) parts.push(`Steps:\n${steps.map(step => `- ${plain(step.title)}`).join('\n')}`);
  for (const image of message.images ?? []) if (image.status === 'done') parts.push(`Image made: ${plain(image.prompt)}`);
  if (message.sources?.length) parts.push(`Sources:\n${message.sources.map(source => `- ${plain(source.title || source.url)}: ${source.url}`).join('\n')}`);
  if (message.stopped) parts.push('(Stopped before it finished.)');
  return parts.join('\n\n');
}

/** The chat as Markdown. `now` is when it was saved. */
export function chatToMarkdown(conversation: Conversation, now = new Date()): string {
  const shown = conversation.messages.filter(message => message.content.trim() || message.attachments?.length || message.steps?.length || message.images?.length);
  const head = [`# ${plain(conversation.title) || 'Chat'}`, `Saved from Quo on ${now.toLocaleDateString('en-CA')}.`];
  return `${[...head, ...shown.map(section)].join('\n\n')}\n`;
}

/** A file name from the chat's title: its letters and digits, with hyphens. */
export function exportName(title: string): string {
  const words = title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `quo-${words.toLowerCase() || 'chat'}.md`;
}

/** Saves the chat as a Markdown file, through the browser's (or the desktop app's) own save. */
export function exportChat(conversation: Conversation): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([chatToMarkdown(conversation)], { type: 'text/markdown;charset=utf-8' }));
  link.download = exportName(conversation.title);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const BRANCH_MARK = ' (branch)';
const TITLE_CHARS = 80;

/**
 * A new chat that starts with this one's messages up to and including `messageId`, so another direction can be tried
 * without losing this one (as pi, OpenCode and Claude Code branch a session). Null when the message isn't there. The
 * copies get ids of their own; a reply that was still being written is not carried over as running.
 */
export function branchChat(conversation: Conversation, messageId: string, now = Date.now()): Conversation | null {
  const at = conversation.messages.findIndex(message => message.id === messageId);
  if (at < 0) return null;
  const title = conversation.title.endsWith(BRANCH_MARK) ? conversation.title : `${conversation.title.slice(0, TITLE_CHARS - BRANCH_MARK.length)}${BRANCH_MARK}`;
  const messages = conversation.messages.slice(0, at + 1).map(({ working: _working, ...message }) => ({ ...message, id: newId() }));
  return { id: newId(), title, createdAt: now, updatedAt: now, messages };
}
