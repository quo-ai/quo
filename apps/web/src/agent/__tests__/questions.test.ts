import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AGENT_TOOL_NAMES, ASK_TOOL, CHANGE_HELPER_TOOLS, READ_ONLY_TOOLS, toolDefinitions } from '../../../shared/agentTools';
import { QuestionCard } from '../../ui/chat/QuestionCard';
import { describeDone, describeRunning } from '../describe';
import { MAX_OPTIONS, answer, ask, pendingQuestion, readQuestion, resetQuestions, skip } from '../questions';

// The ask_user tool: the model asks the person one question and waits (agent/questions.ts).
const signal = () => new AbortController().signal;
afterEach(() => resetQuestions());

describe('a question from the model', () => {
  it('waits for the person, and gives back the answer they clicked', async () => {
    const waiting = ask('chat1', { question: 'Which package manager?', options: [{ label: 'pnpm', description: 'The lockfile here is pnpm’s' }, { label: 'npm' }] }, signal());
    expect(pendingQuestion('chat1')).toMatchObject({ chatId: 'chat1', text: 'Which package manager?', options: [{ label: 'pnpm', description: 'The lockfile here is pnpm’s' }, { label: 'npm' }] });
    expect(answer('chat1', 'pnpm')).toBe(true);
    expect(await waiting).toMatchObject({ ok: true, text: 'The user chose: pnpm', display: { kind: 'answer', question: 'Which package manager?', answer: 'pnpm' } });
    expect(pendingQuestion('chat1')).toBeNull();
  });

  it('takes an answer in the person’s own words, or none at all', async () => {
    const own = ask('chat1', { question: 'Which port?' }, signal());
    expect(answer('chat1', '  8080, the one in the README  ')).toBe(true);
    expect((await own).text).toBe('The user answered: 8080, the one in the README');
    const skipped = ask('chat1', { question: 'Tabs or spaces?', options: ['Tabs', 'Spaces'] }, signal());
    expect(skip('chat1')).toBe(true);
    expect(await skipped).toMatchObject({ ok: true, text: expect.stringMatching(/skipped.*best judgment.*what you assumed/s), display: { skipped: true } });
  });

  it('is the person’s to answer: nothing answers a chat with no question, an empty answer, or another chat’s question', async () => {
    expect(answer('chat1', 'yes')).toBe(false);
    expect(skip('chat1')).toBe(false);
    const waiting = ask('chat1', { question: 'Go on?' }, signal());
    expect(answer('chat2', 'yes')).toBe(false);
    expect(answer('chat1', '   ')).toBe(false);
    expect(pendingQuestion('chat1')).not.toBeNull();
    answer('chat1', 'yes');
    await waiting;
  });

  it('is one at a time, needs a question, and ends when the reply is stopped', async () => {
    expect(await ask('chat1', {}, signal())).toMatchObject({ ok: false, text: 'ask_user needs a question.' });
    expect(await ask('chat1', { question: '   ' }, signal())).toMatchObject({ ok: false });
    const controller = new AbortController();
    const first = ask('chat1', { question: 'One?' }, controller.signal);
    expect(await ask('chat1', { question: 'Two?' }, signal())).toMatchObject({ ok: false, text: expect.stringMatching(/one at a time/) });
    controller.abort();
    expect(await first).toMatchObject({ ok: false, text: 'Stopped by the user.' });
    expect(pendingQuestion('chat1')).toBeNull();
    // Stopped before it was asked: nothing is shown.
    expect(await ask('chat1', { question: 'Late?' }, controller.signal)).toMatchObject({ ok: false });
    expect(pendingQuestion('chat1')).toBeNull();
  });

  it('is cut to size: a long question, long or repeated answers, and more than four of them', () => {
    const read = readQuestion({ question: 'q'.repeat(5000), options: [{ label: 'A'.repeat(500), description: 'd'.repeat(900) }, { label: 'a'.repeat(500) }, 'B', { label: '' }, { nothing: true }, null, 7, 'C', 'D', 'E'] })!;
    expect(read.text).toHaveLength(600);
    expect(read.options.map(option => option.label.length)).toEqual([80, 1, 1, 1]);
    expect(read.options).toHaveLength(MAX_OPTIONS);
    expect(read.options[0].description).toHaveLength(200);
    expect(readQuestion({ question: 'Line one\nLine two', options: 'not a list' })).toEqual({ text: 'Line one\nLine two', options: [] });
    expect(readQuestion({ question: 42 })).toBeNull();
  });

  it('cuts a very long answer before the model reads it', async () => {
    const waiting = ask('chat1', { question: 'Paste the log?' }, signal());
    answer('chat1', 'x'.repeat(10_000));
    expect((await waiting).text.length).toBeLessThan(2100);
  });
});

describe('who can ask', () => {
  it('is a tool of the main agent only: never a helper’s, whatever it asks for', () => {
    expect(AGENT_TOOL_NAMES).toContain(ASK_TOOL);
    expect(READ_ONLY_TOOLS).not.toContain(ASK_TOOL);
    expect(CHANGE_HELPER_TOOLS).not.toContain(ASK_TOOL);
    const [definition] = toolDefinitions([ASK_TOOL]);
    expect(definition.function.parameters.required).toEqual(['question']);
    // It says what it is not for: permission is Quo's to ask, in the desktop app's own windows.
    expect(definition.function.description).toMatch(/Do not ask for permission to edit files or run commands/);
  });
});

describe('how a question shows', () => {
  const question = { id: 'ask1', chatId: 'c', text: 'Which <b>one</b>?', options: [{ label: 'pnpm', description: 'Fast' }, { label: '<img src=x onerror=alert(1)>' }] };

  it('draws everything the model wrote as plain text, with its answers as buttons and a way to skip', () => {
    const html = renderToStaticMarkup(createElement(QuestionCard, { question, onAnswer: () => {}, onSkip: () => {} }));
    expect(html).toContain('Which &lt;b&gt;one&lt;/b&gt;?');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain('Skip');
    expect(html).toContain('Or write your own answer below');
  });

  it('stays in the reply’s steps: what was asked, and what the person said', () => {
    expect(describeRunning('ask_user', { question: 'Which package manager?' })).toBe('Asking you: Which package manager?');
    expect(describeDone('ask_user', {}, { ok: true, text: 'The user chose: pnpm', display: { kind: 'answer', question: 'Which package manager?', answer: 'pnpm' } })).toEqual({ status: 'done', title: 'You answered: pnpm', detail: { kind: 'note', body: 'Which package manager?' } });
    expect(describeDone('ask_user', {}, { ok: true, text: 'skipped', display: { kind: 'answer', question: 'Q?', skipped: true } }).title).toBe('You skipped its question');
  });
});
