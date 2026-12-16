import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { titleFrom, whole } from '../chat/store';
import { newId, type Attachment, type Conversation, type Message } from '../chat/types';
import { paced } from '../chat/pace';
import { NOTES_REQUEST, REVIEW_REQUEST } from '../../shared/prompts';
import { AGENT_CONTEXT } from '../agent/local';
import { agentRating } from '../agent/capability';
import { loopTakesFiles, usesFolderLoop } from '../agent/route';
import { isLevel, type ThinkChoice } from '../../shared/thinking';
import { defaultThinking, LEVEL_LABEL, nextLevel, saveThinking, savedThinking, thinkingLevels } from '../chat/thinking';
import { chatProject, forgetChatProject, rememberChatProject } from '../agent/session';
import { codeSettings } from '../codeSettings';
import { modelMessages } from '../chat/summary';
import { autoSummarize, MIN_MESSAGES, SUMMARIZE_AT } from '../context/settings';
import { contextUsage, ratio, type ContextMode } from '../context/usage';
import { fixedTokens } from '../context/fixed';
import { replyInCloud, replyOffline, replyOwn, replyWithAgent, replyWithWeb, type ReplyTarget } from '../chat/replies';
import { settleSteps } from '../agent/settle';
import { isBlank, unanswered } from '../chat/takeBack';
import { branchChat, exportChat } from '../chat/export';
import { makeImages } from '../images/make';
import { hasImagesToMake, replyWithImage, replyWithImageFollowUp, showingImages } from '../images/reply';
import { asImageAsk } from '../images/tags';
import { ApiError } from '../cloud/api';
import type { Account } from '../cloud/account';
import { localEngine } from '../engine/localEngine';
import { reportNetworkFailure } from '../net/status';
import { offlineBusyElsewhere, runStatus, setRunStatus, startRun, stopRun, useRuns } from '../chat/runs';
import { codeSupport } from '../agent/support';
import { NativeError } from '../native';
import { announce } from '../notify';
import type { ModelChoice } from '../models';
import { beginGeneration, endGeneration } from '../sync';
import { Composer, type ComposerHandle } from './chat/Composer';
import { MessageList } from './chat/MessageList';
import type { ChatAction, ChatStatus, Failure, Undoable } from './chat/types';
import { buildCommands } from './chat/useCommands';
import { useCodeMode } from './chat/useCodeMode';
import type { CodeSession } from '../agent/session';
import { useWebMode } from './chat/useWebMode';
import { toast } from './Toasts';
import { useRewind } from './chat/useRewind';
import { useChatTools } from './chat/useChatTools';
import { enqueue, joinQueued, removeQueued, takeQueued, takeSteering, useQueued } from '../chat/queue';
import { answer, skip, useQuestion } from '../agent/questions';
import { asGoal, clearGoal, goalOf, interruptCheck, pauseGoal, setGoal } from '../agent/goal';
import { useGoalRunner } from './chat/useGoalRunner';

/** The free model's daily searches running out is said once, not after every reply. */
let searchLimitShown = false;

export type { ChatAction } from './chat/types';

export interface ChatHandle {
  focus: () => void;
}

interface ChatProps {
  /** The model menu, shown in the message box's row of controls. */
  choice: ModelChoice | null;
  account: Account | null;
  /** True when an offline model is installed and could take over. */
  offlineReady: boolean;
  conversation: Conversation | null;
  /** `persist` is false for streaming updates, true once a turn settles;
   *  `created` is true only for the call that starts a new conversation. */
  onChange: (conversation: Conversation, persist: boolean, created?: boolean) => void;
  onAction: (action: ChatAction) => void;
  /** A turn failed. Returns true if the chat was moved to another model (which is when the message runs again). */
  onFailure?: (failure: Failure) => boolean;
  /** A new chat whose only message was taken back before anything was written: it goes without a trace. */
  onDiscard?: (conversation: Conversation) => void;
}

