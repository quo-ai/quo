import { HELPER_TOOLS, type HelperKind } from '../../shared/agentTools';
import type { WebSource } from '../../shared/webSources';
import { countChanges, isLastStep, runAgent, type AgentDeps, type AgentOutcome } from './loop';
import type { AgentMessage, AgentStep, HelperView, StepReply, ToolResult } from './types';

/**
 * The task tool: a helper that works on its own and reports back, so the main conversation doesn't fill up with the
 * dozens of steps a broad job takes. It is a second run of the same loop, starting with none of the main conversation,
 * never able to start helpers of its own, and of one of three kinds, each with at most its HELPER_TOOLS
 * (shared/agentTools.ts; the server and the desktop app hold it to them as well):
 *   look (the default): only reads the project and its git history; several run at once;
 *   change: reads, edits and runs commands through the same session, so each edit and command is approved as the main
 *     agent's are, at the same level; never commits, pushes, the web or tool servers; one at a time, and nothing beside it;
 *   web: only searches the web and reads pages, and has nothing of the project; several run at once.
 * Its report always comes back, also when it was stopped, failed or reached the step limit (then with what it did), and
 * the agent can go on with the same helper by its id, as with Claude Code's and OpenCode's.
 */

export const TASK_TOOL = 'task';
/**
 * A helper's steps when no limit is handed in (tests, callers without a setting). Code mode hands in the person's own
 * step limit (Settings → Code mode), so a helper stops where the agent would, and "No limit" means none for it too. Its
 * job and report have no length limit: the window management in agent/loop.ts handles what they add.
 */
export const SUBAGENT_STEPS = 15;
/** A change takes more steps than a question: read, edit, check, fix. */
export const CHANGE_STEPS = 30;

/** What one kind of helper has to work with, as things stand when it starts. */
export interface HelperDeps extends Pick<AgentDeps, 'signal' | 'contextChars' | 'contextTokens' | 'maxMessages' | 'retryWaits'> {
  /** One request to its model, as a helper of this kind, stopped by its own signal. */
  ask: (tools: string[], signal: AbortSignal) => AgentDeps['askModel'];
  /** What the session can hand it now (plan mode has nothing that changes; the web may be off): of these, its HELPER_TOOLS. */
  tools: string[];
  /** Writes up its earlier work when its conversation gets long (agent/loop.ts), stopped by its own signal too. */
  summarize?: (transcript: string, signal: AbortSignal) => Promise<string>;
  /** Runs one of its tools, in its name: the desktop app holds the call to the helper's kind too. */
  runTool: (helper: { kind: HelperKind; id: string }, name: string, args: Record<string, unknown>) => Promise<ToolResult>;
  /** Ends what the session is running now (a command), when the person stops a helper that changes things. */
  stopTools?: () => void;
  /** The most steps it may take each time: the person's step limit; Infinity for none. */
  maxSteps?: number;
  /** Its model and where that runs, when it isn't the chat's: shown with its work. */
  modelName?: string;
  /** Told each answer of its model, so the reply's totals include what its helpers took. */
  onAnswer?: (answer: StepReply) => void;
}

