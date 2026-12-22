import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installLocalStorage } from '../../providers/__tests__/helpers';
import { CHAT_MIN, DEFAULT_LAYOUT, PANEL_MIN } from '../../agent/codePanel';
import { sizeAfter } from '../Splitter';

installLocalStorage();
const KEY = 'quo.filePanelLayout';
const load = async (saved?: unknown) => {
  if (saved !== undefined) localStorage.setItem(KEY, typeof saved === 'string' ? saved : JSON.stringify(saved));
  vi.resetModules();
  return (await import('../../agent/codePanel')).codePanel;
};

describe('how the file panel is laid out', () => {
  beforeEach(() => localStorage.clear());

  it('starts on the right, and keeps the side and the sizes the person chose', async () => {
    const panel = await load();
    expect(panel.get().layout).toEqual(DEFAULT_LAYOUT);
    panel.setLayout({ side: 'left' });
    panel.setLayout({ width: 700, list: 45.5 });
    expect(panel.get().layout).toEqual({ side: 'left', width: 700, list: 45.5 });
    expect((await load()).get().layout).toEqual({ side: 'left', width: 700, list: 46 });
  });

  it('makes sense of whatever was saved', async () => {
    expect((await load('not json')).get().layout).toEqual(DEFAULT_LAYOUT);
    expect((await load('null')).get().layout).toEqual(DEFAULT_LAYOUT);
    expect((await load({ side: 'top', width: 'wide', list: null })).get().layout).toEqual(DEFAULT_LAYOUT);
    expect((await load({ side: 'left', width: 3, list: 900 })).get().layout).toEqual({ side: 'left', width: PANEL_MIN, list: 80 });
  });

  it('is drawn with the same limits as it is dragged with', () => {
    const css = readFileSync('src/styles/panel.css', 'utf8');
    const chatList = Number(/\.sidebar \{\s*width: (\d+)px/.exec(readFileSync('src/styles/shell.css', 'utf8'))![1]);
    expect(css).toContain(`.filepanel { width: clamp(${PANEL_MIN}px, var(--files-w, ${DEFAULT_LAYOUT.width}px), max(${PANEL_MIN}px, calc(100vw - ${CHAT_MIN + chatList}px)));`);
    expect(css).toContain(`.app.sidebar-collapsed .filepanel { width: clamp(${PANEL_MIN}px, var(--files-w, ${DEFAULT_LAYOUT.width}px), max(${PANEL_MIN}px, calc(100vw - ${CHAT_MIN}px)));`);
    expect(css).toContain(`var(--files-list, ${DEFAULT_LAYOUT.list}%)`);
  });
});

describe('dragging an edge', () => {
  it('makes the part larger or smaller by as much, within its limits', () => {
    const now = { size: 392, min: 260, max: 752 };
    expect(sizeAfter(now, 100, 1)).toBe(492); // on the left: to the right is wider
    expect(sizeAfter(now, 100, -1)).toBe(292); // on the right: to the right is narrower
    expect(sizeAfter(now, 5000, 1)).toBe(752);
    expect(sizeAfter(now, 5000, -1)).toBe(260);
    expect(sizeAfter(now, Infinity, 1)).toBe(752);
    // No room at all (a small window): the smallest, never less.
    expect(sizeAfter({ size: 260, min: 260, max: 180 }, 50, 1)).toBe(260);
  });
});
