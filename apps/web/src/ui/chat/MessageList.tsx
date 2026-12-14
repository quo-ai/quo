import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type UIEvent } from 'react';
import { Layers } from 'lucide-react';
import type { CodeSession } from '../../agent/session';
import { laterMessages } from '../../chat/rewind';
import type { GeneratedImage, Message } from '../../chat/types';
import type { ModelChoice } from '../../models';
import { isClaudeAgent } from '../../providers/claudeAgent';
import { greeting, pickStarters, type StarterMode } from '../../chat/starters';
import { STANDALONE } from '../../standalone';
import { canSpeak } from '../../voice/readAloud';
import { Markdown } from '../Markdown';
import { QuoMark } from '../QuoMark';
import { toast } from '../Toasts';
import { FailureCard } from './FailureCard';
import type { ChatAction, Failure, Undoable } from './types';
import { useReadAloud } from './useReadAloud';
import { moves } from './Where';
import { AssistantMessage, UserMessage, type RowActions } from './MessageRow';
import { useEarlier } from './useEarlier';

interface MessageListProps {
  conversationId: string | undefined;
  messages: Message[];
  busy: boolean;
  choice: ModelChoice | null;
  code: CodeSession | null;
  failure: Failure | null;
  offlineReady: boolean;
  signedIn: boolean;
  undo: Undoable | null;
  scroller: RefObject<HTMLDivElement | null>;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  onSuggest: (prompt: string) => void;
  onRetry: () => void;
  onUndo: () => void;
  /** Send an earlier message again, edited: the messages after it go (Chat.tsx). */
  onEdit: (messageId: string, text: string) => void;
  /** Makes a reply's picture again, on this computer or in the cloud. */
  onRemakeImage?: (messageId: string, image: GeneratedImage, want: 'device' | 'cloud') => void;
  /** Go back to an earlier reply: the messages after it go, with a moment to undo. */
  onGoBack: (messageId: string) => void;
  /** A new chat from the messages up to this reply (chat/export.ts). */
  onBranch: (messageId: string) => void;
  /** Code mode could start here (the desktop app, a model that can use tools): starters mix in things to build. */
  canBuild?: boolean;
  onAction: (action: ChatAction) => void;
}

function intro(choice: ModelChoice | null, code: CodeSession | null): string {
  if (!choice) return 'Choose a model to start.';
  if (code) {
    const notes = code.info.instructions ? ` It follows the notes in ${code.info.instructions.file}.` : '';
    const privacy = choice.kind === 'local' ? ` ${choice.model.name} runs here, so your code never leaves this computer.` : '';
    const git = code.info.git?.branch ? ` (on ${code.info.git.branch}${code.info.git.changed ? `, ${code.info.git.changed} changed file${code.info.git.changed === 1 ? '' : 's'}` : ''})` : '';
    return `Working in ${code.project.name}${git}.${notes}${privacy} Ask about the code, or ask for a change. ${code.plan ? 'Plan mode is on: nothing is changed or run.' : 'Nothing is changed or run without your OK.'}`;
  }
  if (choice.kind === 'own') {
    if (isClaudeAgent(choice.provider)) return `${choice.model.name} runs through your Claude Code login, on your Claude plan. Your messages go from this computer to Anthropic, not through Quo.`;
    const where = choice.provider.custom ? `on ${choice.provider.name}, a server of your own` : `on your ${choice.provider.name} account`;
    return `${choice.model.name} runs ${where}. Your messages go straight from this computer to ${choice.provider.name}, not through Quo.`;
  }
  if (choice.kind === 'cloud') return `${choice.model.name} answers in the cloud${choice.model.free ? ', free every day' : ''}. For complete privacy, switch to an offline model anytime.`;
  return `${choice.model.name} runs on this device. Nothing you type leaves it.${choice.kind === 'local' && choice.model.vision ? ' Attach photos and documents with the paperclip.' : ''}`;
}

