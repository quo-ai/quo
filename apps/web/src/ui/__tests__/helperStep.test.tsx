import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentStep, HelperView } from '../../agent/types';
import { AgentSteps, foldedSteps } from '../AgentSteps';
import { HelperWork } from '../HelperStep';

const helper = (patch: Partial<HelperView> = {}): HelperView => ({ id: 'h1', kind: 'look', asked: 'Find where **x** is set.', did: ['Searched for “x”: 2 matches in 1 file', 'Reading src/a.ts…'], count: 2, ...patch });
const task = (patch: Partial<AgentStep> = {}): AgentStep => ({ id: 't1', tool: 'task', title: 'Helper: find x…', status: 'running', startedAt: Date.now(), helper: helper({ run: 'run-1' }), ...patch });
const steps = (list: AgentStep[], live = true) => renderToStaticMarkup(createElement(AgentSteps, { steps: list, live }));

describe('a helper in the chat', () => {
  it('shows what it does now while it runs, with a button that stops it alone', () => {
    const html = steps([task()]);
    expect(html).toContain('Reading src/a.ts…');
    expect(html).toContain('2 steps');
    expect(html).toMatch(/<button[^>]*aria-label="Stop this helper \(Helper: find x\)"[^>]*>Stop<\/button>/);
    // What it was asked and did is built only once the step is opened.
    expect(html).not.toContain('What it was asked');
    expect(steps([task({ helper: helper({ did: [], count: 0, run: 'run-1' }) })])).toContain('Working out the first step');
    expect(steps([task({ helper: helper({ did: [], count: 0, run: 'run-1', waiting: true }) })])).toContain('Waiting for another helper to finish');
  });

  it('has no button and no work going on once it ended, or its reply did', () => {
    const done = steps([task({ status: 'done', title: 'Helper done: find x (2 steps)', helper: helper({ report: 'In a.ts.' }) })]);
    expect(done).toContain('Helper done: find x (2 steps)');
    expect(done).not.toMatch(/<button|Reading src/);
    // A reply that Quo closed during keeps the id it was stopped by: there is nothing left to stop.
    expect(steps([task()], false)).not.toMatch(/<button|Reading src/);
  });

  it('opens to what it was asked, what it did, and what it reported', () => {
    const open = (patch: Partial<HelperView>, running = false) => renderToStaticMarkup(createElement(HelperWork, { helper: helper(patch), running }));
    const html = open({ report: 'It is set by `setX()`.', model: 'Gemini Helium in Quo’s cloud' });
    for (const words of ['Helper h1', 'Can only read', 'Runs on Gemini Helium in Quo’s cloud', 'What it was asked', 'What it did', 'What it reported', '<code>setX()</code>']) expect(html).toContain(words);
    expect(open({ failure: 'Going too fast.' })).toContain('It stopped before it was done: Going too fast.');
    // While it runs, what it did is open, and says when not all of it is listed.
    expect(open({}, true)).toContain('<li>Reading src/a.ts…</li>');
    expect(open({ count: 90 }, true)).toContain('Its earlier steps are not listed.');
    expect(open({ kind: 'change' })).toContain('Can change files');
  });

  it('keeps a helper’s report as text: markup in it is never drawn', () => {
    const html = renderToStaticMarkup(createElement(HelperWork, { helper: helper({ report: '<img src=x onerror=alert(1)> [here](javascript:alert(1))' }), running: false }));
    expect(html).not.toMatch(/<img|javascript:/);
  });

  it('still opens the helpers of older chats, which kept their report as a note', () => {
    expect(steps([{ id: 't', tool: 'task', title: 'Helper finished: find x (2 steps)', status: 'done', detail: { kind: 'note', body: 'In a.ts.' } }], false)).toMatch(/<details>.*Helper finished: find x/);
  });
});

describe('older steps that fold away', () => {
  const done = (id: string): AgentStep => ({ id, tool: 'read_file', title: id, status: 'done' });
  it('never include one that still runs', () => {
    const list = [done('a'), done('b'), task({ id: 'h1' }), task({ id: 'h2', status: 'done' }), done('c'), done('d'), done('e'), done('f')];
    expect(foldedSteps(list, true).map(step => step.id)).toEqual(['a', 'b']);
    expect(foldedSteps(list, false).map(step => step.id)).toEqual(['a', 'b', 'h1', 'h2', 'c']);
    expect(foldedSteps(list.slice(0, 6), true)).toEqual([]);
  });
});
