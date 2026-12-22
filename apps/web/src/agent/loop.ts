import { addSource, pickSources, type WebSource } from '../../shared/webSources';
import { describeDone, describeRunning } from './describe';
import { READ_ONLY_TOOLS } from '../../shared/agentTools';
import { fileLists, KEEP, previousReport, originalGoal, splitForSummary, TRANSCRIPT_CHARS, transcriptOf, withSummary } from './summarize';
import { isPassing, pause, RETRY_WAITS_MS, whyWaiting } from './retry';
import { messageChars, type AgentMessage, type AgentStep, type StepReply, type ToolCall, type ToolResult } from './types';

/**
 * The coding agent's loop: ask the model what to do, do it with the desktop app's
 * tools, tell the model what happened, and go round again until it has nothing
 * more to do. Everything outside this file (the server, the tools, the screen) is
 * handed in, so the loop is tested with stand-ins for all three.
 */

export const MAX_STEPS = 40;
/** Tools that only look, so several in one reply can run at once. The task tool's helpers may too, except one that changes things. */
const PARALLEL_TOOLS = new Set<string>(READ_ONLY_TOOLS);
/** Past this many characters of conversation, the oldest tool output is dropped from what's sent. */
export const CONTEXT_CHARS = 450_000;
// A model that keeps making the same call, or keeps failing, isn't getting anywhere. Small models especially can loop.
const REPEATS_ALLOWED = 2;
const FAILURES_ALLOWED = 5;
const REPEATED = 'You have already made this exact call twice with the same result. Do not repeat it. Use what you have, try something different, or tell the user what is blocking you.';
const ALWAYS_KEEP = 1; // the newest tool result is what the model is about to read; it is never dropped
const LEFT_OUT_START = '[Earlier output left out';
/**
 * Said with the last request of a reply that Quo is about to end: tools don't run any more, and what the model writes is
 * the reply. Without it the work since the person's message was lost: later turns, and the agent that asked a helper,
 * only ever see the words of a reply (OpenCode asks the same way).
 */
const LAST_STEP = {
  steps: '[This is your last step: the step limit is reached. Tools do not run now. Write your answer: what you did and found, what is left, and what to do next.]',
  errors: '[Several calls in a row failed, so this is your last step. Tools do not run now. Write your answer: what you did and found, what fails and why, and what to try next.]',
};
/** Old results are left out in groups this size, so the same ones stay out for the next few steps (see trimToolOutput). */
export const TRIM_RESULTS_STEP = 4;

export interface AgentDeps {
  /** One request to the model. `onText` gets its words (and its thinking, when the provider sends it) as they arrive. */
  askModel: (messages: AgentMessage[], onText: (text: string, reasoning?: string) => void) => Promise<StepReply>;
  /** Runs a tool in the desktop app. `show`: more to show in its step while it works (a helper: what it does now). */
  runTool: (name: string, args: Record<string, unknown>, show?: (more: Partial<AgentStep>) => void) => Promise<ToolResult>;
  /** Whether this call has to wait for the ones before it and hold back the ones after it, though its tool may run beside others (a helper that changes things). */
  alone?: (name: string, args: Record<string, unknown>) => boolean;
  /**
   * Called whenever there's something new to show: the steps so far, and what the model is writing (and thinking) now.
   * When it calls tools, what it wrote and thought moves into the first new step, so it stays in place, in order.
   */
  onUpdate: (state: { steps: AgentStep[]; text: string; reasoning: string }) => void;
  signal: AbortSignal;
  maxSteps?: number;
  /**
   * The first round whose request is tried again when it fails for a passing reason (agent/retry.ts). 1 unless told
   * otherwise: before the first step nothing is lost, and the chat handles the failure at once (its Retry, the offline
   * model). A helper tries from its first request: the reply it is part of has work to lose.
   */
  retryFrom?: number;
  /** For tests. */
  retryWaits?: number[];
  /** Gets the conversation itself, which grows as the work goes: a helper is asked more later, or fails part way (agent/subagent.ts). */
  onMessages?: (messages: AgentMessage[]) => void;
  /**
   * Writes the given steps up as a short report (a plain request to the model with no tools). When it is given, a long
   * conversation is summarised before old output is dropped. A failure is not an error: the old output is dropped instead.
   */
  summarize?: (transcript: string) => Promise<string>;
  /** How much conversation to send before old tool output is dropped, for a model with a smaller window. */
  contextChars?: number;
  /**
   * Words the person queued while the reply runs (chat/queue.ts), taken at each step: they reach the model as the
   * person's message as soon as the tools running now have finished, inside this reply, as Claude Code and pi do.
   */
  steer?: () => string | null;
  /**
   * The model's window in tokens, when it is known (the person's own keys, Claude Agent). The conversation may then fill
   * it, less WINDOW_RESERVE, counted with the provider's own figures once it has given one (see windowChars); this takes
   * the place of contextChars.
   */
  contextTokens?: number;
  /** How many tokens the conversation is about to take (counted by the provider after a reply, when it says; otherwise estimated). */
  onContext?: (tokens: number, exact: boolean) => void;
  /**
   * The most messages one request may carry, where the route has a cap (Quo's server, Claude Agent). Near it, the work is
   * written up as when the conversation grows long; the oldest of the earlier chat is dropped (see fitMessageCount).
   */
  maxMessages?: number;
}

