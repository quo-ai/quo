import { CHANGE_HELPER_TOOLS, READ_ONLY_TOOLS } from '../../shared/agentTools';
import { countChanges, runAgent, type AgentDeps } from './loop';
import type { StepReply, ToolResult } from './types';

/**
 * The task tool: a helper that works on its own and reports back, so the main conversation doesn't fill up with the
 * dozens of steps a broad job takes. It is a second run of the same loop, starting with none of the main conversation,
 * never able to start helpers of its own, and of one of two kinds:
 *   look (the default): only the reading tools (the server also hands it only those, whatever the app asks); several run
 *     at once;
 *   change: the reading tools, editing and commands (CHANGE_HELPER_TOOLS, of those the session has: none in plan mode),
 *     through the same session, so every edit and command is approved as the main agent's are, at the same level; never
 *     commits, pushes, the web or tool servers; one at a time.
 * What comes back is its final report, as plain text; the chat also shows what it did, step by step.
 */

export const TASK_TOOL = 'task';
export const SUBAGENT_STEPS = 15;
/** A change takes more steps than a question: read, edit, check, fix. */
export const CHANGE_STEPS = 30;
const MAX_PROMPT = 4000;
const MAX_REPORT = 6000;

export interface SubagentDeps {
  /** One request to the model as the helper (read-only role). */
  askModel: AgentDeps['askModel'];
  /** Runs one of the desktop app's reading tools. */
  runTool: AgentDeps['runTool'];
  signal: AbortSignal;
  contextChars?: number;
  /** Told what the helper's steps cost, so the turn's total includes them. */
  onCost?: (charged: number) => void;
  /** The tools it may use: the reading tools for a looking helper (the default); CHANGE_HELPER_TOOLS of the session's for a changing one. */
  tools?: string[];
  /** What it has done so far, for its step in the chat. */
  onProgress?: (done: string[]) => void;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * Helpers asked for in the same step run at once (agent/loop.ts), as Claude Code, opencode and Codex run theirs; at most
 * this many at a time across the app, and the rest wait their turn, so a model asking for ten doesn't start ten.
 */
export const HELPERS_AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= HELPERS_AT_ONCE) await new Promise<void>(resolve => waiting.push(resolve));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export async function runSubagent(args: Record<string, unknown>, deps: SubagentDeps): Promise<ToolResult> {
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  const job = args.kind === 'change' ? 'change' : 'look';
  // Whatever the caller hands in, a looking helper only reads, and no helper gets anything beyond CHANGE_HELPER_TOOLS.
  const allowed = job === 'look' ? READ_ONLY_TOOLS : (deps.tools ?? READ_ONLY_TOOLS).filter(name => CHANGE_HELPER_TOOLS.includes(name));
  const description = clip((typeof args.description === 'string' ? args.description : '').replace(/\s+/g, ' ').trim() || 'investigation', 80);
  if (!prompt) return { ok: false, text: 'task needs a prompt: the full question for the helper.', display: { kind: 'error' } };
  if (prompt.length > MAX_PROMPT) return { ok: false, text: `That prompt is too long (at most ${MAX_PROMPT} characters). Ask one focused question.`, display: { kind: 'error' } };

  const outcome = await inTurn(() => runAgent([{ role: 'user', content: prompt }], {
    signal: deps.signal,
    maxSteps: job === 'change' ? CHANGE_STEPS : SUBAGENT_STEPS,
    contextChars: deps.contextChars,
    askModel: async (messages, onText): Promise<StepReply> => {
      const reply = await deps.askModel(messages, onText);
      if (reply.charged) deps.onCost?.(reply.charged);
      return reply;
    },
    // Only its own tools, checked here as well as on the server.
    runTool: (name, toolArgs) =>
      allowed.includes(name)
        ? deps.runTool(name, toolArgs)
        : Promise.resolve({ ok: false, text: job === 'look' ? `The helper can't use ${name}. It can only read.` : `The helper can't use ${name}. Leave it to the agent that asked.`, display: { kind: 'error' } }),
    onUpdate: ({ steps }) => deps.onProgress?.(steps.map(step => step.title)),
  }));

  const report = outcome.text.trim();
  const reads = outcome.steps.length;
  const done = outcome.steps.slice(-40).map(step => step.title);
  const changes = countChanges(outcome.steps);
  if (outcome.stopped) return { ok: false, text: 'Stopped by the user.', display: { kind: 'error' } };
  // When it hit its step limit the loop's own words are for a person, not for the agent that asked.
  const text = clip(outcome.limited ? 'The helper ran out of steps without a report. Ask a narrower question, or look yourself.' : report || 'The helper found nothing to report.', MAX_REPORT);
  return { ok: true, text, display: { kind: 'task', job, description, steps: reads, report: text, done, changes } };
}
