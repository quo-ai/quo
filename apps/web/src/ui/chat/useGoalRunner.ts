import { useEffect, useRef } from 'react';
import { afterReply, clearGoal, goalOf, pauseGoal, resumeGoal, runCheck, useGoal, type Goal } from '../../agent/goal';
import type { Conversation } from '../../chat/types';
import type { ModelChoice } from '../../models';
import { toast } from '../Toasts';

interface GoalRunnerInput {
  conversation: Conversation | null | undefined;
  choice: ModelChoice | null;
  busy: boolean;
  /** The last reply ended in a failure. */
  failed: boolean;
  /** Messages of the person's own waiting to go out (they go first). */
  queued: number;
  send: (text: string) => void;
}

/**
 * Keeps a chat working toward its goal (agent/goal.ts): when a reply ends, the goal is checked, and if it isn't met the
 * follow-up goes out as the next message. Only in the chat that is on screen: a check that comes back after the person
 * moved to another chat pauses the goal instead of sending into a chat they aren't looking at.
 */
export function useGoalRunner({ conversation, choice, busy, failed, queued, send }: GoalRunnerInput): { goal: Goal | null; clear: () => void; resume: () => void } {
  const goal = useGoal(conversation?.id);
  const latest = useRef({ send, shown: conversation?.id });
  latest.current = { send, shown: conversation?.id };

  const check = (chat: Conversation, model: ModelChoice) => {
    const reply = chat.messages.at(-1);
    const next = afterReply({ goal: goalOf(chat.id), reply, failed, queued });
    if (next === 'nothing') return;
    if (next !== 'check') return pauseGoal(chat.id, next.pause);
    void runCheck(chat.id, model, reply!).then(result => {
      if (goalOf(chat.id)?.state === 'met') toast('Goal met.');
      if (!result) return;
      if (latest.current.shown === chat.id) latest.current.send(result.send);
      else pauseGoal(chat.id, 'Paused: you moved to another chat. Press Resume to go on.');
    });
  };

  // A reply has just ended in this chat.
  const was = useRef(busy);
  useEffect(() => {
    const ended = was.current && !busy;
    was.current = busy;
    if (ended && conversation && choice) check(conversation, choice);
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    goal,
    clear: () => conversation && clearGoal(conversation.id),
    resume: () => {
      if (!conversation || !choice || busy) return;
      resumeGoal(conversation.id);
      check(conversation, choice);
    },
  };
}
