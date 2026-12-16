// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';

async function load() {
  vi.resetModules();
  indexedDB = new IDBFactory();
  const store = await import('../../chat/store');
  const archive = await import('../archive');
  await store.saveConversation({ id: 'c1', title: 'This one', createdAt: 1, updatedAt: 2, messages: [{ id: 'm1', role: 'user', content: 'Earlier words in this chat' }] });
  await store.saveConversation({ id: 'c2', title: 'Another', createdAt: 1, updatedAt: 3, messages: [{ id: 'm2', role: 'user', content: 'Something else' }] });
  return archive;
}
let archive: Awaited<ReturnType<typeof load>>;
beforeEach(async () => {
  archive = await load();
});

it('reads this chat by "this", and another by its id, from the chats saved on the device', async () => {
  expect((await archive.runArchiveTool('read_chat', { id: 'this' }, { chatId: 'c1' })).text).toContain('Earlier words in this chat');
  expect((await archive.runArchiveTool('read_chat', { id: 'c2' }, { chatId: 'c1' })).text).toContain('Something else');
  expect((await archive.runArchiveTool('search_chats', { words: 'something' }, { chatId: 'c1' })).text).toContain('id c2');
});

it('says so for an id that isn’t a saved chat, whatever it looks like, and does nothing else', async () => {
  for (const id of ['nope', '../../etc/passwd', 'x'.repeat(5000), '']) {
    const result = await archive.runArchiveTool('read_chat', { id }, { chatId: 'c1' });
    expect(result.ok).toBe(false);
    expect(result.text.length).toBeLessThan(200);
  }
  expect((await archive.runArchiveTool('read_chat', { id: 'this' }, { chatId: null })).ok).toBe(false);
  expect((await archive.runArchiveTool('delete_chat', { id: 'c1' }, { chatId: 'c1' })).ok).toBe(false);
});
