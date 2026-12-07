import { beforeEach, describe, expect, it } from 'vitest';
import { isRunning, offlineBusyElsewhere, resetRuns, runStatus, setRunStatus, startRun, stopRun, whenIdle } from '../runs';
import { linkedController } from '../../cloud/cloudEngine';

describe('replies in several chats at once', () => {
  beforeEach(() => resetRuns());

  it('belong to their own chat: each starts, moves on, stops and ends alone', () => {
    const a = startRun('a', false);
    const b = startRun('b', false);
    setRunStatus('a', 'loading', a);
    expect([runStatus('a'), runStatus('b'), runStatus('c')]).toEqual(['loading', 'generating', 'idle']);
    stopRun('a');
    expect([a.signal.aborted, b.signal.aborted]).toEqual([true, false]);
    setRunStatus('a', 'idle', a);
    expect([isRunning('a'), isRunning('b')]).toEqual([false, true]);
  });

  it('ignore an older reply finishing after a newer one started in the same chat', () => {
    const first = startRun('a', false);
    const second = startRun('a', false);
    setRunStatus('a', 'idle', first);
    expect(isRunning('a')).toBe(true);
    setRunStatus('a', 'idle', second);
    expect(isRunning('a')).toBe(false);
  });

  it('know when the offline engine is answering another chat, and say when a chat is done', () => {
    const local = startRun('a', true);
    expect(offlineBusyElsewhere('b')).toBe(true);
    expect(offlineBusyElsewhere(undefined)).toBe(true); // a new chat
    expect(offlineBusyElsewhere('a')).toBe(false);
    const done: string[] = [];
    whenIdle('a', () => done.push('a'));
    whenIdle('c', () => done.push('c')); // nothing running there: at once
    expect(done).toEqual(['c']);
    setRunStatus('a', 'idle', local);
    expect(done).toEqual(['c', 'a']);
    expect(offlineBusyElsewhere('b')).toBe(false);
  });

  it('stop a cloud request only with its own chat, never because another one started', () => {
    const chatA = new AbortController();
    const chatB = new AbortController();
    const requestA = linkedController(chatA.signal);
    const requestB = linkedController(chatB.signal);
    chatB.abort();
    expect([requestA.signal.aborted, requestB.signal.aborted]).toEqual([false, true]);
    const stopped = new AbortController();
    stopped.abort();
    expect(linkedController(stopped.signal).signal.aborted).toBe(true);
  });
});

describe('telling the desktop app how many replies run', () => {
  it('reports the count each time it changes, so restarting into an update can wait for them', () => {
    const counts: number[] = [];
    const holder = globalThis as unknown as { window?: unknown };
    const before = holder.window;
    holder.window = { quoDesktop: { updates: { busy: async (count: number) => void counts.push(count) } } };
    try {
      resetRuns();
      const a = startRun('a', false);
      startRun('b', false);
      setRunStatus('a', 'loading', a); // the same count: not reported again
      setRunStatus('a', 'idle', a);
      setRunStatus('b', 'idle');
      expect(counts).toEqual([1, 2, 1, 0]);
    } finally {
      holder.window = before;
    }
  });
});

