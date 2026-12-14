import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentStep } from '../../agent/types';
import { AgentSteps } from '../AgentSteps';
import { SHOW_FIRST, shownFrom } from '../chat/useEarlier';

describe('a long chat as it opens', () => {
  it('draws a closed step without its diff or output, and an open one with it', () => {
    const steps: AgentStep[] = [
      { id: 's1', tool: 'edit_file', title: 'Edited src/app.ts', status: 'done', detail: { kind: 'diff', body: '+const added = 1;\n-const removed = 2;' } },
      { id: 's2', tool: 'run_command', title: 'Ran npm test', status: 'done', detail: { kind: 'output', body: 'PASS all the tests' } },
      { id: 's3', tool: 'update_plan', title: 'Updated the plan', status: 'done', detail: { kind: 'plan', body: '[x] Read the code\n[ ] Fix the test' } },
    ];
    const html = renderToStaticMarkup(createElement(AgentSteps, { steps }));
    expect(html).toContain('Edited src/app.ts');
    expect(html).toContain('Ran npm test');
    expect(html).not.toContain('const added');
    expect(html).not.toContain('PASS all the tests');
    // The latest plan is open from the start, so it is drawn.
    expect(html).toContain('Fix the test');
  });

  it('opens with its newest messages, keeps where they start as a reply is added, and starts again for another chat', () => {
    expect(shownFrom({ id: 'a', from: 0 }, 'b', 600)).toBe(600 - SHOW_FIRST);
    expect(shownFrom({ id: 'a', from: 560 }, 'a', 602)).toBe(560);
    expect(shownFrom({ id: 'a', from: 520 }, 'a', 600)).toBe(520); // earlier messages drawn as the person scrolled up
    expect(shownFrom({ id: 'a', from: 560 }, 'a', 30)).toBe(0); // the chat got shorter (gone back, edited)
    expect(shownFrom({ id: undefined, from: 0 }, undefined, 10)).toBe(0);
  });
});