export interface AgentOutcome {
  steps: AgentStep[];
  /** The model's final answer. */
  text: string;
  /** The answer stopped at the model's output limit, and carrying on (CONTINUES_ALLOWED times) didn't finish it. */
  cut?: boolean;
  /** What it thought before the final answer, when the provider sends it. */
  reasoning: string;
  charged: number;
  balance: number | null;
  /** Tokens used over the whole turn, when the provider says (the user's own key). */
  usage: { input: number; output: number } | null;
  /** The exact model that answered last, when the provider says. */
  model?: string;
  stopped: boolean;
  /** Quo ended the reply before the model did: the step limit, calls that kept failing, or a conversation too long to send. */
  limited: boolean;
  /** Which of those it was. */
  ended?: 'steps' | 'errors' | 'length';
  /** For the person, under the answer, when Quo ended the reply: why, and what they can do. */
  note?: string;
  /** Web pages the reply drew on (see pickSources). */
  sources: WebSource[];
}

/** What a dropped result was the answer to, in a few words: "read_file {"path":"src/app.ts"}". */
function describeCall(messages: AgentMessage[], id: string): string {
  for (const m of messages) {
    const call = m.role === 'assistant' ? m.tool_calls?.find(c => c.id === id) : undefined;
    if (call) {
      const args = call.function.arguments.replace(/\s+/g, ' ');
      return `${call.function.name} ${args.length > 100 ? `${args.slice(0, 100)}…` : args}`.trim();
    }
  }
  return '';
}

/**
 * Drops the oldest tool output first (keeping the calls) once the conversation is long, so it keeps fitting. Newer output
 * survives as long as it fits. A dropped result says which call it was, so the model still knows what it has already looked at.
 *
 * As many as needed are left out, rounded up to TRIM_RESULTS_STEP: the engine reuses the cached start of the prompt, and
 * leaving out one more result on every step changed that start each time, so most of the session was read again per step.
 */
export function trimToolOutput(messages: AgentMessage[], limit = CONTEXT_CHARS): AgentMessage[] {
  const total = messages.reduce((sum, m) => sum + messageChars(m), 0);
  if (total <= limit) return messages;
  const results = messages.map((m, index) => (m.role === 'tool' ? index : -1)).filter(index => index >= 0);
  const droppable = results.slice(0, Math.max(0, results.length - ALWAYS_KEEP));
  const notes = new Map<number, string>();
  for (const index of droppable) {
    const m = messages[index];
    if (m.role !== 'tool' || m.content.startsWith(LEFT_OUT_START)) continue;
    const call = describeCall(messages, m.tool_call_id);
    notes.set(index, `${LEFT_OUT_START} to save space${call ? ` (${call})` : ''}. Run it again if you need it.]`);
  }
  let left = total;
  let count = 0;
  for (const index of droppable) {
    if (left <= limit) break;
    const note = notes.get(index);
    if (note) left -= Math.max(0, messageChars(messages[index]) - note.length);
    count++;
  }
  const out = new Set(droppable.slice(0, Math.min(droppable.length, Math.ceil(count / TRIM_RESULTS_STEP) * TRIM_RESULTS_STEP)));
  return messages.map((m, index) => {
    const note = notes.get(index);
    return out.has(index) && note && m.role === 'tool' ? { role: 'tool', tool_call_id: m.tool_call_id, content: note } : m; // its picture goes with it
  });
}

