import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Boxes, Cloud, Crown, Download, Images, MonitorDown, PanelLeftClose, Plus, Search, Settings, Trash2, UserRound } from 'lucide-react';
import type { Account } from '../cloud/account';
import { groupConversations } from '../chat/groups';
import { exportChat } from '../chat/export';
import type { Conversation } from '../chat/types';
import { useSyncStatus } from '../sync';
import { QuoMark } from './QuoMark';
import { ImagesSheet } from './ImagesSheet';
import { isRunning, useRuns } from '../chat/runs';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD_KEY = isMac ? '⌘' : 'Ctrl';

/** Images made in each chat, counted once per version of it: a reply being written changes one chat many times a second. */
const imageCounts = new WeakMap<Conversation, number>();
function imageCount(conversations: Conversation[]): number {
  let total = 0;
  for (const conversation of conversations) {
    let count = imageCounts.get(conversation);
    if (count === undefined) imageCounts.set(conversation, (count = conversation.messages.reduce((n, message) => n + (message.images ?? []).filter(image => image.status === 'done' && (image.dataUrl || image.held)).length, 0)));
    total += count;
  }
  return total;
}

interface RowActions { open(id: string): void; remove(conversation: Conversation): void }

/** A chat in the list, drawn again only when that chat, or whether it is open or answering, changes. */
const ChatRow = memo(function ChatRow({ conversation, active, running, act }: { conversation: Conversation; active: boolean; running: boolean; act: RowActions }) {
  return (
    <div className={`chat-item${active ? ' active' : ''}`}>
      <button className="chat-open" onClick={() => act.open(conversation.id)} aria-current={active}>
        <span className="chat-title">{conversation.title}</span>
        {/* Still answering, in the background or here (chat/runs.ts). */}
        {running && <><span className="chat-running" aria-hidden="true" /><span className="vh">, answering</span></>}
        {conversation.messages.some(message => message.cloud || message.own) && <><Cloud size={13} className="chat-cloud" aria-hidden="true" /><span className="vh">, used a cloud model</span></>}
      </button>
      <button className="icon-btn" onClick={() => exportChat(conversation)} aria-label={`Save “${conversation.title}” as a file`} title="Save as a file">
        <Download size={15} />
      </button>
      <button className="icon-btn" onClick={() => act.remove(conversation)} aria-label={`Delete “${conversation.title}”`} title="Delete">
        <Trash2 size={15} />
      </button>
    </div>
  );
});

interface SidebarProps {
  conversations: Conversation[];
  currentId: string | null;
  installedCount: number;
  account: Account | null;
  onOpenAccount: () => void;
  onNewChat: () => void;
  onOpen: (id: string) => void;
  onDelete: (conversation: Conversation) => void;
  onCollapse: () => void;
  onOpenModels: () => void;
  onOpenSettings: () => void;
  /** What Quo Pro is (shown to people who aren't signed in or on Pro). */
  onOpenPro: () => void;
  onGetApp: () => void;
  /** A card above the footer (the desktop app nudge), drawn inside the sidebar's margins. */
  notice?: ReactNode;
}

export function Sidebar({ conversations, currentId, installedCount, account, onOpenAccount, onNewChat, onOpen, onDelete, onCollapse, onOpenModels, onOpenSettings, onOpenPro, onGetApp, notice }: SidebarProps) {
  useRuns(); // the answering marks follow replies as they start and end
  const [imagesOpen, setImagesOpen] = useState(false);
  const images = useMemo(() => imageCount(conversations), [conversations]);
  // What the rows do, the same object every time; it calls the newest of these.
  const latest = useRef({ onOpen, onDelete });
  useLayoutEffect(() => {
    latest.current = { onOpen, onDelete };
  });
  const act = useMemo<RowActions>(() => ({ open: id => latest.current.onOpen(id), remove: conversation => latest.current.onDelete(conversation) }), []);
  const sync = useSyncStatus();
  const [query, setQuery] = useState('');
  const syncNeedsAttention = sync.phase === 'error' && sync.error?.code !== 'offline';
  const groups = useMemo(() => groupConversations(conversations, Date.now(), query), [conversations, query]);

  return (
    <aside className="sidebar glass" aria-label="Chats">
      <div className="sidebar-inner">
        <div className="brand-row">
          <a className="brand" href="/"><QuoMark />Quo</a>
          <button className="icon-btn press" onClick={onCollapse} aria-label="Hide sidebar" title={`Hide sidebar (${MOD_KEY}+B)`}>
            <PanelLeftClose size={19} />
          </button>
        </div>

        <button className="btn btn-glass btn-block new-chat press" onClick={onNewChat}>
          <Plus size={18} /> New chat <span className="kbd">{MOD_KEY}⇧O</span>
        </button>

        {conversations.length > 0 && (
          <label className="search">
            <Search size={16} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
          </label>
        )}

        <nav className="chat-list">
          {conversations.length === 0 && <p className="chat-empty">Your chats appear here. They’re saved on this device only.</p>}
          {conversations.length > 0 && groups.length === 0 && <p className="chat-empty">No chats match “{query}”.</p>}
          {groups.map(group => (
            <div key={group.label}>
              <div className="chat-group-label">{group.label}</div>
              {group.items.map(conversation => <ChatRow key={conversation.id} conversation={conversation} active={conversation.id === currentId} running={isRunning(conversation.id)} act={act} />)}
            </div>
          ))}
        </nav>

        {notice}
        <div className="sidebar-footer">
          <button className="footer-btn press" onClick={onOpenModels}>
            <Boxes size={18} /> Offline models
            <span className="count">{installedCount ? `${installedCount} on device` : 'None yet'}</span>
          </button>
          {/* Everything made, across chats (ImagesSheet); with none yet, it says how to make one. */}
          <button className="footer-btn press" onClick={() => setImagesOpen(true)}>
            <Images size={18} /> Images
            <span className="count">{images ? images : 'None yet'}</span>
          </button>
          <button className="footer-btn press" onClick={onOpenSettings}>
            <Settings size={18} /> Settings
            {syncNeedsAttention && <span className="count attention" title="Quo Sync needs attention">Sync needs attention</span>}
          </button>
          <button className="footer-btn press" onClick={onGetApp}>
            <MonitorDown size={18} /> Get the app
          </button>
          {/* Shown whenever the API is reachable; a service that isn't set up yet explains itself when used. */}
          {account?.user ? (
            <button className="footer-btn account-btn press" onClick={onOpenAccount}>
              <span className="avatar">{account.user.email[0].toUpperCase()}</span>
              <span className="account-text">
                <span className="account-email">{account.user.email}</span>
                <span className="account-credits">{Math.floor(account.credits ?? 0).toLocaleString()} credits</span>
              </span>
              {account.plan === 'pro' && <span className="badge"><Crown size={11} /> Pro</span>}
            </button>
          ) : account && (
            <div className="signin-row">
              <button className="footer-btn press" onClick={onOpenAccount}><UserRound size={18} /> Sign in</button>
              <button className="btn btn-glass press get-pro" onClick={onOpenPro}>Get Pro</button>
            </div>
          )}
        </div>
      </div>
      {/* On the page itself: the sidebar slides as a drawer on phones, which would carry the sheet with it. */}
      {imagesOpen && createPortal(<ImagesSheet conversations={conversations} onOpenChat={onOpen} onClose={() => setImagesOpen(false)} />, document.body)}
    </aside>
  );
}