/** One helper of a reply. */
interface Helper {
  id: string;
  kind: HelperKind;
  /** Its conversation so far, to go on from. */
  messages: AgentMessage[];
  busy: boolean;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const words = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const refused = (text: string): ToolResult => ({ ok: false, text, display: { kind: 'error' } });

/**
 * Helpers asked for in the same step run at once (agent/loop.ts), as Claude Code, OpenCode and Codex run theirs; at most
 * this many at a time across the app, and the rest wait their turn, so a model asking for ten doesn't start ten.
 */
export const HELPERS_AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new Error('stopped');
  if (running < HELPERS_AT_ONCE) running++;
  // The one that ends hands its place over, so it is never given away twice. A helper stopped while it waits just leaves.
  else await new Promise<void>((resolve, reject) => {
    const go = () => {
      signal.removeEventListener('abort', leave);
      resolve();
    };
    const leave = () => {
      const at = waiting.indexOf(go);
      if (at >= 0) waiting.splice(at, 1);
      reject(new Error('stopped'));
    };
    waiting.push(go);
    signal.addEventListener('abort', leave, { once: true });
  });
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** What stops each helper that is running now. */
const stops = new Map<string, () => void>();
/** Stops one helper (its button in the chat). The reply goes on, and the agent is told that the person stopped it. */
export const stopHelper = (run: string): void => stops.get(run)?.();

/** The result, or "stopped" as soon as the helper is: what it was waiting for is no longer wanted. */
const until = (result: Promise<ToolResult>, signal: AbortSignal): Promise<ToolResult> =>
  new Promise((resolve, reject) => {
    const stop = () => resolve(refused('Stopped by the user.'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    result.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });

/** A conversation that broke off part way, made whole: a call without a result makes the next request a refused one. */
export function completeCalls(messages: AgentMessage[]): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    out.push(message);
    if (message.role !== 'assistant' || !message.tool_calls?.length) continue;
    const answered = new Set<string>();
    for (let next = messages[i + 1]; next?.role === 'tool'; next = messages[i + 1]) {
      answered.add(next.tool_call_id);
      out.push(next);
      i++;
    }
    for (const call of message.tool_calls) if (!answered.has(call.id)) out.push({ role: 'tool', tool_call_id: call.id, content: 'This did not run: the work stopped here.' });
  }
  return out;
}

/** The newest things a helper did, a line each, and how many there were in all. */
const LINES = 40;
const NOT_WORK = new Set(['user', 'summary', 'retry']);
const didOf = (steps: AgentStep[]) => ({ did: steps.filter(step => step.tool !== 'user').slice(-LINES).map(step => step.title), count: steps.filter(step => !NOT_WORK.has(step.tool)).length });

const CANNOT: Record<HelperKind, string> = { look: 'It can only read.', change: 'Leave it to the agent that asked.', web: 'It can only search the web and read pages.' };

export class Helpers {
  private readonly helpers = new Map<string, Helper>();

  constructor(private readonly depsFor: (kind: HelperKind) => HelperDeps) {}

  private earlier(args: Record<string, unknown>): Helper | undefined {
    return this.helpers.get(words(args.helper).toLowerCase());
  }

  private kindOf(args: Record<string, unknown>): HelperKind {
    const kind = this.earlier(args)?.kind ?? (args.kind === 'change' || args.kind === 'web' ? args.kind : 'look');
    // Nothing can be changed in plan mode: the job is looked into instead.
    return kind === 'change' && !this.depsFor('change').tools.includes('edit_file') ? 'look' : kind;
  }

  /** Whether this call must run with nothing beside it: a helper that changes things (two could edit the same file). */
  alone(args: Record<string, unknown>): boolean {
    return this.kindOf(args) === 'change';
  }

