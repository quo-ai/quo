import { AGENT_MAX_MESSAGES, ARCHIVE_TOOLS, ASK_TOOL, CHANGE_HELPER_TOOLS, FREE_CODE_CHARS, FREE_CODE_STEPS, READ_ONLY_TOOLS, WEB_TOOLS, chatPrompt, webSystemPrompt } from '../../shared/agentTools';
import { runAgent, countChanges, CONTEXT_CHARS } from '../agent/loop';
import { agentContextChars, askLocalAgentModel, prepareLocalAgent } from '../agent/local';
import { AGENT_MAX_TOKENS, askOwnAgentModel } from '../agent/own';
import { codeSettings } from '../codeSettings';
import { askAgentModel } from '../agent/stream';
import { MAX_REMOTE_IMAGES } from '../../shared/content';
import type { ThinkChoice, ThinkLevel } from '../../shared/thinking';
import { wireThinking } from './thinking';
import { openProjectTool, type FolderOpener } from '../agent/folder';
import { runSubagent, TASK_TOOL } from '../agent/subagent';
import { runArchiveTool } from '../agent/archive';
import { isToolServerTool, runToolServerTool, toolServersFor } from '../agent/toolServers';
import type { CodeSession } from '../agent/session';
import type { AgentMessage, AgentStep, StepReply } from '../agent/types';
import { settleSteps } from '../agent/settle';
import { applyUsage } from '../cloud/account';
import { generateCloud, type CloudResult } from '../cloud/cloudEngine';
import { localEngine } from '../engine/localEngine';
import { listMemories, memoryPrompt } from '../memory/store';
import { generateOwn } from '../providers/generate';
import { CLAUDE_AGENT_MAX_MESSAGES, isClaudeAgent } from '../providers/claudeAgent';
import { outputLimit, type OwnModel } from '../providers/ownModels';
import { CLOUD_CONTEXT, type ModelChoice } from '../models';
import { allowUserUrls, runWebTool } from '../web/run';
import { buildContext } from './context';
import { agentHistory } from '../agent/history';
import { ask as askPerson } from '../agent/questions';
import { withDetails } from '../providers/details';
import { loopTakesFiles } from '../agent/route';
import { forModel, takesToolImages } from '../agent/toolImages';
import { noteWebChange } from './webChange';
import { environmentFor, noteFor } from './environment';
import type { Message } from './types';
import { SearchSteps } from './searchSteps';

/**
 * The three ways Quo answers: a cloud model working in a project (Code mode), a cloud
 * model chatting, and an offline model on this device. Each takes the conversation so
 * far and reports the reply through `update` as it grows (`persist` false) and once
 * more when it's final (`persist` true).
 */

const LOCAL_PROMPT = chatPrompt('local');
const CLOUD_PROMPT = chatPrompt('cloud');

const FOLDER_TOOL = 'open_project';

export type CloudChoice = Extract<ModelChoice, { kind: 'cloud' }>;
export type LocalChoice = Extract<ModelChoice, { kind: 'local' }>;
export type OwnChoice = Extract<ModelChoice, { kind: 'own' }>;
export type ReplyStatus = 'loading' | 'generating';

export interface ReplyTarget {
  /** The conversation before this reply. */
  prior: Message[];
  update: (patch: Partial<Message>, persist: boolean) => void;
  setStatus: (status: ReplyStatus) => void;
  /** How full the model's memory is while it works (see agent/loop.ts). */
  onContext?: (tokens: number, exact: boolean) => void;
  /** The chat this reply belongs to (Code mode says when web search changed between its messages: webChange.ts). */
  chatId?: string;
  /** The person's Thinking choice; Code mode passes it on only where it applies (thinkingInCode in chat/thinking.ts). */
  thinking?: ThinkChoice;
  /** This chat's Stop (chat/runs.ts): replies in other chats run on. */
  signal?: AbortSignal;
  /** Words the person queued while the reply runs (chat/queue.ts): Code mode gives them to the model at its next step. */
  steer?: () => string | null;
}

/** At most one save this often while a reply works (chat/store.ts writes whole chats, so never per word). */
const SAVE_EVERY_MS = 1500;

/**
 * The reply's progress as it goes, saved each time a step finishes (at most every SAVE_EVERY_MS), so closing the app
 * part way keeps the steps done so far (settleInterrupted marks the rest stopped when it starts again).
 */
