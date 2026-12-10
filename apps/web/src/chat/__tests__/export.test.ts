import { describe, expect, it } from 'vitest';
import { branchChat, chatToMarkdown, exportName } from '../export';
import type { Conversation } from '../types';

const chat: Conversation = {
  id: 'c1', title: 'Fix the login tests', createdAt: 1, updatedAt: 2,
  messages: [
    { id: 'u1', role: 'user', content: 'Why does login fail?', attachments: [{ id: 'a', kind: 'image', name: 'shot.png', dataUrl: 'data:image/png;base64,AAAA' }, { id: 'b', kind: 'document', name: 'notes.md', text: 'secret notes text' }] },
    { id: 'r1', role: 'assistant', content: 'The token expires early.', reasoning: 'Private chain of thought', own: 'Anthropic', modelName: 'Claude Opus 5.5', served: 'claude-opus-5-5', steps: [{ id: 's1', tool: 'read_file', title: 'Read src/auth.ts, lines 1–80 of 200', status: 'done' }, { id: 's2', tool: 'user', title: 'You', status: 'done', text: 'also check the tests' }], sources: [{ url: 'https://example.com/jwt', title: 'JWT expiry' }], images: [{ id: 'i1', prompt: 'a diagram of the flow', aspect: '1:1', status: 'done', dataUrl: 'data:image/png;base64,BBBB' }] },
    { id: 'u2', role: 'user', content: 'Fix it.' },
    { id: 'r2', role: 'assistant', content: 'Half done', cloud: true, modelName: 'GPT-6 Luna', stopped: true, working: true },
    { id: 'r3', role: 'assistant', content: '', modelName: 'Qwen3.5 4B' },
  ],
};

describe('a chat saved as a file', () => {
  const text = chatToMarkdown(chat, new Date('2026-12-10T12:00:00'));

  it('has the title, each message under who wrote it and where, in order', () => {
    expect(text.startsWith('# Fix the login tests\n\nSaved from Quo on 2026-12-10.\n\n## You\n\nWhy does login fail?')).toBe(true);
    expect(text).toContain('## Claude Opus 5.5 (your Anthropic key)\n\nThe token expires early.');
    expect(text).toContain('## GPT-6 Luna (Quo’s cloud)\n\nHalf done\n\n(Stopped before it finished.)');
    expect(text.indexOf('## You\n\nFix it.')).toBeGreaterThan(text.indexOf('The token expires early.'));
  });

  it('names what was attached, lists the steps, the pictures made and the sources', () => {
    expect(text).toContain('Attached: shot.png, notes.md');
    expect(text).toContain('Steps:\n- Read src/auth.ts, lines 1–80 of 200');
    expect(text).toContain('Image made: a diagram of the flow');
    expect(text).toContain('Sources:\n- JWT expiry: https://example.com/jwt');
  });

  it('leaves out the files’ contents, the pictures themselves, the thinking and empty messages', () => {
    for (const absent of ['secret notes text', 'base64', 'Private chain of thought', 'Qwen3.5 4B', 'also check the tests']) expect(text).not.toContain(absent);
  });

  it('gets a file name from the title, whatever is in it', () => {
    expect(exportName('Fix the login tests')).toBe('quo-fix-the-login-tests.md');
    expect(exportName('../../etc/passwd')).toBe('quo-etc-passwd.md');
    expect(exportName('  ¿Qué es C:\\Windows\\system32?  ')).toBe('quo-que-es-c-windows-system32.md');
    expect(exportName('日本語のチャット')).toBe('quo-日本語のチャット.md');
    expect(exportName('???')).toBe('quo-chat.md');
    expect(exportName('a'.repeat(300)).length).toBeLessThanOrEqual(68);
  });
});

describe('a chat branched from a reply', () => {
  it('is a new chat with the messages up to that reply, under ids of its own, and leaves the first one alone', () => {
    const before = JSON.stringify(chat);
    const branch = branchChat(chat, 'r1', 5000)!;
    expect(branch.id).not.toBe(chat.id);
    expect(branch).toMatchObject({ title: 'Fix the login tests (branch)', createdAt: 5000, updatedAt: 5000 });
    expect(branch.messages.map(message => message.content)).toEqual(['Why does login fail?', 'The token expires early.']);
    expect(branch.messages.every((message, i) => message.id !== chat.messages[i].id)).toBe(true);
    expect(branch.messages[1].steps).toEqual(chat.messages[1].steps);
    expect(JSON.stringify(chat)).toBe(before);
  });

  it('does not carry over a reply as still being written, name a branch of a branch twice, or branch from a message that isn’t there', () => {
    const branch = branchChat(chat, 'r2')!;
    expect(branch.messages.at(-1)).toMatchObject({ content: 'Half done', stopped: true });
    expect('working' in branch.messages.at(-1)!).toBe(false);
    expect(branchChat(branch, branch.messages[0].id)!.title).toBe('Fix the login tests (branch)');
    expect(branchChat({ ...chat, title: 't'.repeat(200) }, 'u1')!.title).toHaveLength(80);
    expect(branchChat(chat, 'nope')).toBeNull();
  });
});
