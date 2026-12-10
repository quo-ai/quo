import { useSyncExternalStore } from 'react';
import { GOAL_CHECK_PROMPT } from '../../shared/prompts';
import { applyUsage } from '../cloud/account';
import { generateCloud } from '../cloud/cloudEngine';
import type { ChatTurn } from '../engine/localEngine';
import type { Message } from '../chat/types';
import type { ModelChoice } from '../models';
import { generateOwn } from '../providers/generate';

/**
 * A goal for a Code mode chat ("/goal the tests pass"), as OpenCode and Claude Code have: after each reply a side call
 * asks the chat's own model whether the goal is reached (shared/prompts.ts: GOAL_CHECK_PROMPT), and until it is, Quo
 * sends the agent on, saying what is still missing. It ends when the goal is met, after MAX_ROUNDS replies, when the
 * person stops a reply or one fails, or when they clear it. Every reply and every check is paid like any other, so it
 * is never on by itself and the bar above the message box always shows it.
 *
 * It changes nothing about approvals: each reply it starts is an ordinary Code mode reply. Kept in memory only: after
 * a restart a chat has no goal.
 */

export const MAX_ROUNDS = 5;
const OBJECTIVE_CHARS = 500;
const REPLY_CHARS = 6000;
const STEPS_SHOWN = 60;
const REASON_CHARS = 400;

export interface Goal {
  objective: string;
  /** Replies it has started so far. */
  rounds: number;
  state: 'on' | 'checking' | 'paused' | 'met';
  /** Why it is paused, or what the check said. */
  note?: string;
}

const goals = new Map<string, Goal>();
const checks = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());
const put = (chatId: string, goal: Goal) => {
  goals.set(chatId, goal);
  changed();
};

/** "/goal …" as typed in the message box: the objective to set, `clear` for "/goal off" or nothing after it, or null when it isn't the command. */
export function asGoal(text: string): { objective: string } | { clear: true } | null {
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  const objective = (match[1] ?? '').trim().slice(0, OBJECTIVE_CHARS);
  return !objective || /^(off|clear|stop|none)$/i.test(objective) ? { clear: true } : { objective };
}

export const goalOf = (chatId: string | undefined): Goal | null => (chatId ? goals.get(chatId) ?? null : null);

export function setGoal(chatId: string, objective: string): void {
  checks.get(chatId)?.abort();
  put(chatId, { objective: objective.trim().slice(0, OBJECTIVE_CHARS), rounds: 0, state: 'on' });
}

export function clearGoal(chatId: string): void {
  checks.get(chatId)?.abort();
  checks.delete(chatId);
  if (goals.delete(chatId)) changed();
}

export function pauseGoal(chatId: string, note: string): void {
  const goal = goals.get(chatId);
  checks.get(chatId)?.abort();
  if (goal && goal.state !== 'met') put(chatId, { ...goal, state: 'paused', note });
}

/** Goes on from where it paused, with its rounds counted afresh. */
export function resumeGoal(chatId: string): void {
  const goal = goals.get(chatId);
  if (goal?.state === 'paused') put(chatId, { objective: goal.objective, rounds: 0, state: 'on' });
}

/** The person sent a message of their own while a check ran: the check is dropped, and the goal is looked at again after that reply. */
export function interruptCheck(chatId: string): void {
  const goal = goals.get(chatId);
  if (goal?.state !== 'checking') return;
  checks.get(chatId)?.abort();
  put(chatId, { ...goal, state: 'on' });
}

/** What happens when a reply ends in a chat with a goal. */
export function afterReply({ goal, reply, failed, queued }: { goal: Goal | null; reply: Message | undefined; failed: boolean; queued: number }): 'nothing' | 'check' | { pause: string } {
  if (!goal || goal.state !== 'on') return 'nothing';
  if (failed) return { pause: 'Paused: the reply failed.' };
  if (!reply || reply.role !== 'assistant' || reply.summary) return 'nothing';
  if (reply.stopped) return { pause: 'Paused: you stopped the reply.' };
  // The person's own queued messages go first; the goal is looked at after the reply to them.
  if (queued > 0) return 'nothing';
  return 'check';
}

