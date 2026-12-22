import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeModel } from '../../native';
import { installLocalStorage } from '../../providers/__tests__/helpers';

vi.mock('../Toasts', () => ({ toast: () => {} }));
installLocalStorage();

// The Claude Agent part of the model menu: the newest models by name, with nothing to add first.
const thinking = { efforts: ['low', 'medium', 'high'], default: 'medium', off: false };
const row = (id: string, name: string, description: string, resolved: string, more: Partial<ClaudeModel> = {}): ClaudeModel => ({ id, name, description, pinned: false, thinking, resolved, ...more });
const version = (id: string, name: string): ClaudeModel => ({ id, name, description: '', pinned: true, thinking, contextTokens: 1_000_000 });
/** As the desktop app lists them on a Claude Code from before Opus 5.6 (desktop claude/catalog.js). */
const LIST = [
  row('default', 'Default (recommended)', 'Use the default model (currently Opus 5.5) · $4/$20 per Mtok', 'claude-opus-5-5'),
  row('opus', 'Opus', 'Best for everyday, complex tasks', 'claude-opus-5-6', { runs: 'claude-opus-5-6' }),
  row('haiku', 'Haiku', 'Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok', 'claude-haiku-5-5'),
  row('sonnet[1m]', 'Sonnet (1M context)', 'Sonnet 4.6 for long sessions', 'claude-sonnet-4-6[1m]'),
  version('claude-opus-5-6', 'Claude Opus 5.6'),
  version('claude-opus-5-5', 'Claude Opus 5.5'),
];

const draw = async (props: { selected?: string | null; query?: string } = {}) => {
  vi.resetModules();
  localStorage.setItem('quo.claudeModels', JSON.stringify({ models: LIST, at: Date.now() }));
  const { ClaudeAgentModels } = await import('../ClaudeAgentModels');
  const html = renderToStaticMarkup(createElement(ClaudeAgentModels, { own: [], selected: null, onPick: () => {}, ...props }));
  return { html, titles: [...html.matchAll(/<span class="title">([^<]*)<\/span>/g)].map(match => match[1]) };
};

describe('Claude Agent in the model menu', () => {
  beforeEach(() => localStorage.clear());

  it('lists the newest model of each family by its exact name; the versions that stay open under one row', async () => {
    const { titles, html } = await draw();
    expect(titles).toEqual(['Claude Opus 5.6', 'Claude Haiku 5.5', 'Sonnet (1M context)', 'Specific versions']);
    expect(html).toContain('title="claude-opus-5-6"');
    // Facts are separate items, never joined with dots, and don't repeat the name.
    expect(html).toContain('<span class="fact">Fastest for quick answers</span>');
    expect(html).not.toMatch(/ · |<span class="fact">Haiku 5\.5/);
  });

  it('shows what is in use: Claude Code’s own default at the top, a specific version with its list open', async () => {
    const auto = await draw({ selected: 'own:claude-agent:default' });
    expect(auto.titles[0]).toBe('Default');
    expect(auto.html).toContain('What Claude Code uses itself, now Claude Opus 5.5');
    expect((await draw({ selected: 'own:claude-agent:claude-opus-5-5' })).titles).toEqual(['Claude Opus 5.6', 'Claude Haiku 5.5', 'Sonnet (1M context)', 'Specific versions', 'Default', 'Claude Opus 5.6', 'Claude Opus 5.5']);
  });

  it('finds the versions too, by what is typed in the menu’s search box', async () => {
    expect((await draw({ query: 'opus 5.5' })).titles).toEqual(['Claude Opus 5.5']);
    expect((await draw({ query: 'opus' })).titles).toEqual(['Claude Opus 5.6', 'Claude Opus 5.5']); // each once
    expect((await draw({ query: 'gemini' })).titles).toEqual([]);
  });

  it('keeps a model in use by its short name under the exact name it has now', async () => {
    vi.resetModules();
    localStorage.setItem('quo.ownModels', JSON.stringify([{ id: 'claude-agent:opus', provider: 'claude-agent', apiModel: 'opus', name: 'Opus', agent: true }]));
    localStorage.setItem('quo.claudeModels', JSON.stringify({ models: LIST, at: Date.now() }));
    (globalThis as { window?: unknown }).window = { quoDesktop: { version: '1.9.8', claude: { status: async () => ({ ok: { installed: true } }) } } };
    const { refreshClaudeModelsIfOld } = await import('../../providers/claudeCatalog');
    const { getOwnModel } = await import('../../providers/ownModels');
    void refreshClaudeModelsIfOld();
    expect(getOwnModel('claude-agent:opus')?.name).toBe('Claude Opus 5.6');
    delete (globalThis as { window?: unknown }).window;
  });
});

describe('the first use of Claude Agent from the menu', () => {
  it('says what to do when Claude Code can’t be used yet', async () => {
    const { problemOf } = await import('../ClaudeAgentStart');
    expect(problemOf({ installed: false })).toMatch(/isn’t installed/);
    expect(problemOf({ installed: true, signedIn: false })).toMatch(/isn’t signed in\. Run “claude auth login”/);
    expect(problemOf({ installed: true, signedIn: true, problem: 'Claude Code 2.0.1 is too old for Quo.' })).toMatch(/too old/);
    expect(problemOf({ installed: true, signedIn: true, models: LIST })).toBeNull();
  });
});
