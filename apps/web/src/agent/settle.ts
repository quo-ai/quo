import type { Conversation } from '../chat/types';
import type { AgentStep } from './types';

/**
 * Steps still marked running once their reply is over (stopped, failed, or the app closed during it) ran no further: they
 * show as stopped, with no clock, never as work going on.
 */
export function settleSteps(steps: AgentStep[] | undefined, status: 'stopped' | 'failed' = 'stopped'): AgentStep[] | undefined {
  if (!steps?.some(step => step.status === 'running')) return steps;
  return steps.map(step => (step.status === 'running' ? { ...step, status } : step));
}

const unsettled = (steps: AgentStep[] | undefined) => Boolean(steps?.some(step => step.status === 'running'));

/**
 * Chats as they were saved. Nothing is running when the app starts, so a reply it closed during (or that was saved part
 * way) is over: its running steps are stopped and the reply says it was stopped.
 */
export function settleInterrupted(conversations: Conversation[]): Conversation[] {
  return conversations.map(conversation =>
    conversation.messages.some(message => unsettled(message.steps))
      ? { ...conversation, messages: conversation.messages.map(message => (unsettled(message.steps) ? { ...message, steps: settleSteps(message.steps), stopped: true } : message)) }
      : conversation,
  );
}
