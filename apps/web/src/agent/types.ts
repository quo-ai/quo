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
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** The conversation as the server takes it for Code mode. */
export type AgentMessage =
  | { role: 'user'; content: string; /** Written by the person while the reply ran (agent/loop.ts: steer): not the request itself. Never sent. */ added?: true }
  | { role: 'assistant'; content: string; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface StepReply {
  content: string;
  /** What the model thought before it answered, when the provider sends it. Shown, never sent back. */
  reasoning?: string;
  toolCalls: ToolCall[];
  finish: string | null;
  charged: number;
  balance: number | null;
  /** Tokens used, when the provider says (models reached with the user's own key). */
  usage?: { input: number; output: number } | null;
  /** The exact model that answered, when the provider says. */
  model?: string;
}
