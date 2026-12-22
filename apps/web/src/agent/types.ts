import type { HelperKind } from '../../shared/agentTools';
import { IMAGE_TOKENS } from '../../shared/content';

/** A helper's work as the chat shows it, in the step of the task tool that started it (agent/subagent.ts). */
export interface HelperView {
  /** "h1": what the agent calls it. */
  id: string;
  kind: HelperKind;
  /** The job as the agent wrote it, so the person can see what was handed over. */
  asked: string;
  /** What it did, a line each (the newest, when there are many), and how many steps it took in all. */
  did: string[];
  count: number;
  report?: string;
  /** Why it stopped before it was done, when its requests failed. */
  failure?: string;
  /** The model it ran on and where, when that isn't the chat's: "Gemini Helium in Quo’s cloud". */
  model?: string;
  seconds?: number;
  /** While it runs: what stops this helper alone (stopHelper). */
  run?: string;
  /** Not started yet: as many helpers as may run at once are running (HELPERS_AT_ONCE). */
  waiting?: true;
}

/** Whose call a tool call is (desktop agent/caller.js): the agent in one reply, or a helper, which the app then holds to its kind. */
export interface ToolCaller {
  id: string;
  helper?: HelperKind;
}

/** One thing the coding agent did (or is doing) during a reply, as the chat shows it. */
export interface AgentStep {
  id: string;
  tool: string;
  /** What happened, in a line: "Read src/app.ts (lines 1-80)". */
  title: string;
  status: 'running' | 'done' | 'failed' | 'declined' | 'stopped';
  /** What the model said just before doing this: shown in full, in order, as the reply goes. */
  text?: string;
  /** What the model thought just before doing this (when the provider sends it): one line that opens to the rest. */
  reasoning?: string;
  /** More to show when the step is opened: a diff, a command's output, the plan, or a note (the summary of earlier work). */
  detail?: { kind: 'diff' | 'output' | 'plan' | 'note'; body: string };
  /** Files a helper changed (the task tool, kind "change"), so Undo takes them back with the rest of the reply. */
  changes?: number;
  /** A helper's work (the task tool). */
  helper?: HelperView;
  /** When it started (ms), so its clock counts from then, however often the chat is drawn again. */
  startedAt?: number;
}

/** What a tool gave back (apps/desktop/src/agent/session.js). */
export interface ToolResult {
  ok: boolean;
  /** What the model is told. */
  text: string;
  /** A little structure for the chat view. */
  display?: Record<string, unknown> & { kind?: string };
  /** A picture the tool looked at (read_file on an image), as a data address: only for a model that can see it (agent/toolImages.ts). */
  image?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** The conversation as the server takes it for Code mode. */
export type AgentMessage =
  | {
      role: 'user';
      content: string;
      /** Written by the person while the reply ran (agent/loop.ts: steer): not the request itself. Never sent. */
      added?: true;
      /** Images the person attached, as data addresses (agent/history.ts): only for models that take them in Code mode. */
      images?: string[];
    }
  | { role: 'assistant'; content: string; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string; /** Pictures the tool looked at, for models that can see them. */ images?: string[] };

export interface StepReply {
  content: string;
  /** What the model thought before it answered, when the provider sends it. Shown, never sent back. */
  reasoning?: string;
  toolCalls: ToolCall[];
  finish: string | null;
  /** The reply stopped at the model's output limit (also in the middle of a tool call): the loop carries on from there. */
  cut?: boolean;
  charged: number;
  balance: number | null;
  /** Tokens used, when the provider says (models reached with the user's own key). */
  usage?: { input: number; output: number } | null;
  /** The exact model that answered, when the provider says. */
  model?: string;
}

/** What one attached image counts for when the conversation is measured: its usual cost in tokens, as characters. */
export const IMAGE_CHARS = IMAGE_TOKENS * 3.5;

/** A message's size in characters: its words, its tool calls and its images. */
export const messageChars = (m: AgentMessage): number =>
  m.content.length +
  (m.role === 'assistant' ? (m.tool_calls ?? []).reduce((sum, call) => sum + call.function.arguments.length, 0) : 0) +
  (m.role === 'assistant' ? 0 : (m.images?.length ?? 0) * IMAGE_CHARS);
