import { describe, expect, it } from 'vitest';
import { describeDone } from '../../agent/describe';
import { runWebTool } from '../run';

describe('a page the person didn’t let a chat open', () => {
  it('comes back as declined, their choice, not as the model failing', async () => {
    const holder = globalThis as unknown as { window?: unknown };
    const before = holder.window;
    holder.window = { quoDesktop: { web: { read: async () => ({ error: { code: 'denied', message: 'The user didn’t allow opening a page on example.com.' } }) } } };
    try {
      const result = await runWebTool('chat-1', 'fetch_url', { url: 'https://example.com/x' }, false);
      expect(result).toMatchObject({ ok: false, display: { kind: 'fetch', denied: true, url: 'https://example.com/x' } });
      expect(describeDone('fetch_url', { url: 'https://example.com/x' }, result)).toMatchObject({ status: 'declined', title: 'You declined opening a page on example.com' });
    } finally {
      holder.window = before;
    }
  });
});
