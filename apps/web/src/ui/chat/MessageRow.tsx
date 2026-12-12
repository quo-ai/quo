import { memo } from 'react';
import { Check, Copy, CornerUpLeft, GitBranch, Pencil, RotateCcw, Undo2, Volume2, VolumeX } from 'lucide-react';
import type { GeneratedImage, Message } from '../../chat/types';
import { workingLabel } from '../../chat/working';
import { AgentSteps } from '../AgentSteps';
import { MessageAttachments } from '../Attachments';
import { Markdown } from '../Markdown';
import { EditMessage } from './EditMessage';
import { GeneratedImages } from './GeneratedImages';
import { Sources } from './Sources';
import { Thinking } from './Thinking';
import type { ChatAction } from './types';
import { ModelChange, ReplyWhere, whereOf, type Move } from './Where';

/**
 * One message of a chat, drawn again only when it or what is shown about it changes. While a reply is written the chat
 * changes many times a second, and every message, with its buttons and their icons, used to be drawn again each time
 * (measured in a chat of 80 messages: React and the icons were most of the page's work). What the rows do goes through
 * `RowActions`, the same object every time, so passing it never draws a row again.
 */
export interface RowActions {
  copy(message: Message): void;
  speak(message: Message): void;
  startEdit(id: string): void;
  cancelEdit(): void;
  edit(id: string, text: string): void;
  retry(): void;
  undo(): void;
  goBack(id: string): void;
  branch(id: string): void;
  remake(id: string, image: GeneratedImage, want: 'device' | 'cloud'): void;
  action(action: ChatAction): void;
}

export const UserMessage = memo(function UserMessage({ message, move, editing, later, busy, copied, act }: { message: Message; move: Move | undefined; editing: boolean; /** How many messages sending an edit removes. */ later: number; busy: boolean; copied: boolean; act: RowActions }) {
  return (
    <>
      {move && <ModelChange move={move} />}
      <article className="msg user">
        <MessageAttachments items={message.attachments ?? []} />
        {editing && !busy
          ? <EditMessage initial={message.content} later={later} onCancel={act.cancelEdit} onSend={text => act.edit(message.id, text)} />
          : (
            <>
              {message.content && <div className="bubble">{message.content}</div>}
              {!busy && message.content && (
                <div className="msg-actions">
                  <button className="icon-btn press" onClick={() => act.startEdit(message.id)} aria-label="Edit this message" title="Edit, and go on from here">
                    <Pencil size={15} />
                  </button>
                  <button className="icon-btn press" onClick={() => act.copy(message)} aria-label="Copy message" title="Copy">
                    {copied ? <Check size={16} color="var(--indigo)" /> : <Copy size={15} />}
                  </button>
                </div>
              )}
            </>
          )}
      </article>
    </>
  );
});

export const AssistantMessage = memo(function AssistantMessage({ message, isLast, streaming, busy, copied, speaking, canSpeak, undoCount, canRemake, act }: {
  message: Message;
  isLast: boolean;
  streaming: boolean;
  busy: boolean;
  copied: boolean;
  speaking: boolean;
  canSpeak: boolean;
  /** Files this reply changed that can be put back, or 0. */
  undoCount: number;
  canRemake: boolean;
  act: RowActions;
}) {
  return (
    <article className={`msg assistant${isLast ? ' last' : ''}${streaming ? ' live' : ''}${streaming && message.content ? ' streaming' : ''}`} data-where={whereOf(message)}>
      {message.steps?.length ? <AgentSteps steps={message.steps} live={streaming} /> : null}
      {undoCount > 0 && !busy && (
        <button type="button" className="chip undo-chip press" onClick={act.undo} title="Put the files back the way they were before this reply">
          <Undo2 size={14} /> Undo {undoCount === 1 ? 'the change' : `${undoCount} changes`}
        </button>
      )}
      {message.reasoning && <Thinking text={message.reasoning} live={streaming && !message.content} />}
      {message.content
        ? <Markdown text={message.content} live={streaming} />
        : streaming && !message.reasoning && !message.images?.length && !message.steps?.some(step => step.status === 'running') && <div className="typing" role="status" aria-label={workingLabel(message) || 'Working'}><span className="bar" /><span className="block" /><span className="typing-label">{workingLabel(message)}</span></div>}
      {message.images?.length ? <GeneratedImages images={message.images} actions={canRemake ? { busy, onRemake: (image, want) => act.remake(message.id, image, want), onGetModel: () => act.action('models') } : undefined} /> : null}
      {!streaming && message.sources?.length ? <Sources sources={message.sources} /> : null}
      {!streaming && message.content && (
        <div className="msg-actions">
          <button className="icon-btn press" onClick={() => act.copy(message)} aria-label="Copy reply" title="Copy">
            {copied ? <Check size={16} color="var(--indigo)" /> : <Copy size={15} />}
          </button>
          {canSpeak && (
            <button className="icon-btn press" onClick={() => act.speak(message)} aria-label={speaking ? 'Stop reading' : 'Read aloud'} title={speaking ? 'Stop reading' : 'Read aloud'}>
              {speaking ? <VolumeX size={15} color="var(--indigo)" /> : <Volume2 size={15} />}
            </button>
          )}
          {isLast && (
            <button className="icon-btn press" onClick={act.retry} aria-label="Try again" title="Try again">
              <RotateCcw size={15} />
            </button>
          )}
          {!isLast && !busy && (
            <button className="icon-btn press" onClick={() => act.goBack(message.id)} aria-label="Go back to this reply" title="Go back to here: the messages after this reply are removed">
              <CornerUpLeft size={15} />
            </button>
          )}
          {!busy && (
            <button className="icon-btn press" onClick={() => act.branch(message.id)} aria-label="Branch from this reply" title="Branch: a new chat that starts with the messages up to here">
              <GitBranch size={15} />
            </button>
          )}
          <ReplyWhere message={message} />
        </div>
      )}
    </article>
  );
});
