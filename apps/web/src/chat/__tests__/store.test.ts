// @vitest-environment node
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../types';

// A fresh in-memory database, and fresh modules, for every test.
async function load() {
  vi.resetModules();
  indexedDB = new IDBFactory();
  return import('../store');
}
let store: Awaited<ReturnType<typeof load>>;
beforeEach(async () => {
  store = await load();
});

const PICTURE = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
const MADE = `data:image/png;base64,${'B'.repeat(6000)}`;

const chat = (): Conversation => ({
  id: 'c1',
  title: 'Pictures',
  createdAt: 1,
  updatedAt: 1,
  messages: [
    { id: 'u1', role: 'user', content: 'Look at these', attachments: [
      { id: 'a1', kind: 'image', name: 'photo.jpg', dataUrl: PICTURE, width: 640, height: 480 },
      { id: 'a2', kind: 'document', name: 'notes.pdf', text: 'Some notes from the document.' },
    ] },
    { id: 'r1', role: 'assistant', content: 'Here is one', images: [{ id: 'i1', prompt: 'a lighthouse', aspect: '1:1', status: 'done', dataUrl: MADE }] },
    { id: 'u2', role: 'user', content: 'Thanks' },
  ],
});

describe('a chat that is not open', () => {
  it('is kept without its pictures and document text, marked held; a chat with none is the same object', () => {
    const original = chat();
    const light = store.lighten(original);
    const [user, reply, plain] = light.messages;
    expect(user.attachments).toEqual([
      { id: 'a1', kind: 'image', name: 'photo.jpg', width: 640, height: 480, held: { chars: 0 } },
      { id: 'a2', kind: 'document', name: 'notes.pdf', held: { chars: 29 } },
    ]);
    expect(reply.images).toEqual([{ id: 'i1', prompt: 'a lighthouse', aspect: '1:1', status: 'done', held: true }]);
    expect(plain).toBe(original.messages[2]); // nothing held back: the same message
    expect(store.isHeld(light)).toBe(true);
    const words: Conversation = { id: 'c2', title: 'Words', createdAt: 1, updatedAt: 1, messages: [{ id: 'm', role: 'user', content: 'hi' }] };
    expect(store.lighten(words)).toBe(words);
  });

  it('is listed held, and read whole when it is opened', async () => {
    await store.saveConversation(chat());
    const [listed] = await store.listChats();
    expect(store.isHeld(listed)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(PICTURE);
    expect(await store.whole(listed)).toEqual(chat());
  });

  it('keeps every picture when it is saved held, with what changed in it, and never saves the mark', async () => {
    await store.saveConversation(chat());
    const [listed] = await store.listChats();
    const edited: Conversation = { ...listed, title: 'Renamed', messages: [...listed.messages, { id: 'r2', role: 'assistant', content: 'You’re welcome' }] };
    await store.saveConversation(edited);
    const saved = await store.getConversation('c1');
    expect(saved?.title).toBe('Renamed');
    expect(saved?.messages).toHaveLength(4);
    expect(saved?.messages[0].attachments?.[0].dataUrl).toBe(PICTURE);
    expect(saved?.messages[0].attachments?.[1].text).toBe('Some notes from the document.');
    expect(saved?.messages[1].images?.[0].dataUrl).toBe(MADE);
    expect(JSON.stringify(saved)).not.toContain('held');
  });

  it('comes back whole when a deleted chat is put back', async () => {
    await store.saveConversation(chat());
    const [listed] = await store.listChats();
    const deleted = await store.deleteConversation('c1');
    expect(await store.getConversation('c1')).toBeUndefined();
    await store.saveConversation(deleted ?? listed);
    expect(await store.getConversation('c1')).toEqual(chat());
  });
});