/** How many files the agent changed (created, edited or replaced) in these steps. */
export function countChanges(steps: AgentStep[]): number {
  return steps.reduce((count, step) => count + ((step.tool === 'edit_file' || step.tool === 'write_file') && step.status === 'done' ? 1 : step.changes ?? 0), 0);
}

/** Where the person's last message is: the work of this reply comes after it. */
function lastUserIndex(messages: AgentMessage[]): number {
  let at = messages.length - 1;
  while (at > 0 && !isRequest(messages[at])) at--;
  return Math.max(0, at);
}

/** The person's request: their message, not words they added while the reply ran (which belong to the reply's work). */
export const isRequest = (message: AgentMessage): boolean => message.role === 'user' && !message.added;
/** What is sent: the mark on added words is Quo's own, not the provider's. */
const wire = (message: AgentMessage): AgentMessage => (message.role === 'user' && message.added ? { role: 'user', content: message.content } : message);

/** The earlier chat is dropped this many messages at a time, as in a chat (TRIM_STEP in chat/context.ts), so the start stays cached. */
const DROP_STEP = 8;

/**
 * The conversation with the oldest of the earlier chat left out, so it carries at most `max` messages. The person's last
 * message and the work since then always stay (the work is written up instead: condense); a new start is always one of
 * the person's messages.
 */
export function fitMessageCount(messages: AgentMessage[], max: number): AgentMessage[] {
  if (messages.length <= max) return messages;
  const last = lastUserIndex(messages);
  let cut = Math.min(last, Math.ceil((messages.length - max) / DROP_STEP) * DROP_STEP);
  while (cut < last && messages[cut].role !== 'user') cut++;
  return messages.slice(cut);
}

/** About how many tokens a conversation takes (3.5 characters to a token, the same rough count as the rest of the app). */
export function estimateTokens(messages: AgentMessage[]): number {
  const chars = messages.reduce((sum, m) => sum + messageChars(m) + (m.role === 'assistant' ? (m.tool_calls ?? []).reduce((total, call) => total + call.function.name.length, 0) : 0), 0);
  return Math.ceil(chars / 3.5) + 6 * messages.length;
}

