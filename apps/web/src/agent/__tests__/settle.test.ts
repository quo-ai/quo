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

describe('a reply Quo closed between steps', () => {
  it('is known as cut off by its working mark, even with every saved step finished', () => {
    const chat: Conversation = { id: 'c', title: 'c', createdAt: 1, updatedAt: 1, messages: [{ id: 'u', role: 'user', content: 'Fix it' }, { id: 'a', role: 'assistant', content: '', working: true, steps: [step('read', 'done')] }] };
    const [settled] = settleInterrupted([chat]);
    expect(settled.messages[1]).toMatchObject({ stopped: true, steps: [{ status: 'done' }] });
    expect('working' in settled.messages[1]).toBe(false);
  });
});

describe('what the model is told about a stopped reply', () => {
  it('lists the steps it took and how each ended, so it goes on instead of starting again', async () => {
    const { modelText } = await import('../../images/tags');
    const steps: AgentStep[] = [
      { ...step('r', 'done'), tool: 'read_file', title: 'Read src/auth.ts (lines 1-80)' },
      { ...step('e', 'done'), tool: 'edit_file', title: 'Edited src/auth.ts  +2 −1' },
      { ...step('c', 'stopped'), tool: 'run_command', title: 'Running npm test…' },
      { ...step('s', 'done'), tool: 'summary', title: 'Summarised 9 earlier messages to save space' },
      { ...step('x', 'declined'), tool: 'run_command', title: 'Didn’t run rm -rf build' },
    ];
    const text = modelText({ role: 'assistant', content: 'Fixing the expiry check.', steps, stopped: true });
    expect(text).toBe('Fixing the expiry check.\n[This reply was stopped before it finished. The steps it took:\n- Read src/auth.ts (lines 1-80)\n- Edited src/auth.ts  +2 −1\n- Running npm test (stopped before it finished)\n- Didn’t run rm -rf build (the user said no)]');
    // The same every time (the cached start of the prompt stays), and nothing for a reply that finished.
    expect(modelText({ role: 'assistant', content: 'Fixing the expiry check.', steps, stopped: true })).toBe(text);
    expect(modelText({ role: 'assistant', content: 'Done.', steps })).toBe('Done.');
    expect(modelText({ role: 'assistant', content: 'Half an ans', stopped: true })).toBe('Half an ans\n[This reply was stopped before it finished.]');
    expect(modelText({ role: 'user', content: 'Stop', stopped: true })).toBe('Stop');
    const many = Array.from({ length: 45 }, (_, i) => ({ ...step(`s${i}`, 'done'), tool: 'read_file', title: `Read f${i}.ts` }));
    const long = modelText({ role: 'assistant', content: '', steps: many, stopped: true });
    expect(long).toMatch(/the last 30 of 45/);
    expect(long).not.toMatch(/Read f14\.ts\n/);
    expect(long).toMatch(/Read f44\.ts\]$/);
  });
});

describe('what later turns are told about words added during a reply', () => {
  it('says what the person added, the same every time', async () => {
    const { modelText } = await import('../../images/tags');
    const steps: AgentStep[] = [{ ...step('r', 'done'), tool: 'read_file', title: 'Read a.ts' }, { ...step('y', 'done'), tool: 'user', title: 'You', text: 'use pnpm' }];
    expect(modelText({ role: 'assistant', content: 'Done.', steps })).toBe('Done.\n[While this reply was being written, the user added: use pnpm]');
    // A stopped reply lists its steps without the person's words as a step.
    expect(modelText({ role: 'assistant', content: '', steps, stopped: true })).toBe('[While this reply was being written, the user added: use pnpm]\n[This reply was stopped before it finished. The steps it took:\n- Read a.ts]');
  });
});
