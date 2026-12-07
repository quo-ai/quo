import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { titleFrom } from '../chat/store';
import { newId, type Attachment, type Conversation, type GeneratedImage, type Message } from '../chat/types';
import { AGENT_CONTEXT } from '../agent/local';
import { codePanel } from '../agent/codePanel';
import { agentRating } from '../agent/capability';
import { usesFolderLoop } from '../agent/route';
import { isLevel, type ThinkChoice } from '../../shared/thinking';
import { defaultThinking, LEVEL_LABEL, nextLevel, saveThinking, savedThinking, thinkingLevels } from '../chat/thinking';
import { chatProject, rememberChatProject } from '../agent/session';
import { codeSettings } from '../codeSettings';
import { modelMessages, summarize } from '../chat/summary';
import { autoSummarize, MIN_MESSAGES, SUMMARIZE_AT } from '../context/settings';
import { contextUsage, ratio, type ContextMode } from '../context/usage';
import { replyInCloud, replyOffline, replyOwn, replyWithAgent, replyWithWeb, type ReplyTarget } from '../chat/replies';
import { settleSteps } from '../agent/settle';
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
import { changedFiles, cutFrom, restoreCut } from '../chat/rewind';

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
}

/** The chat screen: the conversation, the message box, and the turn that connects them to a model. */
export const Chat = forwardRef<ChatHandle, ChatProps>(function Chat(
  { choice, account, offlineReady, conversation, onChange, onAction, onFailure },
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
  const usage = contextUsage(choice, mode, modelMessages(messages), live);

  useImperativeHandle(ref, () => ({ focus: () => composer.current?.focus() }), []);

  // The file panel beside the chat shows this chat's project, and follows the agent's work.
  useEffect(() => {
    codePanel.setSession(code);
    return () => codePanel.setSession(null);
  }, [code]);
  useEffect(() => codePanel.setBusy(busy), [busy]);
  const lastSteps = messages[messages.length - 1]?.steps?.length ?? 0;
  useEffect(() => {
    if (code) codePanel.bump();
  }, [lastSteps, busy]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const stop = () => {
    if (!conversation) return;
    const local = stopRun(conversation.id);
    code?.stop();
    if (local) void localEngine.stop();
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

  /** A picture made again from its prompt, on this computer or in the cloud, beside the first one in the same reply. */
  async function remakeImage(messageId: string, image: GeneratedImage, want: 'device' | 'cloud') {
    if (!conversation || busy) return;
    const again: GeneratedImage = { id: newId(), prompt: image.prompt, aspect: image.aspect, status: 'creating', want };
    let current: Conversation = { ...conversation, messages: conversation.messages.map(m => (m.id === messageId ? { ...m, images: [...(m.images ?? []).filter(one => !(one.choose && one.id === image.id)), again] } : m)) };
    onChange(current, true);
    const controller = startRun(current.id, false);
    try {
      await makeImages(current.messages, messageId, images => {
        current = { ...current, messages: current.messages.map(m => (m.id === messageId ? { ...m, images } : m)) };
        onChange(current, true);
      }, controller.signal, { chat: choice?.kind ?? 'cloud' });
    } finally {
      setRunStatus(current.id, 'idle', controller);
    }
  }

  async function run(base: Conversation | null, userText: string, created: boolean, sent: Attachment[] = [], started: CodeSession | null = null) {
    if (!choice) return;
    // A folder added just for this message (it is not in this render's state yet), else the chat's own.
    const code = started ?? codeMode.code;
    setFailure(null);
    setUndo(null);
    stickToBottom.current = true;
    const now = Date.now();
    // "/image …" asks for an image outright.
    const imageAsk = asImageAsk(userText);
    if (imageAsk) userText = imageAsk;
    const user: Message = { id: newId(), role: 'user', content: userText, ...(sent.length ? { attachments: sent } : {}) };
    // Marked as being written until it ends (cleared below), so a reply Quo closes during is known as cut off (agent/settle.ts).
    const assistant: Message = { id: newId(), role: 'assistant', content: '', modelId: choice.model.id, modelName: choice.model.name, cloud, working: true, ...(choice.kind === 'own' ? { own: choice.provider.name } : {}) };
    let current: Conversation = base
      ? { ...base, updatedAt: now, messages: [...base.messages, user, assistant] }
      : { id: newId(), title: titleFrom(userText || sent[0]?.name || 'New chat'), createdAt: now, updatedAt: now, messages: [user, assistant] };
    // Image lines a model writes are taken out of what is shown, and become images to make (src/images/).
    const update = showingImages((patch: Partial<Message>, persist: boolean) => {
      current = { ...current, messages: current.messages.map(m => (m.id === assistant.id ? { ...m, ...patch } : m)) };
      onChange(current, persist);
    });
    onChange(current, true, created);
    if (code) rememberChatProject(current.id, code.project.id);
    // This reply's own controller and status (chat/runs.ts): Stop, and every route below, use them.
    const chatId = current.id;
    const controller = startRun(chatId, choice.kind === 'local');
    const setStatus = (next: ChatStatus) => setRunStatus(chatId, next, controller);
    const target: ReplyTarget = { prior: modelMessages(current.messages.filter(m => m.id !== assistant.id)), update, setStatus, onContext: (tokens, exact) => shown.current === chatId && setLive({ tokens, exact }), chatId, thinking, signal: controller.signal };

    beginGeneration(); // Quo Sync waits until the reply is finished
    try {
      const searching = web.on && web.how === 'tools';
      // Plain chats on the desktop go through the same loop when a folder could be wanted, so the model decides. Anything the loop
      // doesn't do (attachments, thinking, Quo's own web search) keeps its own route; the folder button is always there.
      const folderless = !code && usesFolderLoop({ choice, available: codeMode.available, autoStart: codeSettings().autoStart, gated: Boolean(choice.kind === 'local' && codeMode.gate && !codeMode.gate.allowed), localRated: choice.kind !== 'local' || agentRating(choice.model) === 'good', plainFeatures: sent.length > 0 || thinking !== startLevel || (web.on && web.how === 'native') });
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
            const opened = await codeMode.openProject(kind, name);
            if (opened.session) {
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
        throw new ApiError(502, 'empty_reply', 'The model didn’t write anything this time. Try again, or choose another model.');
      }
      // Images the reply asked for, made one after another (Stop ends them too).
      if (hasImagesToMake(current.messages.find(m => m.id === assistant.id))) {
        setStatus('generating');
        // Each where its chat runs, or where the person chose (images/place.ts).
        await makeImages(current.messages, assistant.id, images => update({ images }, true), controller.signal, { chat: choice.kind });
      }
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      const failed: Failure = err instanceof ApiError
        ? { code: err.code, message: err.message }
        : err instanceof NativeError && err.code !== 'failed'
          ? { code: 'local_failed', message: err.message }
          : { code: 'local_failed', message: 'The model couldn’t answer. Try a smaller model, or reload the page.' };
      setFailure(failed, chatId);
      if (failed.code === 'offline' || failed.code === 'provider_unreachable') reportNetworkFailure();
      // The chat may have been moved to the offline model: the message runs again there, once.
      runAgain.current = Boolean(onFailure?.(failed));
      // The reply is over: steps that were going ran no further (stopped by the person, or ended by the failure).
      current = { ...current, messages: current.messages.filter(m => m.id !== assistant.id || m.content || m.steps?.length || m.images?.length).map(m => (m.id === assistant.id ? { ...m, steps: settleSteps(m.steps, controller.signal.aborted ? 'stopped' : 'failed') } : m)) };
      onChange(current, true);
    } finally {
      // However it ended, the reply is no longer being written.
      if (current.messages.some(m => m.id === assistant.id && m.working)) {
        current = { ...current, messages: current.messages.map(m => (m.id === assistant.id ? { ...m, working: undefined } : m)) };
        onChange(current, true);
      }
      endGeneration();
      if (shown.current === chatId) setLive(null);
      setStatus('idle');
    }
  }

  /** The model writes notes on the conversation, and it goes on from those. Returns the conversation with them added, or null if that failed. */
  async function summarizeConversation(base: Conversation, automatic: boolean): Promise<Conversation | null> {
    if (!choice) return null;
    const controller = startRun(base.id, choice.kind === 'local');
    const setStatus = (next: ChatStatus) => setRunStatus(base.id, next, controller);
    beginGeneration();
    try {
      const notes = await summarize(choice, base.messages, { contextSize: code && choice.kind === 'local' ? AGENT_CONTEXT : undefined });
      const note: Message = { id: newId(), role: 'assistant', content: notes, summary: true, modelName: choice.model.name };
      const updated: Conversation = { ...base, updatedAt: Date.now(), messages: [...base.messages, note] };
      onChange(updated, true);
      toast(automatic ? 'The memory was nearly full, so Quo summarised the earlier messages.' : 'Summarised. The conversation goes on from the notes.');
      return updated;
    } catch (error) {
      toast(error instanceof ApiError || error instanceof NativeError || error instanceof Error ? error.message : 'Couldn’t summarise the conversation.');
      return null;
    } finally {
      endGeneration();
      setStatus('idle');
    }
  }

  /** Puts the files back the way they were before the latest reply, and says what happened. */
  async function takeBack() {
    if (!code || !undo) return;
    try {
      const { restored, skipped } = await code.undo(undo.count);
      setUndo(null);
      const left = skipped.length ? ` ${skipped.join(', ')} changed since, so ${skipped.length === 1 ? 'it was' : 'they were'} left alone.` : '';
      toast(restored.length ? `Put back ${restored.join(', ')}.${left}` : `Nothing was put back.${left}`);
    } catch (error) {
      toast(error instanceof NativeError ? error.message : 'Couldn’t undo that.');
    }
  }

  // Moved to another model after a failure: run the message again on it.
  const modelId = choice?.model.id;
  useEffect(() => {
    if (!runAgain.current) return;
    runAgain.current = false;
    retry();
  }, [modelId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chat as it is now, for an undo that must not overwrite anything sent since.
  const latest = useRef(conversation);
  useEffect(() => {
    latest.current = conversation;
  }, [conversation]);

  /** What going back leaves behind in Code mode: the files stay as they are, and the take-back offer goes with its reply. */
  function afterCut(removed: Message[]): string {
    if (undo && removed.some(m => m.id === undo.messageId)) setUndo(null);
    setFailure(null);
    return changedFiles(removed) ? ' Files the agent changed stay as they are.' : '';
  }

  /** Sends an earlier message again, edited (with its files): the messages from it on are removed, and the chat goes on from there. */
  function editFrom(messageId: string, text: string) {
    if (!conversation || busy) return;
    const index = conversation.messages.findIndex(m => m.id === messageId);
    if (index < 0) return;
    const { conversation: base, removed } = cutFrom(conversation, index);
    const files = afterCut(removed);
    if (files) toast(files.trim());
    void run(base, text, false, conversation.messages[index].attachments);
  }

  /** Goes back to an earlier reply: the messages after it are removed, with a few seconds to undo. */
  function goBack(messageId: string) {
    if (!conversation || busy) return;
    const index = conversation.messages.findIndex(m => m.id === messageId);
    if (index < 0 || index === conversation.messages.length - 1) return;
    const { conversation: cut, removed } = cutFrom(conversation, index + 1);
    const files = afterCut(removed);
    onChange(cut, true);
    composer.current?.focus();
    toast(`Went back. ${removed.length} message${removed.length === 1 ? '' : 's'} removed.${files}`, {
      durationMs: 8000,
      action: {
        label: 'Undo',
        run: () => {
          const now = latest.current;
          if (now?.id === cut.id && now.messages.length === cut.messages.length) onChange(restoreCut(now, removed), true);
          else toast('The chat changed since, so it can’t be undone.');
        },
      },
    });
  }

  /** Regenerates the last reply (or retries a failed turn) with the current model. */
  function retry() {
    if (!conversation || busy) return;
    const list = conversation.messages;
    const lastUserIndex = list.map(m => m.role).lastIndexOf('user');
    if (lastUserIndex < 0) return;
    void run({ ...conversation, messages: list.slice(0, lastUserIndex) }, list[lastUserIndex].content, false, list[lastUserIndex].attachments);
  }

  async function copyLast() {
    const reply = [...messages].reverse().find(m => m.role === 'assistant' && !m.summary && m.content);
    if (!reply) return;
    try {
      await navigator.clipboard.writeText(reply.content);
      toast('Copied the last reply');
    } catch {
      toast('Couldn’t copy. Select the text and copy it instead.');
    }
  }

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
    },
    {
      newChat: () => onAction('new-chat'),
      stop,
      retry,
      copy: () => void copyLast(),
      summarize: () => conversation && void summarizeConversation(conversation, false),
      toggleCode: () => void codeMode.toggle(),
      togglePlan: () => void codeMode.togglePlan(),
      toggleThinking: () => chooseThinking(nextLevel(levels, thinking)),
      undo: () => void takeBack(),
      chooseFolder: () => void codeMode.changeFolder(),
      models: () => onAction('models'),
      keys: () => onAction('keys'),
    },
  );

  const send = async (text: string, attachments: Attachment[] = []) => {
    if (busy || !choice) return;
    let base = conversation;
    // Nearly full: make room first, as the person chose (it can be turned off in the memory menu).
    const full = usage ? ratio(usage) : null;
    if (base && autoSummarize() && full !== null && full >= SUMMARIZE_AT && modelMessages(base.messages).length >= MIN_MESSAGES) base = (await summarizeConversation(base, true)) ?? base;
    // A chat that worked in a folder before goes back to it. Otherwise the model decides whether a request needs one (open_project).
    const session = !code && attachments.length === 0 && chatProject(conversation?.id) ? await codeMode.resume() : null;
    void run(base, text, !conversation, attachments, session);
  };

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
        onStop={stop}
      />
    </>
  );
});
