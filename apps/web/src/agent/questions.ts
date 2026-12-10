import { useSyncExternalStore } from 'react';
import type { ToolResult } from './types';

/**
 * A question the model asks the person in the middle of its work (the ask_user tool, shared/agentTools.ts), as Claude
 * Code and OpenCode have: a card above the message box with a few answers to click, or the person writes their own in
 * the box, or skips it. The reply waits for as long as they like; Stop ends it. One question a chat at a time.
 *
 * It is a question, never an approval: the answer is only words handed back to the model. Edits, commands, commits and
 * pushes are still asked about in the desktop app's own windows, which nothing here can answer.
 */

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface Question {
  id: string;
  chatId: string;
  text: string;
  options: QuestionOption[];
}

const QUESTION_CHARS = 600;
const LABEL_CHARS = 80;
const DETAIL_CHARS = 200;
const ANSWER_CHARS = 2000;
export const MAX_OPTIONS = 4;

const pending = new Map<string, { question: Question; settle: (result: ToolResult) => void }>();
const listeners = new Set<() => void>();
let counter = 0;
const changed = () => listeners.forEach(listener => listener());

const line = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The question as it is shown: plain lines, cut to size, at most MAX_OPTIONS different answers. Null when there is no question in it. */
export function readQuestion(args: Record<string, unknown>): Pick<Question, 'text' | 'options'> | null {
  const text = typeof args.question === 'string' ? args.question.trim().slice(0, QUESTION_CHARS) : '';
  if (!text) return null;
  const options: QuestionOption[] = [];
  for (const raw of Array.isArray(args.options) ? args.options : []) {
    const entry = (typeof raw === 'string' ? { label: raw } : raw) as { label?: unknown; description?: unknown } | null;
    const label = line(entry?.label, LABEL_CHARS);
    if (!label || options.some(option => option.label.toLowerCase() === label.toLowerCase())) continue;
    const description = line(entry?.description, DETAIL_CHARS);
    options.push({ label, ...(description ? { description } : {}) });
    if (options.length === MAX_OPTIONS) break;
  }
  return { text, options };
}

/** Asks, and waits for the person. Stopping the reply ends the wait. */
export function ask(chatId: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
  const read = readQuestion(args);
  if (!read) return Promise.resolve({ ok: false, text: 'ask_user needs a question.', display: { kind: 'error' } });
  if (pending.has(chatId)) return Promise.resolve({ ok: false, text: 'A question is already waiting for the user. Ask one at a time.', display: { kind: 'error' } });
  if (signal.aborted) return Promise.resolve({ ok: false, text: 'Stopped by the user.', display: { kind: 'error' } });
  const question: Question = { id: `ask${++counter}`, chatId, ...read };
  return new Promise<ToolResult>(resolve => {
    const onAbort = () => settle({ ok: false, text: 'Stopped by the user.', display: { kind: 'error' } });
    const settle = (result: ToolResult) => {
      if (pending.get(chatId)?.question !== question) return;
      pending.delete(chatId);
      signal.removeEventListener('abort', onAbort);
      changed();
      resolve(result);
    };
    pending.set(chatId, { question, settle });
    signal.addEventListener('abort', onAbort, { once: true });
    changed();
  });
}

export const pendingQuestion = (chatId: string | undefined): Question | null => (chatId ? pending.get(chatId)?.question ?? null : null);

/** The person's answer: one of the options, or their own words. False when no question is waiting (or the answer is empty). */
export function answer(chatId: string, words: string): boolean {
  const waiting = pending.get(chatId);
  const said = words.trim().slice(0, ANSWER_CHARS);
  if (!waiting || !said) return false;
  const chosen = waiting.question.options.find(option => option.label === said);
  waiting.settle({ ok: true, text: chosen ? `The user chose: ${chosen.label}` : `The user answered: ${said}`, display: { kind: 'answer', question: waiting.question.text, answer: said } });
  return true;
}

/** The person would rather not say: the model goes on by its own judgment. */
export function skip(chatId: string): boolean {
  const waiting = pending.get(chatId);
  if (!waiting) return false;
  waiting.settle({ ok: true, text: 'The user skipped the question. Go on with your best judgment, and say what you assumed.', display: { kind: 'answer', question: waiting.question.text, skipped: true } });
  return true;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The question waiting in this chat, kept current. */
export function useQuestion(chatId: string | undefined): Question | null {
  return useSyncExternalStore(subscribe, () => pendingQuestion(chatId));
}

/** For tests. */
export function resetQuestions(): void {
  for (const waiting of [...pending.values()]) waiting.settle({ ok: false, text: 'Stopped by the user.', display: { kind: 'error' } });
}
