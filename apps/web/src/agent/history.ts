import { MAX_REMOTE_IMAGES } from '../../shared/content';
import { DEFAULT_IMAGE_PROMPT, userText } from '../chat/context';
import type { Message } from '../chat/types';
import { modelText } from '../images/tags';
import type { AgentMessage } from './types';

/**
 * The chat so far as Code mode's conversation. The person's messages keep what they attached: documents as text, the
 * same as in a chat (chat/context.ts), and images for models that take them here (the person's own key and Claude
 * Agent), the newest MAX_REMOTE_IMAGES of them. An image that isn't sent is named in a note, so the model knows it was
 * there and can say it can't see it, instead of the picture disappearing without a word.
 */

type ChatMessage = Pick<Message, 'role' | 'content' | 'attachments' | 'images' | 'steps' | 'stopped'>;

const safeName = (name: string) => name.replace(/[[\]\n]/g, ' ').slice(0, 120);

export function agentHistory(messages: ChatMessage[], takesImages: boolean): AgentMessage[] {
  let room = takesImages ? MAX_REMOTE_IMAGES : 0;
  const out: AgentMessage[] = [];
  // From the newest back, so the images that go are the newest ones.
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== 'user') {
      const text = modelText(message);
      if (text) out.unshift({ role: message.role, content: text });
      continue;
    }
    const attached = (message.attachments ?? []).filter(item => item.kind === 'image' && item.dataUrl);
    const sent = room > 0 ? attached.slice(-room) : [];
    room -= sent.length;
    const notes = attached
      .filter(item => !sent.includes(item))
      .map(item => (takesImages ? `[An earlier image, ${safeName(item.name)}, was left out to save space.]` : `[The user attached an image, ${safeName(item.name)}, but images can’t be sent to you here.]`));
    const text = userText(message);
    const content = [text || (sent.length ? DEFAULT_IMAGE_PROMPT : ''), ...notes].filter(Boolean).join('\n\n');
    if (!content && !sent.length) continue;
    out.unshift({ role: 'user', content, ...(sent.length ? { images: sent.map(item => item.dataUrl!) } : {}) });
  }
  return out;
}
