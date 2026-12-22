import { useEffect, useRef, useState } from 'react';
import { FolderOpen, FolderSearch, GitBranch, PanelLeft, PanelRight, RefreshCw, X } from 'lucide-react';
import { CHAT_MIN, codePanel, DEFAULT_LAYOUT, LIST_RANGE, PANEL_MIN, useCodePanel } from '../agent/codePanel';
import type { FileChange } from '../native';
import { ChangesList } from './panel/ChangesList';
import { FileTree } from './panel/FileTree';
import { FileViewer } from './panel/FileViewer';
import { Splitter } from './Splitter';

/** From this width on, the open file is beside the list instead of under it. */
const BESIDE_FROM = 680;

/**
 * The project beside the chat: its files, one folder at a time, a place to look inside a file, and what the agent has
 * changed. For looking only (nothing here edits a file), with the same rules the agent's reading has: nothing outside the
 * project, no secrets, no .git. Pages and images can be opened in the browser, after approval in the app's own window.
 * It can be on either side of the chat, and its edges can be dragged; how it is laid out is kept (agent/codePanel.ts).
 */
export function FilePanel() {
  const { session, open, layout, tick, tab, path, line, busy } = useCodePanel();
  const [change, setChange] = useState<FileChange | null>(null);
  const [count, setCount] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const split = useRef<HTMLDivElement>(null);
  const [beside, setBeside] = useState(false);
  const shown = Boolean(session && open);

  // How wide it really is decides where an open file goes: the window can be too narrow for the width that was chosen.
  useEffect(() => {
    if (!shown || !panel.current) return;
    const watch = new ResizeObserver(([entry]) => setBeside(entry.contentRect.width >= BESIDE_FROM));
    watch.observe(panel.current);
    return () => watch.disconnect();
  }, [shown]);

  // Looking at a change belongs to the Changes tab; picking a file or a link leaves it.
  useEffect(() => {
    if (tab === 'files') setChange(null);
  }, [tab, path]);

  if (!session || !open) return null;
  const git = session.info.git;
  const showing = change?.path ?? path;
  const { side } = layout;
  const other = side === 'left' ? 'right' : 'left';
  const measurePanel = () => {
    const size = panel.current!.offsetWidth;
    const chat = panel.current!.parentElement?.querySelector<HTMLElement>(':scope > .main')?.offsetWidth ?? CHAT_MIN;
    return { size, min: PANEL_MIN, max: size + chat - CHAT_MIN };
  };
  // The list's share of the panel, kept in percent so it holds when the panel or the window changes size.
  const room = () => (beside ? split.current!.offsetWidth : split.current!.offsetHeight) || 1;
  const measureList = () => ({ size: Math.round((room() * layout.list) / 100), min: (room() * LIST_RANGE.min) / 100, max: (room() * LIST_RANGE.max) / 100 });

  return (
    <aside ref={panel} className={`filepanel glass ${side}`} style={{ '--files-w': `${layout.width}px`, '--files-list': `${layout.list}%` } as React.CSSProperties} aria-label="Project files">
      <Splitter
        key={side}
        label="Width of the file panel"
        axis="x"
        grows={side === 'left' ? 1 : -1}
        measure={measurePanel}
        show={size => panel.current?.style.setProperty('--files-w', `${size}px`)}
        keep={width => codePanel.setLayout({ width })}
        reset={() => codePanel.setLayout({ width: DEFAULT_LAYOUT.width })}
      />
      <div className="fp-head">
        <FolderOpen size={17} />
        <div className="fp-title">
          <span className="fp-project" title={session.project.name}>{session.project.name}</span>
          {git?.branch && <span className="fp-branch"><GitBranch size={11} /> {git.branch}</span>}
        </div>
        {busy && <span className="fp-busy" title="Quo is working" />}
        <button type="button" className="icon-btn" title="Refresh" aria-label="Refresh" onClick={() => codePanel.bump()}><RefreshCw size={15} /></button>
        <button type="button" className="icon-btn" title="Show the project in the file manager" aria-label="Show the project in the file manager" onClick={() => void session.reveal('.').catch(() => {})}><FolderSearch size={15} /></button>
        <button type="button" className="icon-btn" title={`Move to the ${other} of the chat`} aria-label={`Move the file panel to the ${other} of the chat`} onClick={() => codePanel.setLayout({ side: other })}>{other === 'left' ? <PanelLeft size={15} /> : <PanelRight size={15} />}</button>
        <button type="button" className="icon-btn" title="Close (Ctrl+Shift+E)" aria-label="Close the file panel" onClick={() => codePanel.close()}><X size={16} /></button>
      </div>
      <div className="fp-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'files'} onClick={() => codePanel.setTab('files')}>Files</button>
        <button type="button" role="tab" aria-selected={tab === 'changes'} onClick={() => codePanel.setTab('changes')}>Changes{count > 0 && <span className="fp-badge">{count}</span>}</button>
      </div>
      <div ref={split} className={`fp-split${showing ? ' with-viewer' : ''}${beside ? ' beside' : ''}`}>
        <div className="fp-list">
          {tab === 'files'
            ? <FileTree session={session} tick={tick} selected={path} onSelect={next => codePanel.openFile(next)} />
            : <ChangesList session={session} tick={tick} selected={change?.path ?? null} onSelect={next => { setChange(next); codePanel.openFile(next.path); codePanel.setTab('changes'); }} onCount={setCount} />}
        </div>
        {showing && (
          <Splitter
            key={beside ? 'x' : 'y'}
            label="Size of the file list"
            axis={beside ? 'x' : 'y'}
            grows={1}
            measure={measureList}
            show={size => panel.current?.style.setProperty('--files-list', `${(size / room()) * 100}%`)}
            keep={size => codePanel.setLayout({ list: Math.round((size / room()) * 1000) / 10 })}
            reset={() => codePanel.setLayout({ list: DEFAULT_LAYOUT.list })}
          />
        )}
        {showing && <FileViewer session={session} path={showing} line={tab === 'files' ? line : null} change={tab === 'changes' ? change : null} onClose={() => { setChange(null); codePanel.closeFile(); }} />}
      </div>
    </aside>
  );
}