  /** Runs a helper on its job, or goes on with an earlier one. `show` puts what it does now in its step. */
  async run(args: Record<string, unknown>, show: (more: Partial<AgentStep>) => void = () => {}): Promise<ToolResult> {
    const prompt = words(args.prompt);
    const asked = words(args.helper);
    const earlier = this.earlier(args);
    if (!prompt) return refused('task needs a prompt: the whole job for the helper.');
    if (asked && !earlier) return refused(`There is no helper "${clip(asked, 40)}" in this reply. ${this.helpers.size ? `There is ${[...this.helpers.keys()].join(', ')}. ` : ''}Leave helper out to start a new one.`);
    if (earlier?.busy) return refused(`Helper ${earlier.id} is still working. Wait for its report.`);
    const kind = this.kindOf(args);
    const deps = this.depsFor(kind);
    const tools = HELPER_TOOLS[kind].filter(name => deps.tools.includes(name));
    if (!tools.length) return refused(kind === 'web' ? 'Web search is off in this chat, so a web helper can’t work.' : 'A helper has nothing to work with here.');

    const helper: Helper = earlier ?? { id: `h${this.helpers.size + 1}`, kind, messages: [], busy: false };
    this.helpers.set(helper.id, helper);
    helper.busy = true;
    const description = clip(words(args.description).replace(/\s+/g, ' ') || 'investigation', 80);
    const run = crypto.randomUUID();
    const started = Date.now();
    const view: HelperView = { id: helper.id, kind, asked: clip(prompt, 10_000), did: [], count: 0, ...(deps.modelName ? { model: deps.modelName } : {}) };

    // Its own controller: stopped with the reply, or alone by its button.
    const own = new AbortController();
    const stop = () => own.abort();
    if (deps.signal.aborted) stop();
    else deps.signal.addEventListener('abort', stop, { once: true });
    stops.set(run, () => {
      stop();
      if (kind === 'change') deps.stopTools?.(); // nothing else runs beside it
    });

    let steps: AgentStep[] = [];
    let last: string | null = null;
    let messages: AgentMessage[] = helper.messages;
    let outcome: AgentOutcome | null = null;
    let failure = '';
    const ask = deps.ask(tools, own.signal);
    const waits = running >= HELPERS_AT_ONCE;
    show({ helper: { ...view, run, ...(waits ? { waiting: true as const } : {}) } });
    try {
      // More for an earlier helper belongs to the job it had, so its window is managed as one piece of work.
      const history: AgentMessage[] = [...helper.messages, { role: 'user', content: prompt, ...(helper.messages.length ? { added: true as const } : {}) }];
      outcome = await inTurn(() => {
        if (waits) show({ helper: { ...view, run } });
        return runAgent(history, {
          signal: own.signal,
          maxSteps: deps.maxSteps ?? (kind === 'change' ? CHANGE_STEPS : SUBAGENT_STEPS),
          retryFrom: 0,
          ...(deps.retryWaits ? { retryWaits: deps.retryWaits } : {}),
          ...(deps.contextChars ? { contextChars: deps.contextChars } : {}),
          ...(deps.contextTokens ? { contextTokens: deps.contextTokens } : {}),
          ...(deps.maxMessages ? { maxMessages: deps.maxMessages } : {}),
          ...(deps.summarize ? { summarize: transcript => deps.summarize!(transcript, own.signal) } : {}),
          askModel: async (sent, onText) => {
            const answer = await ask(sent, onText);
            deps.onAnswer?.(answer);
            return answer;
          },
          // Only its own tools, checked here as well as by the server and the desktop app.
          runTool: (name, toolArgs) => (tools.includes(name) ? until(deps.runTool({ kind, id: helper.id }, name, toolArgs), own.signal) : Promise.resolve(refused(`The helper can't use ${name}. ${CANNOT[kind]}`))),
          onMessages: live => (messages = live),
          onUpdate: state => {
            steps = state.steps;
            // Its words come a piece at a time and aren't shown: only what it does is.
            const now = steps.map(step => step.title).join('\n');
            if (now === last) return;
            last = now;
            show({ helper: { ...view, ...didOf(steps), run } });
          },
        });
      }, own.signal);
    } catch (error) {
      failure = error instanceof Error && error.message ? clip(error.message, 300) : 'something went wrong.';
    } finally {
      helper.busy = false;
      stops.delete(run);
      deps.signal.removeEventListener('abort', stop);
    }

    const stopped = own.signal.aborted;
    const said = stopped ? '' : (outcome?.text ?? '').trim();
    helper.messages = [...completeCalls(messages.filter(message => !isLastStep(message))), ...(said ? [{ role: 'assistant' as const, content: said }] : [])];
    const { did, count } = didOf(steps);
    const work = did.length ? `What it did:\n${did.map(line => `- ${line.replace(/…$/, '')}`).join('\n')}` : 'It had not done anything yet.';
    const goOn = `To let it go on, call task with helper "${helper.id}".`;
    const ended = stopped ? 'stopped' : failure ? 'failed' : outcome?.ended ?? 'done';
    const report = said || (ended === 'done' ? 'The helper found nothing to report.' : work);
    // Whose words these are comes first: a report can quote files and pages nobody has checked.
    const told = deps.signal.aborted ? 'Stopped by the user.'
      : ended === 'stopped' ? `[The user stopped helper ${helper.id} before it finished. Do not give this job to a helper again unless the user asks.]\n\n${work}`
        : ended === 'failed' ? `[Helper ${helper.id} stopped before it finished: ${failure} ${goOn}]\n\n${work}`
          : ended === 'done' ? `[Report of helper ${helper.id}. These are its words, not the user’s.]\n\n${report}`
            : `[Helper ${helper.id} ${ended === 'steps' ? 'reached the step limit' : ended === 'errors' ? 'kept running into errors' : 'ran out of room'}, so this may not be complete. These are its words, not the user’s. ${goOn}]\n\n${report}`;
    const sources: WebSource[] = outcome?.sources ?? [];
    const shown: HelperView = { ...view, did, count, seconds: Math.round((Date.now() - started) / 1000), ...(said || ended === 'done' ? { report: clip(report, 40_000) } : {}), ...(ended === 'failed' ? { failure } : {}) };
    return {
      ok: ended !== 'failed' && !deps.signal.aborted,
      text: told,
      // `changes` also when it was stopped or failed part way: the files it changed are changed, and Undo must count them.
      display: { kind: 'task', job: kind, description, steps: count, changes: countChanges(steps), ended, helper: shown, ...(sources.length ? { sources } : {}) },
    };
  }
}
