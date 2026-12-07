import { beforeEach, describe, expect, it } from 'vitest';
import { installLocalStorage } from '../../providers/__tests__/helpers';
import { chatProject, forgetChatProject, rememberChatProject } from '../session';

installLocalStorage();

describe('the folder each chat works in', () => {
  beforeEach(() => localStorage.clear());

  it('is remembered per chat, replaced when another is chosen, and forgotten when the person takes it away', () => {
    rememberChatProject('chat-a', 'p1');
    rememberChatProject('chat-b', 'p2');
    rememberChatProject('chat-a', 'p3');
    expect([chatProject('chat-a'), chatProject('chat-b'), chatProject('chat-c')]).toEqual(['p3', 'p2', null]);
    forgetChatProject('chat-a');
    expect([chatProject('chat-a'), chatProject('chat-b')]).toEqual([null, 'p2']);
  });

  it('keeps the newest 60 chats', () => {
    for (let i = 0; i < 70; i++) rememberChatProject(`chat-${i}`, `p${i}`);
    expect(chatProject('chat-0')).toBeNull();
    expect(chatProject('chat-69')).toBe('p69');
  });
});