/** The conversation: a greeting with starters when it's empty, then every message, then a failed turn's next steps. */
export function MessageList({ conversationId, messages, busy, choice, code, failure, offlineReady, signedIn, undo, scroller, onScroll, onSuggest, onRetry, onUndo, onEdit, onRemakeImage, onGoBack, onBranch, canBuild = false, onAction }: MessageListProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => setEditingId(null), [conversationId]);
  const speech = useReadAloud(conversationId);
  const lastId = messages[messages.length - 1]?.id;
  const moved = useMemo(() => moves(messages), [messages]);
  // A long chat opens with its newest messages; earlier ones are drawn as the person scrolls up (useEarlier.ts).
  const earlier = useEarlier(conversationId, messages.length, scroller);
  // A new set of starters for each empty chat, steady while it is on screen (the memo only changes with the chat or where it is).
  const empty = messages.length === 0;
  const mode: StarterMode = code ? 'project' : canBuild ? 'mixed' : 'chat';
  const hello = useMemo(() => {
    const seed = `${conversationId ?? 'new'}:${Math.random().toString(36).slice(2)}`;
    return { title: greeting(new Date(), seed, Boolean(code)), starters: pickStarters(mode, seed, 4, !STANDALONE) };
  }, [conversationId, mode, empty]); // eslint-disable-line react-hooks/exhaustive-deps

  async function copy(message: Message) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      setTimeout(() => setCopiedId(id => (id === message.id ? null : id)), 1500);
    } catch {
      toast('Couldn’t copy. Select the text and copy it instead.');
    }
  }

  // What the rows do, the same object every time (MessageRow.tsx); it calls the newest of these.
  const latest = useRef({ copy, speech, onEdit, onRetry, onUndo, onGoBack, onBranch, onRemakeImage, onAction });
  useLayoutEffect(() => {
    latest.current = { copy, speech, onEdit, onRetry, onUndo, onGoBack, onBranch, onRemakeImage, onAction };
  });
  const act = useMemo<RowActions>(() => ({
    copy: message => void latest.current.copy(message),
    speak: message => latest.current.speech.toggle(message),
    startEdit: id => setEditingId(id),
    cancelEdit: () => setEditingId(null),
    edit: (id, text) => {
      setEditingId(null);
      latest.current.onEdit(id, text);
    },
    retry: () => latest.current.onRetry(),
    undo: () => latest.current.onUndo(),
    goBack: id => latest.current.onGoBack(id),
    branch: id => latest.current.onBranch(id),
    remake: (id, image, want) => latest.current.onRemakeImage?.(id, image, want),
    action: action => latest.current.onAction(action),
  }), []);
  const canSpeakNow = speech.voicesReady && canSpeak();

  return (
    <div className={`messages${messages.length === 0 ? ' empty' : ''}`} ref={scroller} onScroll={event => { onScroll(event); earlier.onScroll(event.currentTarget); }}>
      {messages.length === 0 && (
        <div className="hello">
          <QuoMark />
          <h1>{hello.title}</h1>
          <p>{intro(choice, code)}</p>
          <div className="suggestions">
            {hello.starters.map((s, index) => (
              <button key={s.title} className="suggestion glass press" style={{ '--i': index } as React.CSSProperties} onClick={() => onSuggest(s.prompt)} disabled={busy || !choice}>
                <strong>{s.title}</strong>
                <span>{s.detail}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {earlier.from > 0 && <button type="button" className="earlier btn btn-glass press" onClick={earlier.more}>Show earlier messages</button>}
      {messages.slice(earlier.from).map((message, shownIndex) => {
        const index = earlier.from + shownIndex;
        const isLast = message.id === lastId;
        if (message.role === 'user') {
          const editing = editingId === message.id;
          return <UserMessage key={message.id} message={message} move={moved.get(message.id)} editing={editing} later={editing ? laterMessages(messages, index) : 0} busy={busy} copied={copiedId === message.id} act={act} />;
        }
        if (message.summary) {
          return (
            <details key={message.id} className="summary-note">
              <summary><Layers size={14} /> Earlier messages summarised</summary>
              <Markdown text={message.content} muted />
            </details>
          );
        }
        return (
          <AssistantMessage
            key={message.id}
            message={message}
            isLast={isLast}
            streaming={isLast && busy}
            busy={busy}
            copied={copiedId === message.id}
            speaking={speech.speakingId === message.id}
            canSpeak={canSpeakNow}
            undoCount={undo?.messageId === message.id ? undo.count : 0}
            canRemake={Boolean(onRemakeImage)}
            act={act}
          />
        );
      })}

      {failure && !busy && <FailureCard failure={failure} offlineReady={offlineReady} signedIn={signedIn} onAction={onAction} onRetry={onRetry} />}
    </div>
  );
}
