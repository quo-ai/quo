import { quoDb as db } from '../db';
import type { Conversation, Message } from './types';

/**
 * Chats live in IndexedDB on this device only (the database is opened in
 * ../db.ts). One record per conversation; writes happen per completed turn (and per finished step while a Code mode reply works),
 * never per streamed token.
 */

/** Newest first. */
export async function listConversations(): Promise<Conversation[]> {
  const all = await (await db()).getAllFromIndex('conversations', 'updatedAt');
  return all.reverse();
}

/**
 * Chats as the list keeps them: pictures and document text stay on disk until a chat is opened (useChatList.ts). Every
 * chat used to be kept whole in memory, every attached and made picture with it, for as long as Quo ran.
 */
export async function listChats(): Promise<Conversation[]> {
  return (await listConversations()).map(lighten);
}

/** A chat without its pictures and document text, marked `held`; the same object when it has none. */
export function lighten(conversation: Conversation): Conversation {
  let changed = false;
  const messages = conversation.messages.map(message => {
    if (!message.attachments?.some(item => item.dataUrl || item.text) && !message.images?.some(image => image.dataUrl)) return message;
    changed = true;
    return {
      ...message,
      ...(message.attachments ? { attachments: message.attachments.map(({ dataUrl, text, ...item }) => (dataUrl || text ? { ...item, held: { chars: text?.length ?? 0 } } : item)) } : {}),
      ...(message.images ? { images: message.images.map(({ dataUrl, ...image }) => (dataUrl ? { ...image, held: true as const } : image)) } : {}),
    };
  });
  return changed ? { ...conversation, messages } : conversation;
}

const heldIn = (message: Message) => Boolean(message.attachments?.some(item => item.held) || message.images?.some(image => image.held));
export const isHeld = (conversation: Conversation): boolean => conversation.messages.some(heldIn);

/** The chat with what it holds back put in again, from `stored` (the chat as saved). */
export function restore(conversation: Conversation, stored: Conversation | undefined): Conversation {
  if (!isHeld(conversation)) return conversation;
  const saved = new Map(stored?.messages.map(message => [message.id, message]));
  return {
    ...conversation,
    messages: conversation.messages.map(message => {
      if (!heldIn(message)) return message;
      const from = saved.get(message.id);
      return {
        ...message,
        ...(message.attachments ? { attachments: message.attachments.map(({ held, ...item }) => {
          if (!held) return item;
          const kept = from?.attachments?.find(one => one.id === item.id);
          return { ...item, ...(kept?.dataUrl ? { dataUrl: kept.dataUrl } : {}), ...(kept?.text !== undefined ? { text: kept.text } : {}) };
        }) } : {}),
        ...(message.images ? { images: message.images.map(({ held, ...image }) => {
          if (!held) return image;
          const kept = from?.images?.find(one => one.id === image.id);
          return { ...image, ...(kept?.dataUrl ? { dataUrl: kept.dataUrl } : {}) };
        }) } : {}),
      };
    }),
  };
}

/** The chat whole: what it holds back read from disk. */
export async function whole(conversation: Conversation): Promise<Conversation> {
  return isHeld(conversation) ? restore(conversation, await getConversation(conversation.id)) : conversation;
}

export async function getConversation(id: string): Promise<Conversation | undefined> {
  return (await db()).get('conversations', id);
}

type ChangeListener = (id: string, deleted: boolean) => void;
const changeListeners = new Set<ChangeListener>();

/** Told whenever the user saves or deletes a chat on this device (Quo Sync listens). */
export function onConversationChange(listener: ChangeListener): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  // A chat kept without its pictures is saved with them: they are read back from disk first, so none is ever lost.
  const database = await db();
  await database.put('conversations', isHeld(conversation) ? restore(conversation, await database.get('conversations', conversation.id)) : conversation);
  changeListeners.forEach(listener => listener(conversation.id, false));
}

/** Deletes the chat; gives it back as it was saved, so Undo can put it back whole. */
export async function deleteConversation(id: string): Promise<Conversation | undefined> {
  const database = await db();
  const saved = await database.get('conversations', id);
  await database.delete('conversations', id);
  changeListeners.forEach(listener => listener(id, true));
  return saved;
}

/** For Quo Sync: write what came from another device without counting it as a local edit. */
export async function putConversationFromSync(conversation: Conversation): Promise<void> {
  await (await db()).put('conversations', conversation);
}

export async function removeConversationFromSync(id: string): Promise<void> {
  await (await db()).delete('conversations', id);
}

export function titleFrom(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line || 'New chat';
}
