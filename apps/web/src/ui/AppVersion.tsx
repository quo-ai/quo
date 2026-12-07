import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import type { UpdateState } from '../native';

const DOWNLOAD_PAGE = 'https://quo.computer/#desktop';
const BUSY = new Set<UpdateState['state']>(['checking', 'downloading']);

/** What the line under the version says. */
export function updateDetail(update: UpdateState | null): string {
  if (!update) return '';
  const next = update.version ? `Quo ${update.version}` : 'A new version';
  switch (update.state) {
    case 'checking':
      return 'Checking for a new version…';
    case 'current':
      return 'Up to date.';
    case 'downloading':
      return `Downloading ${next}…`;
    case 'ready':
      return update.waiting ? `${next} is ready. Quo restarts as soon as it finishes its work.` : `${next} is ready. Restart to finish.`;
    case 'available':
      return `${next} is out. This Mac version can’t update itself: download it from the website.`;
    case 'error':
      return 'Couldn’t check. Check your connection and try again.';
    case 'flathub':
      return 'Flathub keeps Quo up to date.';
    case 'off':
      return 'Updates are off in this build.';
    default:
      return '';
  }
}

/**
 * The desktop app's version, and its updates (apps/desktop/src/updater.js): a check when asked, its progress, and the
 * restart once a new version is downloaded. The page only asks; the app checks, downloads and restarts.
 */
export function AppVersion() {
  const desktop = typeof window !== 'undefined' ? window.quoDesktop : undefined;
  const updates = desktop?.updates;
  const [update, setUpdate] = useState<UpdateState | null>(null);

  useEffect(() => {
    if (!updates) return;
    let live = true;
    void updates.status().then(result => live && result.ok && setUpdate(result.ok));
    return () => {
      live = false;
    };
  }, [updates]);

  // While it checks or downloads, follow it.
  const busy = Boolean(update && BUSY.has(update.state));
  useEffect(() => {
    if (!updates || !busy) return;
    const timer = setInterval(() => void updates.status().then(result => result.ok && setUpdate(result.ok)), 1000);
    return () => clearInterval(timer);
  }, [updates, busy]);

  if (!desktop) return null;
  const run = (call: () => Promise<{ ok?: UpdateState }>) => {
    setUpdate(current => ({ ...(current ?? { current: desktop.version }), state: 'checking' }));
    void call().then(result => setUpdate(result.ok ?? { state: 'error', current: desktop.version }));
  };
  const state = update?.state ?? 'idle';
  const percent = state === 'downloading' && typeof update?.percent === 'number' ? ` ${update.percent}%` : '';

  return (
    <div className="settings-row static">
      <span className="settings-icon"><Info size={18} /></span>
      <span className="settings-text">
        <span className="settings-label">Quo {update?.current ?? desktop.version}</span>
        {updateDetail(update) && <span className="settings-detail" aria-live="polite">{updateDetail(update)}</span>}
      </span>
      {updates && state === 'ready' && <button type="button" className="btn btn-glass press small" onClick={() => run(updates.install)}>Restart</button>}
      {state === 'available' && <a className="btn btn-glass press small" href={DOWNLOAD_PAGE} target="_blank" rel="noreferrer">Download</a>}
      {updates && !['ready', 'available', 'flathub', 'off'].includes(state) && (
        <button type="button" className="btn btn-glass press small" disabled={busy} onClick={() => run(updates.check)}>
          {state === 'checking' ? 'Checking…' : state === 'downloading' ? `Downloading${percent}` : 'Check for updates'}
        </button>
      )}
    </div>
  );
}