/** Tool arguments as an object, or null if the model sent something that isn't one. */
export function parseArguments(raw: string): Record<string, unknown> | null {
  try {
    const value = raw.trim() ? JSON.parse(raw) : {};
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const SUMMARY_AT = 0.8; // of the window
const SUMMARY_RETRY_ROUNDS = 4;
/** Of the window: the most kept word for word beside a report (up to KEEP), and the record a report is written from. */
const KEEP_SHARE = 0.1;
const TRANSCRIPT_SHARE = 0.25;
const TRANSCRIPT_MAX = 400_000;
/** After the provider said a request was too long, the next aims at this share of what was sent (OpenCode shrinks the same way). */
const SHRINK = 0.7;

/** A provider's or Quo's own answer that the conversation no longer fits the model. */
export function isTooLong(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (code === 'too_long' || code === 'context_full' || code === 'context_length_exceeded') return true;
  return typeof message === 'string' && /too long|context length|context window|maximum context|context_length|exceeds? the (?:model'?s? )?(?:context|maximum)|too many tokens|n_ctx/i.test(message);
}
/** Room kept free in a known window: the system prompt, the tool list and the reply. */
export const WINDOW_RESERVE = 16_000;
/** Characters to a token until the provider has counted (code and JSON run about 3), and the range a count may set. */
const CHARS_PER_TOKEN = 3;
const RATIO_RANGE = [2.5, 4.5] as const;

/** Below this much conversation a count says more about the system prompt and tools than about the conversation. */
const MEASURE_FROM = 20_000;

/** How many characters of conversation fit in a known window: its tokens, less the reserve, at the conversation's own characters to a token. */
export function windowChars(contextTokens: number, ratio = CHARS_PER_TOKEN): number {
  return Math.max(20_000, Math.round((contextTokens - WINDOW_RESERVE) * ratio));
}

/** A reply that stops at the model's output limit carries on this many times, as Claude Code does, before the person is told. */
const CONTINUES_ALLOWED = 2;
const CARRY_ON = '[Your reply stopped at the output limit. Carry on from exactly where it stopped. Do not repeat what you wrote.]';
const CUT_CALL = 'Your reply stopped at the output limit before this call was complete, so it did not run. Make the call smaller: write a long file in parts (write the start, then add the rest with edits), or change less at a time.';

/** Characters to a token, from what was sent and the provider's count of it, kept in a sensible range. */
export const measuredRatio = (chars: number, tokens: number): number => Math.min(RATIO_RANGE[1], Math.max(RATIO_RANGE[0], chars / tokens));

const sizeOf = (messages: AgentMessage[]) => messages.reduce((sum, m) => sum + messageChars(m), 0);

/**
 * The conversation with its middle written up, when it is long enough to need it (or `force`d: the provider said it was
 * too long); null when it isn't (yet); 'failed' when the report failed. The newest steps kept word for word and the
 * record the report is written from both grow with the window, within limits.
 */
async function condense(messages: AgentMessage[], deps: AgentDeps, limit: number, steps: AgentStep[], show: () => void, force = false): Promise<AgentMessage[] | 'failed' | null> {
  // Counted from the person's last message: the earlier chat isn't what a report would shorten (fitMessageCount drops it).
  const manyMessages = deps.maxMessages !== undefined && messages.length - lastUserIndex(messages) >= deps.maxMessages * SUMMARY_AT;
  if (!force && sizeOf(messages) < limit * SUMMARY_AT && !manyMessages) return null;
  // Refused as too long, the conversation is what didn't fit: what's kept is measured against it, not the window.
  const keep = { chars: Math.min(KEEP.chars, Math.round((force ? Math.min(limit, sizeOf(messages)) : limit) * KEEP_SHARE)), messages: deps.maxMessages ? Math.min(KEEP.messages, Math.floor(deps.maxMessages * KEEP_SHARE * 2)) : KEEP.messages };
  const split = splitForSummary(messages, keep);
  const user = split ? messages[split.userIndex] : null;
  if (!split || !user || user.role !== 'user') return null;
  const previous = previousReport(user.content);
  const budget = Math.min(TRANSCRIPT_MAX, Math.max(TRANSCRIPT_CHARS, Math.round(limit * TRANSCRIPT_SHARE)));
  const step: AgentStep = { id: `summary-${steps.length}`, tool: 'summary', status: 'running', title: 'Summarising the earlier work to save space…', startedAt: Date.now() };
  steps.push(step);
  show();
  try {
    const report = (await deps.summarize!(transcriptOf(originalGoal(user.content), previous, split.middle, budget))).trim();
    if (!report) throw new Error('empty');
    step.status = 'done';
    step.title = `Summarised ${split.middle.length} earlier messages to save space`;
    const files = fileLists(split.middle, previous);
    step.detail = { kind: 'note', body: [report, files].filter(Boolean).join('\n\n') };
    show();
    return withSummary(messages, split, report, files);
  } catch {
    if (deps.signal.aborted) throw new Error('aborted');
    step.status = 'failed';
    step.title = 'Couldn’t summarise the earlier work; dropping old output instead';
    show();
    return 'failed';
  }
}

/** Whether a message is Quo's own word that tools have stopped: it holds for that reply only, not when a helper is asked more. */
export const isLastStep = (message: AgentMessage): boolean => message.role === 'user' && Object.values(LAST_STEP).includes(message.content);

/** A reply that Quo ended, with what the person is told about it. */
function endedBy(ended: NonNullable<AgentOutcome['ended']>, steps = 0): Pick<AgentOutcome, 'limited' | 'ended' | 'note'> {
  const note = ended === 'steps' ? `I stopped after ${steps} steps, the most for one reply. If something is left, tell me to carry on.`
    : ended === 'errors' ? 'I kept running into errors, so I stopped. Tell me how you’d like to go on, or try a more capable model.'
      : 'This reply got too long to send in one piece, so I stopped. Tell me to carry on.';
  return { limited: true, ended, note };
}

/** A tool that throws is a tool that failed: the model is told, and the reply (and what runs beside it) goes on. */
const runSafely = (deps: AgentDeps, name: string, args: Record<string, unknown>, show: (more: Partial<AgentStep>) => void): Promise<ToolResult> =>
  (async () => deps.runTool(name, args, show))().catch((error: unknown) => {
    if (!deps.signal.aborted) console.error(`[agent] ${name}`, error);
    return { ok: false, text: deps.signal.aborted ? 'Stopped by the user.' : `That didn’t work${error instanceof Error && error.message ? `: ${error.message.slice(0, 200)}` : '.'}`, display: { kind: 'error' } };
  });

/** Runs one turn of the agent on top of the conversation so far (which ends with the user's message). */
export async function runAgent(history: AgentMessage[], deps: AgentDeps): Promise<AgentOutcome> {
  const maxSteps = deps.maxSteps ?? MAX_STEPS;
  const messages = [...history];
  deps.onMessages?.(messages);
  const steps: AgentStep[] = [];
  const outcome: AgentOutcome = { steps, text: '', reasoning: '', charged: 0, balance: null, usage: null, stopped: false, limited: false, sources: [] };
  // Pages the model read and results its searches found, for the sources under the reply.
  const read: WebSource[] = [];
  const found: WebSource[] = [];
  const show = (text = '', reasoning = '') => deps.onUpdate({ steps: steps.map(step => ({ ...step })), text, reasoning });
  // A step shows how its tool ended as soon as it has, though the model reads the results in the order it asked.
  const settle = (name: string, step: AgentStep, args: Record<string, unknown> | null, result: ToolResult) => {
    Object.assign(step, describeDone(name, args ?? {}, result));
    if (deps.signal.aborted) step.status = 'stopped';
    show();
  };
  let previous = '';
  let nextSummary = 0;
  let repeats = 0;
  let failures = 0;
  // What the model wrote before its reply was cut at the output limit, and how often it has carried on from there.
  let carried = '';
  let continues = 0;
  // Set when the next request is the last one: why.
  let closing: keyof typeof LAST_STEP | null = null;
  const waits = deps.retryWaits ?? RETRY_WAITS_MS;
  // How much conversation fits: the model's own window when it is known, measured as the provider counts; otherwise a set size.
  let ratio = CHARS_PER_TOKEN;
  // The tokens that aren't the conversation (system prompt, tools), from the first count: left out of the ratio.
  let fixed: number | null = null;
  const limit = () => (deps.contextTokens ? windowChars(deps.contextTokens, ratio) : deps.contextChars ?? CONTEXT_CHARS);

  for (let round = 0; ; round++) {
    if (deps.signal.aborted) return { ...outcome, stopped: true };
    if (round >= maxSteps) return { ...outcome, ...endedBy('steps', maxSteps) };

    // Words the person queued while the tools ran: theirs to read now, inside this reply, shown where they came in.
    const added = round > 0 ? deps.steer?.() : null;
    if (added) {
      messages.push({ role: 'user', content: added, added: true });
      steps.push({ id: `you-${steps.length}`, tool: 'user', title: 'You', status: 'done', text: added, startedAt: Date.now() });
      show();
    }
    if (!closing && round > 0 && round === maxSteps - 1) closing = 'steps';
    if (closing) messages.push({ role: 'user', content: LAST_STEP[closing], added: true });
    let reply: StepReply | null = null;
    let sentChars = 0;
    // A provider that says the request was too long (the count was off, or a window is smaller than listed) gets one more
    // try, after the work is written up, or, failing that, with less old output: as pi, OpenCode and Claude Code do.
    let shrink = false;
    let tries = 0;
    while (!reply) {
      try {
        if (deps.summarize && (round >= nextSummary || shrink)) {
          // Checked every step, as one big read can fill the window; only a report that failed waits a few steps to try again.
          const compacted = await condense(messages, deps, limit(), steps, show, shrink);
          if (compacted === 'failed') nextSummary = round + SUMMARY_RETRY_ROUNDS;
          else if (compacted) messages.splice(0, messages.length, ...compacted);
        }
        const fitted = deps.maxMessages ? fitMessageCount(messages, deps.maxMessages) : messages;
        // Only when the work couldn't be written up: stop and say so, rather than send what the route refuses.
        if (deps.maxMessages && fitted.length > deps.maxMessages) return { ...outcome, ...endedBy('length') };
        const sent = trimToolOutput(fitted, shrink ? Math.min(limit(), Math.round(sentChars * SHRINK)) : limit());
        sentChars = sizeOf(sent);
        deps.onContext?.(estimateTokens(sent), false);
        reply = await deps.askModel(sent.map(wire), (text, reasoning) => show(carried + text, reasoning));
      } catch (error) {
        if (deps.signal.aborted) return { ...outcome, stopped: true };
        if (isTooLong(error)) {
          if (shrink) throw error;
          // What was sent didn't fit: measure from it from now on.
          shrink = true;
          ratio = Math.min(ratio, measuredRatio(sentChars * SHRINK, Math.max(1, (deps.contextTokens ?? 0) - WINDOW_RESERVE)));
          continue;
        }
        if (round < (deps.retryFrom ?? 1) || tries >= waits.length || !isPassing(error)) throw error;
        const wait = waits[tries++];
        // Shown only while it waits: once the request works, the hitch is nothing the person needs to read about.
        steps.push({ id: `retry-${round}-${tries}`, tool: 'retry', status: 'running', title: `${whyWaiting(error)} Trying again in ${Math.round(wait / 1000)}s…`, startedAt: Date.now() });
        show(carried);
        await pause(wait, deps.signal);
        steps.pop();
        if (deps.signal.aborted) return { ...outcome, stopped: true };
        show(carried);
      }
    }
    outcome.charged = Math.round((outcome.charged + reply.charged) * 100) / 100;
    outcome.balance = reply.balance ?? outcome.balance;
    if (reply.usage?.input) deps.onContext?.(reply.usage.input + reply.usage.output, true);
    if (reply.usage?.input && sentChars) {
      fixed ??= Math.max(0, reply.usage.input - sentChars / CHARS_PER_TOKEN);
      if (sentChars >= MEASURE_FROM) ratio = measuredRatio(sentChars, Math.max(1, reply.usage.input - fixed));
    }
    if (reply.usage) outcome.usage = { input: (outcome.usage?.input ?? 0) + reply.usage.input, output: (outcome.usage?.output ?? 0) + reply.usage.output };
    if (reply.model) outcome.model = reply.model;
    const thought = reply.reasoning?.trim() ?? '';
    // With what it wrote before a cut: the person sees one answer, and the first step after it keeps all of it.
    const said = carried + reply.content;
    if (deps.signal.aborted) return { ...outcome, stopped: true, text: said, reasoning: thought };
    if (closing) {
      show(said, thought);
      return { ...outcome, ...endedBy(closing, maxSteps), text: said.trim(), reasoning: thought, sources: pickSources(read, found, said) };
    }

    if (reply.toolCalls.length === 0) {
      if (reply.cut && reply.content.trim() && continues < CONTINUES_ALLOWED) {
        continues++;
        carried = said;
        messages.push({ role: 'assistant', content: reply.content }, { role: 'user', content: CARRY_ON, added: true });
        continue;
      }
      show(said, thought);
      return { ...outcome, text: said, reasoning: thought, sources: pickSources(read, found, said), ...(reply.cut ? { cut: true } : {}) };
    }
    carried = '';

    // The echo of what the model asked for must carry valid JSON arguments, or the next request is refused.
    const calls: ToolCall[] = reply.toolCalls.map(call => ({ ...call, arguments: parseArguments(call.arguments) ? call.arguments || '{}' : '{}' }));
    messages.push({ role: 'assistant', content: reply.content, tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) });

    // Reading tools that come together in one reply start together and are answered in order; anything that changes
    // something waits for the reads before it to finish (an edit needs the read that came first).
    const pending: { call: (typeof reply.toolCalls)[number]; step: AgentStep; args: Record<string, unknown>; promise: Promise<ToolResult> }[] = [];
    const record = (call: (typeof reply.toolCalls)[number], step: AgentStep, args: Record<string, unknown> | null, result: ToolResult) => {
      // A change or command the person declined is their choice, not the model failing.
      failures = result.ok || result.display?.denied ? 0 : failures + 1;
      if (step.status === 'running') settle(call.name, step, args, result);
      if (result.ok && result.display?.kind === 'fetch') addSource(read, result.display.url, result.display.title);
      // The pages a helper read for its report are this reply's sources too.
      if (result.display?.kind === 'task' && Array.isArray(result.display.sources)) for (const source of result.display.sources as WebSource[]) addSource(read, source?.url, source?.title);
      if (result.ok && result.display?.kind === 'web_search' && Array.isArray(result.display.results)) for (const r of result.display.results as { url?: unknown; title?: unknown }[]) addSource(found, r?.url, r?.title);
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.text, ...(result.image ? { images: [result.image] } : {}) });
    };
    const flush = async (): Promise<boolean> => {
      for (const item of pending.splice(0)) record(item.call, item.step, item.args, await item.promise);
      return deps.signal.aborted;
    };

    for (const [index, call] of reply.toolCalls.entries()) {
      const args = parseArguments(call.arguments);
      const step: AgentStep = { id: call.id, tool: call.name, status: 'running', title: describeRunning(call.name, args ?? {}), startedAt: Date.now(), ...(index === 0 && thought ? { reasoning: thought } : {}), ...(index === 0 && said.trim() ? { text: said.trim() } : {}) };
      steps.push(step);
      show();
      const sameAsBefore = args !== null && `${call.name} ${JSON.stringify(args)}` === previous;
      // Looking at a background command again and again is how you wait for it, not a loop.
      repeats = sameAsBefore && call.name !== 'command_output' ? repeats + 1 : 0;
      if (args !== null) previous = `${call.name} ${JSON.stringify(args)}`;
      const refused: ToolResult | null = args === null
        ? { ok: false, text: reply.cut ? CUT_CALL : 'The arguments weren’t valid JSON. Send them again as a JSON object.' }
        : deps.signal.aborted ? { ok: false, text: 'Stopped by the user.', display: { kind: 'error' } }
          : repeats >= REPEATS_ALLOWED ? { ok: false, text: REPEATED, display: { kind: 'error' } } : null;
      const more = (patch: Partial<AgentStep>) => {
        Object.assign(step, patch);
        show();
      };
      // Helpers that change things run one at a time (two could edit the same file); the others run alongside.
      if (args !== null && !refused && (PARALLEL_TOOLS.has(call.name) || call.name === 'task') && !deps.alone?.(call.name, args)) {
        pending.push({ call, step, args, promise: runSafely(deps, call.name, args, more).then(result => (settle(call.name, step, args, result), result)) });
        continue;
      }
      if (await flush()) {
        step.status = 'stopped';
        show();
        return { ...outcome, stopped: true };
      }
      record(call, step, args, refused ?? await runSafely(deps, call.name, args as Record<string, unknown>, more));
      if (deps.signal.aborted) return { ...outcome, stopped: true };
    }
    if (await flush()) return { ...outcome, stopped: true };
    if (failures >= FAILURES_ALLOWED) closing = 'errors';
  }
}
