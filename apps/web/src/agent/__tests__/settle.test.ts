import { describe, expect, it } from 'vitest';
import { settleInterrupted, settleSteps } from '../settle';
import type { AgentStep } from '../types';
import type { Conversation } from '../../chat/types';

const step = (id: string, status: AgentStep['status']): AgentStep => ({ id, tool: 'task', title: id, status, startedAt: 1 });

describe('steps once their reply is over', () => {
  it('shows what was still going as stopped (or failed), and leaves the rest as they ended', () => {
    const steps = [step('a', 'done'), step('b', 'running'), step('c', 'failed'), step('d', 'running')];
    expect(settleSteps(steps)!.map(s => s.status)).toEqual(['done', 'stopped', 'failed', 'stopped']);
    expect(settleSteps(steps, 'failed')!.map(s => s.status)).toEqual(['done', 'failed', 'failed', 'failed']);
    const finished = [step('a', 'done')];
    expect(settleSteps(finished)).toBe(finished);
    expect(settleSteps(undefined)).toBeUndefined();
  });

  it('marks a reply the app closed during as stopped when chats load, and nothing else', () => {
    const chat = (id: string, steps: AgentStep[]): Conversation => ({ id, title: id, createdAt: 1, updatedAt: 1, messages: [{ id: `${id}-u`, role: 'user', content: 'Audit it' }, { id: `${id}-a`, role: 'assistant', content: '', steps }] });
    const interrupted = chat('one', [step('helper', 'running'), step('read', 'done')]);
    const finished = chat('two', [step('read', 'done')]);
    const [settled, untouched] = settleInterrupted([interrupted, finished]);
    expect(settled.messages[1]).toMatchObject({ stopped: true, steps: [{ status: 'stopped' }, { status: 'done' }] });
    expect(settled.messages[0]).toBe(interrupted.messages[0]);
    expect(untouched).toBe(finished);
  });
});

describe('a Code mode reply saved as it goes', () => {
  it('is saved when a step finishes (at most every second and a half), never for each word', async () => {
    const { progress } = await import('../../chat/replies');
    const saves: boolean[] = [];
    let clock = 10_000;
    const onUpdate = progress((_patch, persist) => saves.push(persist), () => clock);
    onUpdate({ steps: [step('a', 'running')], text: '', reasoning: '' });
    onUpdate({ steps: [step('a', 'running')], text: 'Reading', reasoning: '' }); // words: not saved
    onUpdate({ steps: [step('a', 'done')], text: '', reasoning: '' }); // a step finished: saved
    clock += 500;
    onUpdate({ steps: [step('a', 'done'), step('b', 'done')], text: '', reasoning: '' }); // too soon after the last save
    clock += 2000;
    onUpdate({ steps: [step('a', 'done'), step('b', 'done')], text: 'More words', reasoning: '' }); // b, held back above, is saved now
    onUpdate({ steps: [step('a', 'done'), step('b', 'done'), step('c', 'failed')], text: '', reasoning: '' }); // too soon again
    expect(saves).toEqual([false, false, true, false, true, false]);
  });
});