export function progress(update: ReplyTarget["update"], now: () => number = Date.now) {
  let saved = { done: 0, at: 0 };
  return ({ steps, text, reasoning }: { steps: AgentStep[]; text: string; reasoning: string }) => {
    const done = steps.filter(step => step.status !== 'running').length;
    const persist = done > saved.done && now() - saved.at >= SAVE_EVERY_MS;
    if (persist) saved = { done, at: now() };
    update({ content: text, reasoning: reasoning || undefined, steps }, persist);
  };
}

/** How much of a conversation to send a model: about 70% of its window, in characters, at most CONTEXT_CHARS (helpers, web chats, and Code mode when the window isn't known). */
const contextChars = (model: OwnModel): number => Math.min(CONTEXT_CHARS, Math.round((model.contextTokens ?? 128_000) * 3 * 0.7));
/**
 * A model's window as Code mode may fill it: less the part of its reply that the loop's own reserve doesn't cover, where
 * the provider is asked for a long reply (Anthropic counts the reply it may write against the window).
 */
const windowTokens = (model: OwnModel): number | undefined => (model.contextTokens ? model.contextTokens - Math.max(0, outputLimit(model, AGENT_MAX_TOKENS) - 8_000) : undefined);

/** Code mode: the model works on the project with the desktop app's tools until it has nothing left to do. Returns how many files it changed. */
export async function replyWithAgent(choice: CloudChoice | OwnChoice | LocalChoice, code: CodeSession | null, signal: AbortSignal, { prior, update, setStatus, onContext, chatId, thinking, steer }: ReplyTarget, folder?: (FolderOpener & { web?: boolean; webSessionId?: string })): Promise<number> {
  // Without a folder yet the model has one tool, open_project, and decides from the message whether it needs it; once a
  // folder is open (now or mid-reply) everything below follows the session.
  let session = code;
  const lastUser = [...prior].reverse().find(m => m.role === 'user')?.content ?? '';
  if (session) await allowUserUrls(session.info.sessionId, lastUser);
  // Without a folder, search and page reading go straight to the desktop's web service under the chat's own web session.
  const webBefore = Boolean(folder?.web && folder.webSessionId);
  if (webBefore) await allowUserUrls(folder!.webSessionId!, lastUser);
  if (choice.kind === 'local') {
    // An offline model is loaded again with more room than a chat needs, which takes a moment.
    setStatus('loading');
    await prepareLocalAgent(choice.model);
  }
  setStatus('generating');
  const { useNotes, maxSteps } = codeSettings();
  // The free model's Code mode is small on purpose (few steps, a short conversation, no helpers or summaries).
  const light = choice.kind === 'cloud' && choice.model.free && !choice.model.agent;
  // Helpers (the task tool) are for models with room to spare: not offline ones, whose window is small, nor the free one.
  // The question tool goes with them (agent/questions.ts), and needs the chat it is asked in.
  // The person's saved chats (agent/archive.ts) go to every model, folder or not; they run here in the page.
  const toolsNow = () => [...(!session ? [FOLDER_TOOL, ...(webBefore ? WEB_TOOLS : [])] : choice.kind === 'local' || light ? session.tools : [...session.tools, TASK_TOOL, ...(chatId ? [ASK_TOOL] : [])]), ...ARCHIVE_TOOLS];
  // Tools from tool servers the person turned on (desktop), beside Quo's own; not for the free model, whose tokens Quo pays.
  const toolServers = light ? [] : await toolServersFor(choice.kind === 'local');
  // Web search turned on or off since this chat's last message: say so, or the model may repeat what it said before.
  // What the person attached goes too: documents as text, and images to the models that take them here (agent/history.ts).
  const conversation: AgentMessage[] = noteWebChange(agentHistory(prior, loopTakesFiles(choice)), chatId, toolsNow().includes('web_search'));
  const platform = session?.info.platform ?? (typeof window !== 'undefined' ? window.quoDesktop?.platform : undefined) ?? 'linux';
  // Each request carries a fresh environment note (the clock moves, plan mode can be switched) for the models the app prompts;
  // Quo's own cloud models get the same from the server.
  const options = (onText: (text: string, reasoning?: string) => void, extra: { tools?: string[]; role?: 'explore' | 'worker' | 'summarize' } = {}) => {
    const tools = toolsNow();
    return {
      tools,
      project: session?.project.name ?? '',
      platform,
      instructions: session && useNotes ? session.info.instructions : null,
      signal,
      onText,
      ...(extra.role === 'summarize' ? {} : { environment: environmentFor(choice) }),
      ...(extra.role ? {} : { toolServers }),
      ...(thinking ? { effort: thinking } : {}),
      ...extra,
    };
  };
  const ask = (extra: { tools?: string[]; role?: 'explore' | 'worker' | 'summarize' } = {}): ((messages: AgentMessage[], onText: (text: string, reasoning?: string) => void) => Promise<StepReply>) =>
    choice.kind === 'own'
      ? (messages, onText) => askOwnAgentModel(choice.provider, choice.model, messages, options(onText, extra))
      : choice.kind === 'local'
        ? (messages, onText) => askLocalAgentModel(choice.model, messages, options(onText, extra))
        : (messages, onText) => askAgentModel(choice.model.id, messages, options(onText, extra));
  // A model saved before Quo read its provider's list learns its window first (providers/details.ts).
  const own = choice.kind === 'own' ? await withDetails(choice.provider, choice.model) : null;
  const windowChars = light ? FREE_CODE_CHARS * 0.85 : own ? contextChars(own) : choice.kind === 'local' ? agentContextChars((localEngine as { contextSize?: number | null }).contextSize ?? undefined) : undefined;
  let helperCost = 0;
  const seesPictures = takesToolImages(choice);
  const outcome = await runAgent(conversation, {
    signal,
    // No limit (0) runs until the model is done; the free model keeps its own small one (the server holds to it too).
    maxSteps: light ? Math.min(maxSteps || FREE_CODE_STEPS, FREE_CODE_STEPS) : maxSteps || Infinity,
    askModel: ask(),
    // A long session is written up by the model rather than forgotten. Not for offline models: a small one writes a poor report.
    ...(choice.kind === 'local' || light
      ? {}
      : {
          summarize: async (transcript: string) => {
            const reply = await ask({ tools: [], role: 'summarize' })([{ role: 'user', content: transcript }], () => {});
            helperCost += reply.charged;
            return reply.content;
          },
        }),
    ...(windowChars ? { contextChars: windowChars } : {}),
    // A model whose window is known (the person's own key, Claude Agent) works until it is nearly full, as the provider counts it.
    ...(own && windowTokens(own) ? { contextTokens: windowTokens(own) } : {}),
    // Quo's server and the desktop app's Claude Agent take so many messages a request; the work is written up before then.
    ...(choice.kind === 'cloud' ? { maxMessages: AGENT_MAX_MESSAGES } : choice.kind === 'own' && isClaudeAgent(choice.provider) ? { maxMessages: CLAUDE_AGENT_MAX_MESSAGES } : {}),
    runTool: async (name, args, progress) => {
      if (name === FOLDER_TOOL) {
        if (!folder) return { ok: false, text: 'A folder can’t be opened here.', display: { kind: 'error' } };
        const opened = await openProjectTool(args, session, folder);
        if (opened.session && !session) await allowUserUrls(opened.session.info.sessionId, lastUser);
        session = opened.session;
        return opened.result;
      }
      if (ARCHIVE_TOOLS.includes(name)) return runArchiveTool(name, args, { chatId, compact: choice.kind === 'local' });
      if (!session && webBefore && WEB_TOOLS.includes(name)) return runWebTool(folder!.webSessionId!, name, args, choice.kind === 'local');
      // A tool server's tool: through the Code session's approvals, or the chat's own (asked about in the same window).
      if (isToolServerTool(name)) return session ? session.run(name, args) : runToolServerTool(chatId ?? 'chat', name, args, signal);
      if (!session) return { ok: false, text: 'No folder is open yet. Call open_project first if the request needs the person’s files.', display: { kind: 'error' } };
      const active = session;
      // A question for the person: answered in the page, by them alone. Only offered above, so only asked from there.
      if (name === ASK_TOOL) return chatId && toolsNow().includes(ASK_TOOL) ? askPerson(chatId, args, signal) : { ok: false, text: 'There’s no tool called ask_user.', display: { kind: 'error' } };
      // A picture read_file looked at goes on only to a model that can see it (agent/toolImages.ts).
      if (name !== TASK_TOOL) return forModel(await active.run(name, args), seesPictures);
      // A helper (agent/subagent.ts): one that looks reads only; one that makes a change has the session's editing tools
      // (none in plan mode), through this session, so its edits and commands are approved as the agent's are.
      const change = args.kind === 'change';
      const tools = change ? CHANGE_HELPER_TOOLS.filter(tool => active.tools.includes(tool)) : READ_ONLY_TOOLS;
      // Helpers keep the person's step limit ("No limit" is none for them too) and the model's window.
      return runSubagent(args, { askModel: ask({ tools, role: change ? 'worker' : 'explore' }), tools, runTool: async (tool, toolArgs) => forModel(await active.run(tool, toolArgs), seesPictures), signal, contextChars: windowChars, ...(own && windowTokens(own) ? { contextTokens: windowTokens(own) } : {}), maxSteps: maxSteps || Infinity, onCost: charged => (helperCost += charged), onProgress: progress });
    },
    onUpdate: progress(update),
    onContext,
    ...(steer ? { steer } : {}),
  });
  if (choice.kind === 'cloud') applyUsage({ balance: outcome.balance, freeRemaining: null });
  // The person's own step limit, not the free model's fixed one, is theirs to raise.
  const note = outcome.ended === 'steps' && !light ? `${outcome.note} You can raise the limit in Settings → Code mode.` : outcome.note;
  update({
    content: [outcome.text, note].filter(Boolean).join('\n\n'),
    reasoning: outcome.reasoning || undefined,
    // Whatever was still going when the reply ended (a Stop during tools that ran together) went no further.
    steps: settleSteps(outcome.steps),
    sources: outcome.sources.length ? outcome.sources : undefined,
    stopped: outcome.stopped || undefined,
    cut: outcome.cut || undefined,
    ...(choice.kind === 'cloud' ? { charged: Math.round((outcome.charged + helperCost) * 100) / 100 } : choice.kind === 'own' ? { usage: outcome.usage ?? undefined, served: outcome.model } : {}),
  }, true);
  return countChanges(outcome.steps);
}

