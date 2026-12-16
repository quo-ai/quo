import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodeSession } from '../session';

// When a Code session ends (agent/session.ts): never under a reply still working in it, unless the person takes the
// folder away. A stand-in for the desktop app answers like it does, "That Code session has ended." once it has.

let ended: string[];
let calls: string[];

beforeEach(() => {
  ended = [];
  calls = [];
  const live = new Set<string>();
  let next = 0;
  const agent = {
    start: async () => {
      const sessionId = `s${++next}`;
      live.add(sessionId);
      return { ok: { sessionId, name: 'app', platform: 'linux', tools: ['read_file'], planTools: ['read_file'], instructions: null } };
    },
    tool: async (sessionId: string, name: string) => {
      calls.push(`${sessionId}:${name}`);
      return live.has(sessionId) ? { ok: { ok: true, text: 'the file' } } : { error: { code: 'no_session', message: 'That Code session has ended.' } };
    },
    end: async (sessionId: string) => {
      ended.push(sessionId);
      live.delete(sessionId);
      return { ok: undefined };
    },
    abort: async () => ({ ok: undefined }),
  };
  (globalThis as { window?: unknown }).window = { quoDesktop: { platform: 'linux', version: '1.9.4', agent } };
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

const open = () => CodeSession.start({ id: 'p1', name: 'app' });

describe('a Code session a reply is working in', () => {
  it('ends at once when no reply is working in it', async () => {
    const session = await open();
    session.end();
    expect(ended).toEqual(['s1']);
    expect(session.closed).toBe(true);
    session.end();
    expect(ended).toEqual(['s1']);
  });

  it('stays open for the reply when the chat is left, the folder or model changes, and ends when the reply does', async () => {
    const session = await open();
    const release = session.use();
    session.end();
    expect(ended).toEqual([]);
    expect(await session.run('read_file', { path: 'README.md' })).toEqual({ ok: true, text: 'the file' });
    release();
    expect(ended).toEqual(['s1']);
    release(); // twice is once
    expect(ended).toEqual(['s1']);
  });

  it('waits for the last of several replies', async () => {
    const session = await open();
    const first = session.use();
    const second = session.use();
    session.end();
    first();
    first();
    expect(ended).toEqual([]);
    second();
    expect(ended).toEqual(['s1']);
  });

  it('goes on when its chat is on screen again before the reply ended', async () => {
    const session = await open();
    const release = session.use();
    session.end();
    expect(session.keep()).toBe(true);
    release();
    expect(ended).toEqual([]);
    expect(session.closed).toBe(false);
    session.end();
    expect(ended).toEqual(['s1']);
    expect(session.keep()).toBe(false); // too late: a new one is started instead
  });

  it('ends at once when the person takes the folder away, and the reply is told so without asking the desktop app', async () => {
    const session = await open();
    const release = session.use();
    session.takeAway();
    expect(ended).toEqual(['s1']);
    const result = await session.run('read_file', { path: 'README.md' });
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/took the folder away from this chat/);
    expect(result.text).not.toMatch(/session has ended/);
    expect(calls).toEqual([]);
    release();
    expect(ended).toEqual(['s1']);
  });

  it('keeps sessions of different chats apart', async () => {
    const first = await open();
    const second = await open();
    const release = first.use();
    second.end();
    expect(ended).toEqual(['s2']);
    expect(await first.run('read_file', {})).toEqual({ ok: true, text: 'the file' });
    release();
    expect(ended).toEqual(['s2']);
    first.end();
    expect(ended).toEqual(['s2', 's1']);
  });
});
