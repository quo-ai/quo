import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_MS, paced } from '../pace';
import type { Conversation } from '../types';

const chat = (content: string): Conversation => ({ id: 'c', title: 'Chat', createdAt: 0, updatedAt: 0, messages: [{ id: 'm', role: 'assistant', content }] });

describe('a reply reaching the page as it is written', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('arrives at most every STREAM_MS, always the newest', () => {
    const seen: [string, boolean][] = [];
    const publish = paced((conversation, persist) => seen.push([conversation.messages[0].content, persist]));
    publish(chat('a'), false);
    publish(chat('ab'), false);
    publish(chat('abc'), false);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(STREAM_MS);
    expect(seen).toEqual([['abc', false]]);
    publish(chat('abcd'), false);
    vi.advanceTimersByTime(STREAM_MS);
    expect(seen).toEqual([['abc', false], ['abcd', false]]);
  });

  it('saves at once, and nothing waiting lands after the save', () => {
    const seen: [string, boolean][] = [];
    const publish = paced((conversation, persist) => seen.push([conversation.messages[0].content, persist]));
    publish(chat('partial'), false);
    publish(chat('finished'), true);
    vi.advanceTimersByTime(STREAM_MS * 4);
    expect(seen).toEqual([['finished', true]]);
  });

  it('drops what is waiting when the chat goes away', () => {
    const seen: string[] = [];
    const publish = paced(conversation => seen.push(conversation.messages[0].content));
    publish(chat('partial'), false);
    publish.cancel();
    vi.advanceTimersByTime(STREAM_MS * 4);
    expect(seen).toEqual([]);
  });
});