/**
 * A chat that can search the web, without a project: the model is given search and page-reading tools that the desktop
 * app runs, for the user's own key or an offline model. It may open only addresses the user wrote, a search returned,
 * or a page it has read links to (web/sessions.js in the desktop app).
 */
export async function replyWithWeb(choice: OwnChoice | LocalChoice, sessionId: string, signal: AbortSignal, { prior, update, setStatus, onContext, chatId }: ReplyTarget): Promise<void> {
  const compact = choice.kind === 'local';
  await allowUserUrls(sessionId, [...prior].reverse().find(m => m.role === 'user')?.content ?? '');
  if (choice.kind === 'local') {
    setStatus('loading');
    await localEngine.load(choice.model);
  }
  setStatus('generating');
  let system = webSystemPrompt(compact ? 'local' : 'cloud', new Date().toLocaleDateString('en-CA')); // today on the person's clock, as 2026-10-19
  // What the user asked Quo to remember goes to offline models only, as in a plain offline chat.
  if (choice.kind === 'local') system += memoryPrompt(await listMemories().catch(() => []), Math.min(1500, Math.floor(choice.model.contextSize * 0.35)));
  const options = (onText: (text: string, reasoning?: string) => void) => ({ tools: [...WEB_TOOLS, ...ARCHIVE_TOOLS], project: 'web', platform: 'linux', system, signal, onText });
  const outcome = await runAgent(agentHistory(prior, loopTakesFiles(choice)), {
    signal,
    maxSteps: 8,
    askModel: choice.kind === 'own'
      ? (messages, onText) => askOwnAgentModel(choice.provider, choice.model, messages, options(onText))
      : (messages, onText) => askLocalAgentModel(choice.model, messages, options(onText)),
    contextChars: choice.kind === 'own' ? contextChars(choice.model) : agentContextChars(choice.model.contextSize),
    runTool: (name, args) => (ARCHIVE_TOOLS.includes(name) ? runArchiveTool(name, args, { chatId, compact }) : runWebTool(sessionId, name, args, compact)),
    onUpdate: progress(update),
    onContext,
  });
  update({ content: outcome.text || outcome.note || '', reasoning: outcome.reasoning || undefined, steps: settleSteps(outcome.steps), sources: outcome.sources.length ? outcome.sources : undefined, stopped: outcome.stopped || undefined, ...(choice.kind === 'own' ? { usage: outcome.usage ?? undefined, served: outcome.model } : {}) }, true);
}

