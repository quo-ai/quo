import type { AgentDeps } from '../loop';
import type { AgentMessage, StepReply, ToolResult } from '../types';

// Shared by the tests of the agent loop: a model that says what it's told to, and tools that say it worked.

export const reply = (patch: Partial<StepReply> = {}): StepReply => ({ content: '', toolCalls: [], finish: 'stop', charged: 0.5, balance: 20, ...patch });
export const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) });
export const user: AgentMessage[] = [{ role: 'user', content: 'Fix the bug' }];

/** A model that says what it's told to, one reply per question, remembering what it was asked. */
export function script(replies: StepReply[], tools: Record<string, ToolResult | ((args: Record<string, unknown>) => ToolResult)> = {}) {
  const asked: AgentMessage[][] = [];
  const ran: { name: string; args: Record<string, unknown> }[] = [];
  const updates: { steps: { title: string; status: string; text?: string; reasoning?: string }[]; text: string; reasoning: string }[] = [];
  const controller = new AbortController();
  const deps: AgentDeps = {
    signal: controller.signal,
    askModel: async (messages, onText) => {
      asked.push(messages);
      const next = replies[asked.length - 1] ?? reply();
      if (next.content || next.reasoning) onText(next.content, next.reasoning);
      return next;
    },
    runTool: async (name, args) => {
      ran.push({ name, args });
      const result = tools[name] ?? { ok: true, text: `${name} done`, display: { kind: 'list', entries: 3 } };
      return typeof result === 'function' ? result(args) : result;
    },
    onUpdate: state => updates.push(state),
  };
  return { deps, asked, ran, updates, controller };
}
