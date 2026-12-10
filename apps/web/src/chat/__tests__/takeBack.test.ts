import { describe, expect, it } from 'vitest';
import { isBlank, unanswered } from '../takeBack';
import type { Message } from '../types';

const asked: Message = { id: 'u', role: 'user', content: 'Fix the tests' };
const reply = (patch: Partial<Message> = {}): Message => ({ id: 'r', role: 'assistant', content: '', working: true, ...patch });

describe('a message whose reply was stopped before the model wrote anything', () => {
  it('can be taken back while the reply has no words, steps or pictures; thinking doesn’t count', () => {
    expect(unanswered([asked, reply()])).toBe(true);
    expect(unanswered([asked, reply({ reasoning: 'Let me look at the tests first.' })])).toBe(true);
    expect(unanswered([{ ...asked, id: 'u0' }, reply({ id: 'r0', content: 'Earlier answer', working: undefined }), asked, reply()])).toBe(true);
  });

  it('stays once anything was written or done', () => {
    expect(unanswered([asked, reply({ content: 'Sure' })])).toBe(false);
    expect(unanswered([asked, reply({ steps: [{ id: 's', tool: 'read_file', title: 'Reading a.ts…', status: 'running' }] })])).toBe(false);
    expect(unanswered([asked, reply({ images: [{ id: 'i', prompt: 'a cat', aspect: '1:1', status: 'creating' }] })])).toBe(false);
  });

  it('is never a chat that isn’t waiting on a reply to the person’s message', () => {
    expect(unanswered([])).toBe(false);
    expect(unanswered([asked])).toBe(false);
    expect(unanswered([reply()])).toBe(false);
    expect(unanswered([asked, reply({ summary: true })])).toBe(false);
    expect(isBlank(undefined)).toBe(true);
    expect(isBlank(reply({ content: '  \n' }))).toBe(true);
  });
});
