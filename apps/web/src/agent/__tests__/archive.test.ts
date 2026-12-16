import { describe, expect, it } from 'vitest';
import type { Conversation, Message } from '../../chat/types';
import { readChat, searchChats } from '../archive';

const DAY = 24 * 60 * 60 * 1000;
const at = (date: string) => Date.parse(`${date}T12:00:00Z`);
const PICTURE = `data:image/jpeg;base64,${'A'.repeat(5000)}`;

const chat = (id: string, title: string, date: string, messages: Partial<Message>[]): Conversation => ({
  id, title, createdAt: at(date), updatedAt: at(date) + DAY, messages: messages.map((m, i) => ({ id: `${id}-${i}`, role: i % 2 ? 'assistant' : 'user', content: '', ...m }) as Message),
});

const CHATS = [
  chat('c1', 'Vite build', '2026-12-01', [{ content: 'How do I change the vite config target?' }, { content: 'Set build.target in vite.config.ts.', modelName: 'GPT-6 Luna' }]),
  chat('c2', 'Holiday plan', '2026-12-05', [{ content: 'Plan two days in Lisbon', attachments: [{ id: 'a', kind: 'image', name: 'map.jpg', dataUrl: PICTURE }, { id: 'b', kind: 'document', name: 'notes.pdf', text: 'SECRET DOCUMENT TEXT' }] }, { content: 'Day one: Alfama.', images: [{ id: 'i', prompt: 'a tram in Lisbon', aspect: '4:3', status: 'done', dataUrl: PICTURE }] }]),
  chat('c3', 'Fix the vite tests', '2026-12-10', [{ content: 'The vite tests fail' }, { content: 'Fixed.', steps: [{ id: 's', tool: 'run_command', title: 'Ran npm test', status: 'done', detail: { kind: 'output', body: 'FULL COMMAND OUTPUT' } }] }]),
];

describe('searching the person’s saved chats', () => {
  it('finds the chats with all the words, newest first, with excerpts and their message numbers', () => {
    const result = searchChats(CHATS, { words: 'Vite' }, 'c3');
    expect(result.ok).toBe(true);
    expect(result.text.indexOf('Fix the vite tests')).toBeLessThan(result.text.indexOf('Vite build'));
    expect(result.text).toContain('(this chat)');
    expect(result.text).toContain('message 1 (user)');
    expect(result.text).not.toContain('Holiday plan');
    expect(searchChats(CHATS, { words: 'vite target' }, null).display).toMatchObject({ found: 1, titles: ['Vite build'] });
  });

  it('lists chats by date, and takes words and dates together', () => {
    expect(searchChats(CHATS, { from: '2026-12-04', to: '2026-12-06' }, null).display).toMatchObject({ found: 1, titles: ['Holiday plan'] });
    expect(searchChats(CHATS, { words: 'vite', from: '2026-12-09' }, null).display).toMatchObject({ found: 1, titles: ['Fix the vite tests'] });
    expect(searchChats(CHATS, { words: 'nothing like this' }, null).text).toMatch(/^No saved chat matches/);
  });

  it('needs words or days, and days as YYYY-MM-DD', () => {
    expect(searchChats(CHATS, {}, null).ok).toBe(false);
    expect(searchChats(CHATS, { from: 'yesterday' }, null).ok).toBe(false);
    expect(searchChats(CHATS, { words: 'vite', to: '2026-13-45' }, null).ok).toBe(false);
  });

  it('gives at most eight chats and two excerpts each, however many match and however long the words', () => {
    const many = Array.from({ length: 30 }, (_, i) => chat(`m${i}`, `Chat ${i}`, '2026-11-01', [{ content: 'alpha '.repeat(50) }, { content: 'alpha again' }, { content: 'alpha and more' }]));
    const result = searchChats(many, { words: `alpha ${'x'.repeat(5000)}` }, null);
    expect(result.text).toMatch(/^No saved chat/); // every word must be there
    const found = searchChats(many, { words: 'alpha' }, null);
    expect(found.display).toMatchObject({ found: 8 });
    expect(found.text.match(/ {2}message /g)).toHaveLength(16);
    expect(found.text.length).toBeLessThan(6000);
  });

  it('never gives the contents of pictures, documents or command output, only their names, prompts and titles', () => {
    const result = searchChats(CHATS, { words: 'lisbon' }, null);
    expect(result.text).not.toContain('base64');
    expect(result.text).not.toContain('SECRET DOCUMENT TEXT');
  });
});

describe('reading one of them', () => {
  it('gives the messages numbered, with who said them, the pictures and files by name, and steps by title', () => {
    const result = readChat(CHATS[1], {});
    expect(result.text).toContain('Messages 1–2 of 2');
    expect(result.text).toContain('[1] User');
    expect(result.text).toContain('(attached: map.jpg, notes.pdf)');
    expect(result.text).toContain('(made a picture: a tram in Lisbon)');
    expect(result.text).not.toContain('base64');
    expect(result.text).not.toContain('SECRET DOCUMENT TEXT');
    expect(readChat(CHATS[2], {}).text).toContain('Ran npm test');
    expect(readChat(CHATS[2], {}).text).not.toContain('FULL COMMAND OUTPUT');
  });

  it('gives the newest part first within its limit, says how to go back, and reads on from a message number', () => {
    const long = chat('long', 'Long one', '2026-12-01', Array.from({ length: 60 }, (_, i) => ({ content: `Message ${i + 1}: ${'words '.repeat(60)}` })));
    const newest = readChat(long, {});
    expect(newest.text).toContain('of 60');
    expect(newest.text).toContain('[60]');
    expect(newest.text).toMatch(/Earlier: read_chat from \d+\./);
    expect(newest.text.length).toBeLessThan(10_000 + 500);
    const start = readChat(long, { from: 1 });
    expect(start.text).toContain('[1]');
    expect(start.text).toMatch(/Later: read_chat from \d+\./);
    // Offline models, whose windows are small, get less.
    expect(readChat(long, {}, true).text.length).toBeLessThan(4_000 + 500);
  });

  it('clips one very long message, and takes odd numbers and types without failing', () => {
    const huge = chat('huge', 'Huge', '2026-12-01', [{ content: 'y'.repeat(200_000) }]);
    const result = readChat(huge, {});
    expect(result.text.length).toBeLessThan(3_000);
    expect(result.text).toContain('more characters');
    expect(readChat(CHATS[0], { from: -5 }).text).toContain('[1]');
    expect(readChat(CHATS[0], { from: 999 }).text).toContain('Messages 2–2 of 2');
    expect(readChat(CHATS[0], { from: '1; drop' as unknown as number }).text).toContain('Messages 1–2 of 2');
  });
});