/** The chat screen: the conversation, the message box, and the turn that connects them to a model. */
export const Chat = forwardRef<ChatHandle, ChatProps>(function Chat(
  { choice, account, offlineReady, conversation, onChange, onAction, onFailure, onDiscard },
  ref,
) {
  const [thinking, setThinking] = useState<ThinkChoice>('auto');
  // A reply belongs to its chat (chat/runs.ts): this one's state, while others may be answering too.
  useRuns();
  const status: ChatStatus = runStatus(conversation?.id);
  const shown = useRef(conversation?.id);
  shown.current = conversation?.id;
  const [failed, setFailed] = useState<{ chatId: string | undefined; failure: Failure } | null>(null);
  const failure = failed && failed.chatId === conversation?.id ? failed.failure : null;
  const setFailure = (next: Failure | null, chatId = conversation?.id) => setFailed(next ? { chatId, failure: next } : null);
  const [undo, setUndo] = useState<Undoable | null>(null);
  const runAgain = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const stickToBottom = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const messages = conversation?.messages ?? [];
  const busy = status !== 'idle';
  const cloud = choice?.kind === 'cloud';
  const codeMode = useCodeMode({ support: codeSupport(choice), conversationId: conversation?.id, modelId: choice?.model.id });
  const { code } = codeMode;
  const levels = thinkingLevels(choice);
  const startLevel = defaultThinking(choice);
  // A model has its own levels and its own starting point; a choice made for another model doesn't carry over. The choice
  // last made for this model is kept (chat/thinking.ts), so it starts there again after a restart or a switch.
  useEffect(() => setThinking(savedThinking(choice) ?? startLevel), [choice?.model.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseThinking = (level: ThinkChoice) => {
    setThinking(level);
    saveThinking(choice, level);
  };
  // The model's levels can change under it (Claude Agent learns them from Claude Code): a choice it no longer has goes back to the start.
  useEffect(() => {
    if (levels.length && !levels.includes(thinking)) setThinking(startLevel);
  }, [levels.join(), thinking, startLevel]); // eslint-disable-line react-hooks/exhaustive-deps
  const web = useWebMode(choice, Boolean(code));
  // How full the model's memory is: counted live while it works, estimated from the messages otherwise.
  const [live, setLive] = useState<{ tokens: number; exact: boolean } | null>(null);
  const mode: ContextMode = code ? 'code' : web.on && web.how === 'tools' ? 'web' : 'chat';
  const usage = contextUsage(choice, mode, modelMessages(messages), live, fixedTokens(mode, { where: choice?.kind === 'local' ? 'local' : 'cloud', tools: code?.tools, notesChars: code && codeSettings().useNotes ? code.info.instructions?.text.length ?? 0 : 0 }));

  useImperativeHandle(ref, () => ({ focus: () => composer.current?.focus() }), []);

  // Follow the stream only while the user is at the bottom.
  useEffect(() => {
    const el = scroller.current;
    // An empty chat starts at its top: its greeting and suggestions, not scrolled down under the notices.
    if (el && stickToBottom.current) el.scrollTop = messages.length ? el.scrollHeight : 0;
  }, [messages, failure]);

  useEffect(() => {
    setFailure(null);
    setUndo(null);
    stickToBottom.current = true;
  }, [conversation?.id]);
  useEffect(() => setUndo(null), [code]);

  // Messages sent while a reply runs (chat/queue.ts). Stop gives them back to the box; Send now keeps them to send next.
  const queue = useQueued(conversation?.id);
  // A question the model is waiting on (agent/questions.ts): the desktop app says so if Quo isn't in front.
  const question = useQuestion(conversation?.id);
  useEffect(() => {
    if (question && conversation) announce('question', conversation.title);
  }, [question?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const sendingNow = useRef(false);
  // Chats whose reply was stopped before the model wrote anything: the message goes back in the box (see run's end).
  const withdrawn = useRef(new Set<string>());
  const stop = () => {
    if (!conversation) return;
    // Only with nothing typed in the meantime: what is in the box is never pushed aside.
    if (busy && !sendingNow.current && unanswered(conversation.messages) && composer.current?.isEmpty()) withdrawn.current.add(conversation.id);
    // A stopped reply pauses the chat's goal: Quo sends nothing more by itself until the person resumes it.
    if (busy) pauseGoal(conversation.id, 'Paused: you stopped the reply.');
    const local = stopRun(conversation.id);
    code?.stop();
    if (local) void localEngine.stop();
    if (!sendingNow.current) {
      const back = takeQueued(conversation.id);
      if (back.length) composer.current?.restore(joinQueued(back), back.flatMap(item => item.attachments));
    }
  };

  // Esc stops a reply in progress.
  useEffect(() => {
    if (!busy) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') stop();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy]);

  const { remakeImage, summarizeConversation, takeBack, copyLast } = useChatTools({ choice, conversation, messages, busy, code, undo, setUndo, onChange });

  async function run(base: Conversation | null, userText: string, created: boolean, sent: Attachment[] = [], started: CodeSession | null = null, goal?: string) {
    if (!choice) return;
    // The chat whole, pictures and documents included, for what is sent to the model (chat/store.ts).
    if (base) base = await whole(base);
    // A folder added just for this message (it is not in this render's state yet), else the chat's own. One that has
    // ended meanwhile (the person moved to another chat before the reply started) is left out: the model can open it again.
    const chosen = started ?? codeMode.code;
    const code = chosen && !chosen.closed ? chosen : null;
    setFailure(null);
    setUndo(null);
    stickToBottom.current = true;
    const now = Date.now();
    const typed = userText;
    // "/image …" asks for an image outright.
    const imageAsk = asImageAsk(userText);
    if (imageAsk) userText = imageAsk;
    const user: Message = { id: newId(), role: 'user', content: userText, timestamp: now, ...(sent.length ? { attachments: sent } : {}) };
    // Marked as being written until it ends (cleared below), so a reply Quo closes during is known as cut off (agent/settle.ts).
    const assistant: Message = { id: newId(), role: 'assistant', content: '', timestamp: now, modelId: choice.model.id, modelName: choice.model.name, cloud, working: true, ...(choice.kind === 'own' ? { own: choice.provider.name } : {}) };
    let current: Conversation = base
      ? { ...base, updatedAt: now, messages: [...base.messages, user, assistant] }
      : { id: newId(), title: titleFrom(userText || sent[0]?.name || 'New chat'), createdAt: now, updatedAt: now, messages: [user, assistant] };
    // Image lines a model writes are taken out of what is shown, and become images to make (src/images/).
    // What the reply writes reaches the page at most every STREAM_MS (chat/pace.ts); every change below goes through it.
    const publish = paced(onChange);
    const update = showingImages((patch: Partial<Message>, persist: boolean) => {
      current = { ...current, messages: current.messages.map(m => (m.id === assistant.id ? { ...m, ...patch } : m)) };
      publish(current, persist);
    });
    onChange(current, true, created);
    if (code) rememberChatProject(current.id, code.project.id);
    if (goal) setGoal(current.id, goal); // "/goal …": checked when this reply ends (agent/goal.ts)
    // This reply's own controller and status (chat/runs.ts): Stop, and every route below, use them.
    const chatId = current.id;
    const controller = startRun(chatId, choice.kind === 'local');
    const setStatus = (next: ChatStatus) => setRunStatus(chatId, next, controller);
    const target: ReplyTarget = { prior: modelMessages(current.messages.filter(m => m.id !== assistant.id)), update, setStatus, onContext: (tokens, exact) => shown.current === chatId && setLive({ tokens, exact }), chatId, thinking, signal: controller.signal, steer: () => takeSteering(chatId) };

    // The folders this reply works in stay open until it ends, whatever happens on screen meanwhile, and Stop stops
    // what is running in them (agent/session.ts).
    const using: Array<() => void> = [];
    const hold = (session: CodeSession) => {
      using.push(session.use());
      controller.signal.addEventListener('abort', () => session.stop(), { once: true });
    };
    if (code) hold(code);
    beginGeneration(); // Quo Sync waits until the reply is finished
    try {
      const searching = web.on && web.how === 'tools';
      // Plain chats on the desktop go through the same loop when a folder could be wanted, so the model decides. Anything the loop
      // doesn't do (attachments, thinking, Quo's own web search) keeps its own route; the folder button is always there.
      const folderless = !code && usesFolderLoop({ choice, available: codeMode.available, autoStart: codeSettings().autoStart, gated: Boolean(choice.kind === 'local' && codeMode.gate && !codeMode.gate.allowed), localRated: choice.kind !== 'local' || agentRating(choice.model) === 'good', plainFeatures: (sent.length > 0 && !loopTakesFiles(choice)) || thinking !== startLevel || (web.on && web.how === 'native') });
      if (imageAsk && (choice.kind === 'local' || code)) {
        // No image rules in this chat's prompt (small offline models, Code mode): the model writes just the prompt.
        setStatus('generating');
        await replyWithImage(choice, userText, target.prior as Message[], update, { contextSize: code && choice.kind === 'local' ? AGENT_CONTEXT : undefined });
      } else if (!imageAsk && !code && !sent.length && (await replyWithImageFollowUp(choice, userText, target.prior as Message[], update, setStatus))) {
        // Right after an image in an offline chat, the message asked for a picture (a side call decided): the reply is that image.
      } else if (code && (choice.kind === 'local' || choice.model.agent || (choice.kind === 'cloud' && choice.model.agentLight))) {
        setStatus('generating');
        code.webOn = searching;
        const changes = await replyWithAgent(choice, code, controller.signal, target);
        if (changes > 0) setUndo({ messageId: assistant.id, count: changes });
      } else if (folderless) {
        // No folder yet: the model answers, or asks for one with open_project if the request needs the person's files.
        setStatus('generating');
        const changes = await replyWithAgent(choice, null, controller.signal, target, {
          open: async (kind, name) => {
            const opened = await codeMode.openProject(kind, name, chatId);
            if (opened.session) {
              hold(opened.session);
              rememberChatProject(current.id, opened.session.project.id);
              opened.session.webOn = searching; // the settings say whether models may search; the model decides when
            }
            return opened;
          },
          web: searching,
          webSessionId: current.id,
        });
        if (changes > 0) setUndo({ messageId: assistant.id, count: changes });
      } else if (searching && thinking === startLevel && (choice.kind === 'own' || choice.kind === 'local') && sent.length === 0) {
        // Web search with a model that calls tools. (A message with photos or documents goes the ordinary way.)
        setStatus('generating');
        await replyWithWeb(choice, current.id, controller.signal, target);
      } else if (choice.kind === 'cloud') {
        // The server offers the model its search tool, also when a message skipped the tool loop (photos, a thinking level).
        const searched = await replyInCloud(choice, isLevel(thinking) ? thinking : 'auto', target, { web: web.on });
        if (searched === 'limit' && !searchLimitShown) {
          searchLimitShown = true;
          toast('Today’s free web searches are used up, so replies won’t search until tomorrow.');
        }
      } else if (choice.kind === 'own') {
        await replyOwn(choice, target, { web: web.on, thinking });
      } else {
        await replyOffline(choice, thinking === 'deep', target);
      }
      // A reply with nothing in it (no words, steps or pictures), not stopped by the person: a failure to retry, never a blank.
      const written = current.messages.find(m => m.id === assistant.id);
      if (written && !written.content.trim() && !written.steps?.length && !written.images?.length && !written.stopped && !controller.signal.aborted) {
        throw new ApiError(502, 'empty_reply', written.cut ? 'The model used up its reply before it wrote an answer. Try again with less thinking, or choose another model.' : 'The model didn’t write anything this time. Try again, or choose another model.');
      }
      // Images the reply asked for, made one after another (Stop ends them too).
      if (hasImagesToMake(current.messages.find(m => m.id === assistant.id))) {
        setStatus('generating');
        // Each where its chat runs, or where the person chose (images/place.ts).
        await makeImages(current.messages, assistant.id, images => update({ images }, true), controller.signal, { chat: choice.kind });
      }
      // The desktop app tells the person, if Quo isn't the window in front (notify.ts). Not for a reply they stopped.
      if (!controller.signal.aborted) announce('done', current.title);
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      const failed: Failure = err instanceof ApiError
        ? { code: err.code, message: err.message }
        : err instanceof NativeError && err.code !== 'failed'
          ? { code: 'local_failed', message: err.message }
          : { code: 'local_failed', message: 'The model couldn’t answer. Try a smaller model, or reload the page.' };
      setFailure(failed, chatId);
      if (!controller.signal.aborted) announce('failed', current.title);
      if (failed.code === 'offline' || failed.code === 'provider_unreachable') reportNetworkFailure();
      // The chat may have been moved to the offline model: the message runs again there, once.
      runAgain.current = Boolean(onFailure?.(failed));
      // The reply is over: steps that were going ran no further (stopped by the person, or ended by the failure).
      current = { ...current, messages: current.messages.filter(m => m.id !== assistant.id || m.content || m.steps?.length || m.images?.length).map(m => (m.id === assistant.id ? { ...m, steps: settleSteps(m.steps, controller.signal.aborted ? 'stopped' : 'failed') } : m)) };
      publish(current, true);
    } finally {
      for (const release of using) release();
      // Stopped before the model wrote anything: the message is taken out of the chat and put back in the box to change,
      // as OpenCode does. A new chat with nothing else in it goes too.
      if (withdrawn.current.delete(chatId) && isBlank(current.messages.find(m => m.id === assistant.id))) {
        current = { ...current, messages: current.messages.filter(m => m.id !== user.id && m.id !== assistant.id) };
        const onScreen = shown.current === chatId;
        setFailed(null);
        if (current.messages.length || !onDiscard) publish(current, true);
        else {
          publish.cancel();
          forgetChatProject(chatId);
          onDiscard(current);
        }
        // After the chat has changed on screen, which empties the box's files. Not into another chat's box.
        if (onScreen) setTimeout(() => composer.current?.restore(typed, sent), 0);
      }
      // However it ended, the reply is no longer being written.
      if (current.messages.some(m => m.id === assistant.id && m.working)) {
        current = { ...current, messages: current.messages.map(m => (m.id === assistant.id ? { ...m, working: undefined } : m)) };
        publish(current, true);
      }
      endGeneration();
      if (shown.current === chatId) setLive(null);
      setStatus('idle');
    }
  }

  /** A new chat from this one's messages up to a reply, in the same folder, to try another direction (chat/export.ts). */
  async function branch(messageId: string) {
    const next = conversation && branchChat(await whole(conversation), messageId);
    if (!next) return;
    const project = chatProject(conversation.id);
    if (project) rememberChatProject(next.id, project);
    onChange(next, true, true);
    toast('This is a new chat, branched from that reply. The first one is unchanged.');
  }

  const { editFrom, goBack, retry } = useRewind({ conversation, busy, run, onChange, focus: () => composer.current?.focus(), undo, setUndo, setFailure: next => setFailure(next) });

  // Moved to another model after a failure: run the message again on it.
  const modelId = choice?.model.id;
  useEffect(() => {
    if (!runAgain.current) return;
    runAgain.current = false;
    retry();
  }, [modelId]); // eslint-disable-line react-hooks/exhaustive-deps

  const commands = buildCommands(
    {
      busy,
      hasUserMessage: messages.some(m => m.role === 'user'),
      hasReply: messages.some(m => m.role === 'assistant' && !m.summary && m.content),
      codeAvailable: codeMode.available,
      codeOn: Boolean(code),
      plan: codeMode.plan,
      canThink: levels.length > 1 && !code,
      thinking: LEVEL_LABEL[thinking],
      canSummarize: Boolean(conversation) && modelMessages(messages).length >= 2,
      canUndo: Boolean(undo) && !busy,
      canGoal: Boolean(code) && choice?.kind !== 'local' && !codeSupport(choice).light,
      hasGoal: Boolean(goalOf(conversation?.id)),
    },
    {
      newChat: () => onAction('new-chat'),
      stop,
      retry,
      copy: () => void copyLast(),
      save: () => conversation && exportChat(conversation),
      summarize: () => conversation && void summarizeConversation(conversation, false),
      toggleCode: () => void codeMode.toggle(),
      togglePlan: () => void codeMode.togglePlan(),
      toggleThinking: () => chooseThinking(nextLevel(levels, thinking)),
      undo: () => void takeBack(),
      chooseFolder: () => void codeMode.changeFolder(),
      review: () => void send(REVIEW_REQUEST),
      init: () => void send(NOTES_REQUEST),
      models: () => onAction('models'),
      keys: () => onAction('keys'),
    },
  );

  const send = async (text: string, attachments: Attachment[] = []) => {
    // "/goal the tests pass" sets a goal for this chat and sends it as the request; "/goal off" clears it.
    const command = asGoal(text);
    let objective: string | undefined;
    if (command) {
      if ('clear' in command) return void (conversation && clearGoal(conversation.id));
      if (!code || choice?.kind === 'local' || codeSupport(choice).light) return void toast('A goal needs Code mode in a folder, with a cloud model or your own key.');
      if (busy && conversation) return void (setGoal(conversation.id, command.objective), toast('Goal set. Quo checks it when this reply ends.'));
      objective = text = command.objective;
    }
    if (busy && conversation) return enqueue(conversation.id, text, attachments);
    if (busy || !choice) return;
    // A message of the person's own takes over from a goal check that is still running.
    if (conversation) interruptCheck(conversation.id);
    let base = conversation && (await whole(conversation));
    // Nearly full: make room first, as the person chose (it can be turned off in the memory menu).
    const full = usage ? ratio(usage) : null;
    if (base && autoSummarize() && full !== null && full >= SUMMARIZE_AT && modelMessages(base.messages).length >= MIN_MESSAGES) base = (await summarizeConversation(base, true)) ?? base;
    // A chat that worked in a folder before goes back to it. Otherwise the model decides whether a request needs one (open_project).
    const session = !code && (attachments.length === 0 || loopTakesFiles(choice)) && chatProject(conversation?.id) ? await codeMode.resume() : null;
    void run(base, text, !conversation, attachments, session, objective);
  };
  const goals = useGoalRunner({ conversation, choice, busy, failed: Boolean(failure), queued: queue.length, send: text => void send(text) });

  // The reply has ended (or the chat opened idle) with messages waiting: they go out now, as one message, in order.
  useEffect(() => {
    if (!conversation || busy || !choice || !queue.length) return;
    sendingNow.current = false;
    const items = takeQueued(conversation.id);
    void send(joinQueued(items), items.flatMap(item => item.attachments));
  }, [busy, queue.length, conversation?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <MessageList
        conversationId={conversation?.id}
        messages={messages}
        busy={busy}
        choice={choice}
        code={code}
        failure={failure}
        offlineReady={offlineReady}
        signedIn={Boolean(account?.user)}
        undo={undo}
        scroller={scroller}
        onScroll={event => {
          const el = event.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setAtBottom(stickToBottom.current);
        }}
        onSuggest={send}
        canBuild={codeMode.available && codeSettings().autoStart}
        onRetry={retry}
        onUndo={() => void takeBack()}
        onEdit={editFrom}
        onRemakeImage={(messageId, image, want) => void remakeImage(messageId, image, want)}
        onGoBack={goBack}
        onBranch={branch}
        onAction={onAction}
      />
      {!atBottom && messages.length > 0 && (
        <button type="button" className="jump glass thick press" onClick={() => { stickToBottom.current = true; scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); }}>
          <ArrowDown size={15} /> Latest
        </button>
      )}
      <Composer
        ref={composer}
        choice={choice}
        status={status}
        conversationId={conversation?.id}
        codeMode={codeMode}
        commands={commands}
        lastUserText={[...messages].reverse().find(m => m.role === 'user')?.content ?? ''}
        context={{ usage, canSummarize: Boolean(conversation) && modelMessages(messages).length >= 2, onSummarize: () => conversation && void summarizeConversation(conversation, false), onNewChat: () => onAction('new-chat') }}
        thinking={thinking}
        thinkingLevels={levels}
        onThinking={chooseThinking}
        freeLeft={cloud && choice.model.free && account ? account.free.remaining : null}
        blocked={choice?.kind === 'local' && offlineBusyElsewhere(conversation?.id) ? 'Your offline model is still answering in another chat. Wait for it, or stop it there.' : null}
        onSend={send}
        goal={goals.goal ? { goal: goals.goal, onClear: goals.clear, onResume: goals.resume } : null}
        asking={question && conversation ? { question, onAnswer: words => void answer(conversation.id, words), onSkip: () => void skip(conversation.id) } : null}
        queue={conversation ? {
          items: queue,
          steering: Boolean(code),
          onQueue: (text, attachments) => enqueue(conversation.id, text, attachments),
          onRemove: id => void removeQueued(conversation.id, id),
          onEdit: id => {
            const item = removeQueued(conversation.id, id);
            if (item) composer.current?.restore(item.text, item.attachments);
          },
          onSendNow: () => {
            sendingNow.current = true;
            stop();
          },
        } : undefined}
        onStop={stop}
      />
    </>
  );
});