/** The check's answer: MET only when its first line says exactly that. Anything else is not met. */
export function verdictOf(text: string): { met: boolean; reason: string } {
  const lines = text.trim().split('\n').map(line => line.trim()).filter(Boolean);
  const first = (lines[0] ?? '').replace(/[*_`.:]/g, '').trim().toUpperCase();
  if (first === 'MET') return { met: true, reason: '' };
  // What follows "NOT MET", on the same line or the next; or all of it, when the check kept to no form.
  const reason = lines.join(' ').replace(/^[\s*_`]*NOT MET[\s*_`.:-]*/i, '').trim().slice(0, REASON_CHARS);
  return { met: false, reason: reason || 'The check could not confirm it.' };
}

/** What the check is shown: the goal, the reply, and the steps the reply took (their one-line titles). */
export function checkTurns(objective: string, reply: Pick<Message, 'content' | 'steps'>): ChatTurn[] {
  const steps = (reply.steps ?? []).filter(step => step.tool !== 'user').slice(-STEPS_SHOWN).map(step => `- ${step.title.replace(/\s+/g, ' ').replace(/…$/, '')}${step.status === 'done' ? '' : ` (${step.status})`}`);
  const said = reply.content.trim();
  const shown = said.length > REPLY_CHARS ? `[The start is left out.]\n${said.slice(-REPLY_CHARS)}` : said;
  return [
    { role: 'system', content: GOAL_CHECK_PROMPT },
    { role: 'user', content: `Goal:\n${objective}\n\nThe agent’s last reply:\n${shown || '(it wrote nothing)'}\n\nSteps it took, oldest first:\n${steps.join('\n') || '(none)'}` },
  ];
}

/** Asks the chat's own model whether the reply reached the goal. Not for offline models, which don't get goals. */
export async function askCheck(choice: ModelChoice, turns: ChatTurn[], signal: AbortSignal): Promise<string> {
  if (choice.kind === 'own') return (await generateOwn(choice.provider, choice.model, turns, () => {}, { oneOff: true, signal })).content;
  if (choice.kind === 'cloud') {
    const result = await generateCloud(choice.model.id, turns, { thinking: false, onUpdate: () => {}, signal });
    applyUsage(result);
    return result.content;
  }
  throw new Error('Goals need a cloud model or your own key.');
}

/** The message that sends the agent on. It says it is the goal check, so the chat shows why work went on. */
export const followUp = (objective: string, reason: string): string => `Goal check: not met yet. ${reason}\n\nKeep working toward the goal: ${objective}`;

/**
 * Checks the reply against the chat's goal and says what to do next: `send` the follow-up, or nothing (met, out of
 * rounds, cleared or interrupted meanwhile, or the check failed, each of which the goal's own state now shows).
 */
export async function runCheck(chatId: string, choice: ModelChoice, reply: Message, ask: typeof askCheck = askCheck): Promise<{ send: string } | null> {
  const goal = goals.get(chatId);
  if (!goal || goal.state !== 'on') return null;
  const controller = new AbortController();
  checks.set(chatId, controller);
  put(chatId, { ...goal, state: 'checking' });
  const still = () => !controller.signal.aborted && goals.get(chatId)?.state === 'checking';
  try {
    const verdict = verdictOf(await ask(choice, checkTurns(goal.objective, reply), controller.signal));
    if (!still()) return null;
    if (verdict.met) return put(chatId, { ...goal, state: 'met' }), null;
    if (goal.rounds + 1 >= MAX_ROUNDS) return put(chatId, { ...goal, state: 'paused', note: `Not confirmed after ${MAX_ROUNDS} replies. Still missing: ${verdict.reason}` }), null;
    put(chatId, { ...goal, rounds: goal.rounds + 1, state: 'on', note: verdict.reason });
    return { send: followUp(goal.objective, verdict.reason) };
  } catch {
    if (still()) put(chatId, { ...goal, state: 'paused', note: 'Paused: the check couldn’t run.' });
    return null;
  } finally {
    if (checks.get(chatId) === controller) checks.delete(chatId);
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** This chat's goal, kept current. */
export function useGoal(chatId: string | undefined): Goal | null {
  return useSyncExternalStore(subscribe, () => goalOf(chatId));
}

/** For tests. */
export function resetGoals(): void {
  for (const controller of checks.values()) controller.abort();
  checks.clear();
  goals.clear();
  changed();
}