/** Whether the web search that was asked for ran (see CloudResult.web). */
export async function replyInCloud(choice: CloudChoice, thinking: ThinkLevel, { prior, update, setStatus, signal }: ReplyTarget, options: { web?: boolean } = {}): Promise<CloudResult['web']> {
  setStatus('generating');
  const history = buildContext(CLOUD_PROMPT + noteFor(choice), prior, CLOUD_CONTEXT.contextSize, CLOUD_CONTEXT.maxTokens, choice.model.vision ? MAX_REMOTE_IMAGES : 0);
  const searches = new SearchSteps();
  let text = 0;
  const result = await generateCloud(choice.model.id, history, {
    thinking: wireThinking(choice, thinking),
    web: options.web,
    signal,
    onUpdate: ({ content, reasoning }) => {
      text = content.length;
      const settled = searches.answering(text);
      update({ content, reasoning, ...(settled ? { steps: settled } : {}) }, false);
    },
    onSearch: query => update({ steps: searches.start(query, text) }, false),
  });
  applyUsage(result);
  const steps = searches.finish(result.web === 'searched', result.stopped);
  update({ content: result.content, reasoning: result.reasoning || undefined, stopped: result.stopped || undefined, cut: result.cut || undefined, charged: result.charged, steps, sources: result.sources.length ? result.sources : undefined, context: result.usage ? result.usage.input + result.usage.output : undefined }, true);
  return result.web;
}

