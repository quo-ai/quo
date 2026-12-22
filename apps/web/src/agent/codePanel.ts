import { useEffect, useSyncExternalStore } from 'react';
import type { CodeSession } from './session';

/**
 * The file panel's state, shared between the chat (which owns the Code session and knows when the agent is working) and the
 * panel, the toolbar button and the links in the messages. Plain external store, so none of them has to pass props through
 * the others.
 */

export type PanelTab = 'files' | 'changes';

/** How the person has laid the panel out. */
export interface PanelLayout {
  /** The side of the chat it is on. */
  side: 'left' | 'right';
  /** Its width in pixels. A window too narrow for it shows it narrower (styles/panel.css) and keeps this. */
  width: number;
  /** How much of the panel the list keeps while a file is open, in percent. */
  list: number;
}
export const DEFAULT_LAYOUT: PanelLayout = { side: 'right', width: 392, list: 38 };
/** The panel is never dragged narrower than this, nor so wide that the chat keeps less than CHAT_MIN (styles/panel.css has both). */
export const PANEL_MIN = 260;
export const CHAT_MIN = 400;
export const LIST_RANGE = { min: 15, max: 80 };

export interface PanelState {
  session: CodeSession | null;
  /** The agent is working: the panel keeps itself up to date. */
  busy: boolean;
  /** Goes up when files may have changed. */
  tick: number;
  open: boolean;
  layout: PanelLayout;
  tab: PanelTab;
  /** The file being looked at, and the line to bring into view. */
  path: string | null;
  line: number | null;
  /** Which mentioned paths are real files in the project (true), or are not (false). Missing: not asked yet. */
  known: ReadonlyMap<string, boolean>;
}

const KEY = 'quo.filePanel';
const readOpen = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

const LAYOUT_KEY = 'quo.filePanelLayout';
/** The saved layout, with anything that makes no sense left at how the panel starts. */
export function readLayout(): PanelLayout {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') as Partial<PanelLayout> | null;
    const between = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
    return {
      side: saved?.side === 'left' ? 'left' : 'right',
      width: Math.round(between(saved?.width, PANEL_MIN, 4000, DEFAULT_LAYOUT.width)),
      list: Math.round(between(saved?.list, LIST_RANGE.min, LIST_RANGE.max, DEFAULT_LAYOUT.list)),
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

let state: PanelState = { session: null, busy: false, tick: 0, open: readOpen(), layout: readLayout(), tab: 'files', path: null, line: null, known: new Map() };
const listeners = new Set<() => void>();
const set = (patch: Partial<PanelState>) => {
  state = { ...state, ...patch };
  listeners.forEach(listener => listener());
};
const remember = (open: boolean) => {
  try {
    localStorage.setItem(KEY, open ? '1' : '0');
  } catch {
    // Private mode: it just won't be remembered.
  }
};

// Paths mentioned in messages are checked with the project in one batch, a moment after the first is seen.
const pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function resolvePending() {
  timer = null;
  const session = state.session;
  const paths = [...pending];
  pending.clear();
  if (!session || paths.length === 0) return;
  let found: string[] = [];
  try {
    found = await session.exists(paths);
  } catch {
    return;
  }
  if (state.session !== session) return; // another project by now
  const known = new Map(state.known);
  for (const path of paths) known.set(path, found.includes(path));
  set({ known });
}

export const codePanel = {
  get: (): PanelState => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  setSession(session: CodeSession | null) {
    if (session === state.session) return;
    pending.clear();
    set({ session, path: null, line: null, tab: 'files', known: new Map(), tick: state.tick + 1 });
  },
  setBusy(busy: boolean) {
    if (busy !== state.busy) set({ busy });
  },
  /** Files may have changed: refresh what is shown, and look again at paths that did not exist before. */
  bump() {
    const known = new Map([...state.known].filter(([, exists]) => exists));
    set({ tick: state.tick + 1, known });
  },
  toggle() {
    remember(!state.open);
    set({ open: !state.open });
  },
  close() {
    remember(false);
    set({ open: false });
  },
  /** Moves or resizes the panel, from now on. */
  setLayout(patch: Partial<PanelLayout>) {
    const layout = { ...state.layout, ...patch };
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    } catch {
      // Private mode: it just won't be remembered.
    }
    set({ layout });
  },
  setTab(tab: PanelTab) {
    set({ tab });
  },
  /** Looks inside a file: opens the panel on it (from a link in a message, say). */
  openFile(path: string, line?: number) {
    remember(true);
    set({ open: true, tab: 'files', path, line: line ?? null });
  },
  /** Closes the file being looked at, keeping the panel open. */
  closeFile() {
    set({ path: null, line: null });
  },
  /** Asks (once) whether a mentioned path is a real file of this project. */
  request(path: string) {
    if (!state.session || state.known.has(path) || pending.has(path)) return;
    pending.add(path);
    timer ??= setTimeout(() => void resolvePending(), 60);
  },
};

export const useCodePanel = (): PanelState => useSyncExternalStore(codePanel.subscribe, codePanel.get);

/** Whether a path named in a message is a real file in the project: undefined until it has been checked. */
export function useFileExists(path: string | null): boolean | undefined {
  const { known, session } = useCodePanel();
  useEffect(() => {
    if (path) codePanel.request(path);
  }, [path, session, known]);
  return path ? known.get(path) : undefined;
}
