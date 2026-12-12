import { useEffect } from 'react';
import { codePanel } from '../../agent/codePanel';
import { AGENT_CONTEXT } from '../../agent/local';
import type { CodeSession } from '../../agent/session';
import { setRunStatus, startRun } from '../../chat/runs';
import { whole } from '../../chat/store';
import { summarize } from '../../chat/summary';
import { newId, type Conversation, type GeneratedImage, type Message } from '../../chat/types';
import { ApiError } from '../../cloud/api';
import { makeImages } from '../../images/make';
import type { ModelChoice } from '../../models';
import { NativeError } from '../../native';
import { beginGeneration, endGeneration } from '../../sync';
import { toast } from '../Toasts';
import type { ChatStatus, Undoable } from './types';

interface ChatToolsInput {
  choice: ModelChoice | null;
  conversation: Conversation | null | undefined;
  messages: Message[];
  busy: boolean;
  code: CodeSession | null;
  undo: Undoable | null;
  setUndo: (undo: Undoable | null) => void;
  onChange: (conversation: Conversation, persist: boolean, created?: boolean) => void;
}

/**
 * What is done to a chat beside sending a message: a picture made again, the earlier messages summarised, the agent's
 * changes put back, the last reply copied. It also keeps the file panel beside the chat on this chat's project.
 */
export function useChatTools({ choice, conversation, messages, busy, code, undo, setUndo, onChange }: ChatToolsInput) {
  // The file panel beside the chat shows this chat's project, and follows the agent's work.
  useEffect(() => {
    codePanel.setSession(code);
    return () => codePanel.setSession(null);
  }, [code]);
  useEffect(() => codePanel.setBusy(busy), [busy]);
  const lastSteps = messages[messages.length - 1]?.steps?.length ?? 0;
  useEffect(() => {
    if (code) codePanel.bump();
  }, [lastSteps, busy]); // eslint-disable-line react-hooks/exhaustive-deps


  /** A picture made again from its prompt, on this computer or in the cloud, beside the first one in the same reply. */
  async function remakeImage(messageId: string, image: GeneratedImage, want: 'device' | 'cloud') {
    if (!conversation || busy) return;
    const again: GeneratedImage = { id: newId(), prompt: image.prompt, aspect: image.aspect, status: 'creating', want };
    // The chat whole: a change to a picture starts from the one before it (chat/store.ts).
    const chat = await whole(conversation);
    let current: Conversation = { ...chat, messages: chat.messages.map(m => (m.id === messageId ? { ...m, images: [...(m.images ?? []).filter(one => !(one.choose && one.id === image.id)), again] } : m)) };
    onChange(current, true);
    const controller = startRun(current.id, false);
    try {
      await makeImages(current.messages, messageId, images => {
        current = { ...current, messages: current.messages.map(m => (m.id === messageId ? { ...m, images } : m)) };
        onChange(current, true);
      }, controller.signal, { chat: choice?.kind ?? 'cloud' });
    } finally {
      setRunStatus(current.id, 'idle', controller);
    }
  }

  /** The model writes notes on the conversation, and it goes on from those. Returns the conversation with them added, or null if that failed. */
  async function summarizeConversation(base: Conversation, automatic: boolean): Promise<Conversation | null> {
    if (!choice) return null;
    const controller = startRun(base.id, choice.kind === 'local');
    const setStatus = (next: ChatStatus) => setRunStatus(base.id, next, controller);
    beginGeneration();
    try {
      const notes = await summarize(choice, base.messages, { contextSize: code && choice.kind === 'local' ? AGENT_CONTEXT : undefined });
      const note: Message = { id: newId(), role: 'assistant', content: notes, summary: true, modelName: choice.model.name };
      const updated: Conversation = { ...base, updatedAt: Date.now(), messages: [...base.messages, note] };
      onChange(updated, true);
      toast(automatic ? 'The memory was nearly full, so Quo summarised the earlier messages.' : 'Summarised. The conversation goes on from the notes.');
      return updated;
    } catch (error) {
      toast(error instanceof ApiError || error instanceof NativeError || error instanceof Error ? error.message : 'Couldn’t summarise the conversation.');
      return null;
    } finally {
      endGeneration();
      setStatus('idle');
    }
  }

  /** Puts the files back the way they were before the latest reply, and says what happened. */
  async function takeBack() {
    if (!code || !undo) return;
    try {
      const { restored, skipped } = await code.undo(undo.count);
      setUndo(null);
      const left = skipped.length ? ` ${skipped.join(', ')} changed since, so ${skipped.length === 1 ? 'it was' : 'they were'} left alone.` : '';
      toast(restored.length ? `Put back ${restored.join(', ')}.${left}` : `Nothing was put back.${left}`);
    } catch (error) {
      toast(error instanceof NativeError ? error.message : 'Couldn’t undo that.');
    }
  }

  async function copyLast() {
    const reply = [...messages].reverse().find(m => m.role === 'assistant' && !m.summary && m.content);
    if (!reply) return;
    try {
      await navigator.clipboard.writeText(reply.content);
      toast('Copied the last reply');
    } catch {
      toast('Couldn’t copy. Select the text and copy it instead.');
    }
  }

  return { remakeImage, summarizeConversation, takeBack, copyLast };
}