/** A model at a provider the user reached with their own key: straight from this computer to the provider, nothing through Quo. */
export async function replyOwn(choice: OwnChoice, { prior, update, setStatus, signal }: ReplyTarget, options: { web?: boolean; thinking?: ThinkChoice } = {}): Promise<void> {
  setStatus('generating');
  const history = buildContext(CLOUD_PROMPT + noteFor(choice), prior, Math.min(choice.model.contextTokens ?? CLOUD_CONTEXT.contextSize, 64_000), CLOUD_CONTEXT.maxTokens, MAX_REMOTE_IMAGES);
  const searches = new SearchSteps();
  let started = 0;
  const result = await generateOwn(choice.provider, choice.model, history, ({ content, reasoning, searches: words = [] }) => {
    // A new search shows as it starts; its words fill in when the provider has sent them.
    while (started < words.length) searches.start(words[started++], content.length);
    const named = words.length ? searches.name(words.at(-1) ?? '') : null;
    const settled = searches.answering(content.length);
    update({ content, reasoning, ...(settled ?? named ? { steps: settled ?? named! } : {}) }, false);
  }, { ...options, signal });
  const steps = searches.finish(false, result.stopped);
  update({ content: result.content, reasoning: result.reasoning || undefined, stopped: result.stopped || undefined, cut: result.cut || undefined, usage: result.usage ?? undefined, served: result.model, steps, sources: result.sources.length ? result.sources : undefined, context: result.usage ? result.usage.input + result.usage.output : undefined }, true);
}

export async function replyOffline(choice: LocalChoice, thinking: boolean, { prior, update, setStatus }: ReplyTarget): Promise<void> {
  const model = choice.model;
  // What the user asked Quo to remember goes to offline models only (never a cloud model), using up to ~10% of the context.
  const memories = await listMemories().catch(() => []);
  const instructions = LOCAL_PROMPT + memoryPrompt(memories, Math.min(1500, Math.floor(model.contextSize * 0.35))) + noteFor(choice);
  const history = buildContext(instructions, prior, model.contextSize, model.maxTokens);
  if (localEngine.modelId !== model.id) setStatus('loading');
  await localEngine.load(model);
  setStatus('generating');
  const result = await localEngine.generate(model, history, {
    thinking,
    onUpdate: ({ content, reasoning }) => update({ content, reasoning }, false),
  });
  update({
    content: result.content,
    reasoning: result.reasoning || undefined,
    stopped: result.stopped || undefined,
    stats: { tokens: result.tokens, tokensPerSecond: result.tokensPerSecond, timeToFirstTokenMs: result.timeToFirstTokenMs },
  }, true);
}
