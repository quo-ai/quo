import { useCallback, useEffect, useRef, useState } from 'react';
import { isRunning } from './runs';
import { getConversation, isHeld, lighten, restore, saveConversation } from './store';
import type { Conversation } from './types';

/**
 * The chats on screen. The open chat is whole; the others are kept without their pictures and document text, which stay
 * on disk until a chat is opened (store.ts, listChats). A chat that is left is let go of again, unless a reply is still
 * being written in it. Saving puts anything held back in again first, so nothing is lost.
 */
export function useChatList(currentId: string | null, setCurrentId: (id: string) => void) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const current = conversations.find(c => c.id === currentId) ?? null;

  // The open chat, whole: its pictures and documents read from disk.
  const held = current !== null && isHeld(current);
  useEffect(() => {
    if (!held || !currentId) return;
    let live = true;
    void getConversation(currentId)
      .then(stored => live && stored && setConversations(list => list.map(c => (c.id === currentId ? restore(c, stored) : c))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [currentId, held]);

  // The chat just left, without them again.
  const left = useRef<string | null>(null);
  useEffect(() => {
    const previous = left.current;
    left.current = currentId;
    if (previous && previous !== currentId && !isRunning(previous)) setConversations(list => list.map(c => (c.id === previous ? lighten(c) : c)));
  }, [currentId]);

  const onChange = useCallback((conversation: Conversation, persist: boolean, created?: boolean) => {
    setConversations(list => [conversation, ...list.filter(c => c.id !== conversation.id)]);
    if (created) setCurrentId(conversation.id);
    if (persist) void saveConversation(conversation).catch(() => {});
  }, [setCurrentId]);

  return { conversations, setConversations, current, onChange };
}
