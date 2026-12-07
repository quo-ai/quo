import { useEffect, useRef } from 'react';
import { changedFiles, cutFrom, restoreCut } from '../../chat/rewind';
import type { Attachment, Conversation, Message } from '../../chat/types';
import { toast } from '../Toasts';
import type { Failure, Undoable } from './types';

interface Rewind {
  conversation: Conversation | null;
  busy: boolean;
  run: (base: Conversation | null, text: string, created: boolean, attachments?: Attachment[]) => Promise<void>;
  onChange: (conversation: Conversation, persist: boolean) => void;
  focus: () => void;
  undo: Undoable | null;
  setUndo: (undo: Undoable | null) => void;
  setFailure: (failure: Failure | null) => void;
}

/** Editing an earlier message, going back to an earlier reply, and running the last message again (chat/rewind.ts). */
export function useRewind({ conversation, busy, run, onChange, focus, undo, setUndo, setFailure }: Rewind) {
  // The chat as it is now, for an undo that must not overwrite anything sent since.
  const latest = useRef(conversation);
  useEffect(() => {
    latest.current = conversation;
  }, [conversation]);

  /** What going back leaves behind in Code mode: the files stay as they are, and the take-back offer goes with its reply. */
  function afterCut(removed: Message[]): string {
    if (undo && removed.some(m => m.id === undo.messageId)) setUndo(null);
    setFailure(null);
    return changedFiles(removed) ? ' Files the agent changed stay as they are.' : '';
  }

  /** Sends an earlier message again, edited (with its files): the messages from it on are removed, and the chat goes on from there. */
  function editFrom(messageId: string, text: string) {
    if (!conversation || busy) return;
    const index = conversation.messages.findIndex(m => m.id === messageId);
    if (index < 0) return;
    const { conversation: base, removed } = cutFrom(conversation, index);
    const files = afterCut(removed);
    if (files) toast(files.trim());
    void run(base, text, false, conversation.messages[index].attachments);
  }

  /** Goes back to an earlier reply: the messages after it are removed, with a few seconds to undo. */
  function goBack(messageId: string) {
    if (!conversation || busy) return;
    const index = conversation.messages.findIndex(m => m.id === messageId);
    if (index < 0 || index === conversation.messages.length - 1) return;
    const { conversation: cut, removed } = cutFrom(conversation, index + 1);
    const files = afterCut(removed);
    onChange(cut, true);
    focus();
    toast(`Went back. ${removed.length} message${removed.length === 1 ? '' : 's'} removed.${files}`, {
      durationMs: 8000,
      action: {
        label: 'Undo',
        run: () => {
          const now = latest.current;
          if (now?.id === cut.id && now.messages.length === cut.messages.length) onChange(restoreCut(now, removed), true);
          else toast('The chat changed since, so it can’t be undone.');
        },
      },
    });
  }

  /** Regenerates the last reply (or retries a failed turn) with the current model. */
  function retry() {
    if (!conversation || busy) return;
    const list = conversation.messages;
    const lastUserIndex = list.map(m => m.role).lastIndexOf('user');
    if (lastUserIndex < 0) return;
    void run({ ...conversation, messages: list.slice(0, lastUserIndex) }, list[lastUserIndex].content, false, list[lastUserIndex].attachments);
  }

  return { editFrom, goBack, retry };
}
