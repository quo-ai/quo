import { Paperclip, Pencil, X } from 'lucide-react';
import type { ComposerQueue } from './Composer';

/**
 * Messages waiting while a reply runs (chat/queue.ts), above the message box: each can be taken back to edit or removed,
 * and Send now stops the reply and sends them at once (as Claude Code's Ctrl+Enter does).
 */
export function QueuedMessages({ queue }: { queue: ComposerQueue }) {
  if (!queue.items.length) return null;
  return (
    <div className="queued glass" role="status" aria-live="polite">
      <div className="queued-head">
        <span>{queue.steering ? 'Queued: Quo reads it after its current step' : 'Queued: sent when the reply ends'}</span>
        <button type="button" className="btn-link" onClick={queue.onSendNow} title="Stop the reply and send these now">Send now</button>
      </div>
      <ul>
        {queue.items.map(item => (
          <li key={item.id}>
            <span className="queued-text">{item.text || (item.attachments.length === 1 ? '1 file' : `${item.attachments.length} files`)}</span>
            {item.attachments.length > 0 && <Paperclip size={13} aria-label={`${item.attachments.length} attached`} />}
            <button type="button" className="icon-btn press" onClick={() => queue.onEdit(item.id)} aria-label="Edit it" title="Back to the message box">
              <Pencil size={13} />
            </button>
            <button type="button" className="icon-btn press" onClick={() => queue.onRemove(item.id)} aria-label="Remove it" title="Remove it">
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
