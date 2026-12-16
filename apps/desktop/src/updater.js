'use strict';

// Auto-update from GitHub Releases (electron-updater reads the latest*.yml
// files electron-builder publishes). Failures, e.g. offline, are only logged.
// The check is the one thing Quo contacts by itself at start-up, so the person can
// turn it off: Help → Check for Updates at Start-up (saved in updates.json). Settings → About shows the version and
// checks when asked, with the start-up check on or off (setupUpdates below).
//
// macOS installs an update only into an app with a Developer ID signature (Squirrel.Mac). The Mac app is ad-hoc signed
// (no paid Apple membership), so there it downloads nothing: it says once per version that a new Quo is out, with a
// button to the download page (or run the install command again).
//
// The Flathub build never checks: Flathub (and the person's software centre) updates it.

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { app, BrowserWindow, dialog, shell } = require('electron');
const { inFlatpak } = require('./flatpak');
const { requestRelaunch, RELAUNCH_ENV } = require('./appimage');

const DOWNLOAD_PAGE = 'https://quo.computer/#desktop';

const prefsFile = dir => path.join(dir ?? app.getPath('userData'), 'updates.json');

const readPrefs = dir => {
  try {
    const prefs = JSON.parse(fs.readFileSync(prefsFile(dir), 'utf8'));
    return prefs && typeof prefs === 'object' ? prefs : {};
  } catch {
    return {};
  }
};
const writePrefs = (patch, dir) => fs.writeFileSync(prefsFile(dir), JSON.stringify({ ...readPrefs(dir), ...patch }));

/** Whether Quo checks for a new version when it starts: yes, unless the person turned it off. */
function readUpdateChecks(dir) {
  return readPrefs(dir).check !== false;
}

function writeUpdateChecks(on, dir) {
  writePrefs({ check: on === true }, dir);
}

/** The newest version the person was already told about (Macs that can't update themselves), so it's said once. */
const toldAbout = dir => (typeof readPrefs(dir).told === 'string' ? readPrefs(dir).told : null);
const rememberTold = (version, dir) => writePrefs({ told: version }, dir);

/** Whether codesign's description of the app shows a Developer ID signature, the only kind Squirrel.Mac updates. */
const hasDeveloperId = description => /^Authority=Developer ID Application:/m.test(String(description ?? ''));

/** Whether this build can install its own updates: everywhere but on a Mac without a Developer ID signature. */
function canSelfUpdate() {
  if (process.platform !== 'darwin') return Promise.resolve(true);
  const bundle = path.resolve(process.execPath, '..', '..', '..'); // …/Quo.app/Contents/MacOS/Quo
  return new Promise(resolve => {
    execFile('codesign', ['-dv', '--verbose=2', bundle], { timeout: 10_000 }, (error, _stdout, stderr) => resolve(!error && hasDeveloperId(stderr)));
  });
}

async function tellAboutUpdate(info) {
  if (!info?.version || toldAbout() === info.version) return;
  rememberTold(info.version);
  const options = {
    type: 'info',
    buttons: ['Download', 'Later'],
    defaultId: 0,
    cancelId: 1,
    message: `Quo ${info.version} is out.`,
    detail: 'This Mac version can’t update itself yet. Download the new version, or run the install command again: curl -fsSL https://quo.computer/install.sh | sh. Your chats and models are kept.',
  };
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  if (response === 0) await shell.openExternal(DOWNLOAD_PAGE);
}

const warn = error => console.warn('[updater]', String(error?.message ?? error).split('\n')[0]);

/**
 * Installs the downloaded update and restarts into it. Started by Quo's own AppImage launch (main.js), that launch starts
 * the new version (appimage.js: relaunchFile), so the updater only installs: one it started would end with this process
 * in a sandbox with its own process space. The note is written as Quo quits, only when the install worked.
 */
function restartInto(autoUpdater, { env = process.env, onQuit = listener => app.once('will-quit', listener) } = {}) {
  if (!env[RELAUNCH_ENV] || !env.APPIMAGE) return autoUpdater.quitAndInstall();
  let target = env.APPIMAGE;
  let failed = false;
  autoUpdater.autoRunAppAfterInstall = false;
  autoUpdater.once('appimage-filename-updated', renamed => (target = renamed));
  autoUpdater.once('error', () => (failed = true));
  onQuit(() => {
    if (failed) return;
    try {
      requestRelaunch(target, env[RELAUNCH_ENV]);
    } catch (error) {
      warn(error);
    }
  });
  return autoUpdater.quitAndInstall();
}

/**
 * Installs an update at most once, and only while its download is there. electron-updater replaces an AppImage by
 * deleting it and moving the download into its place, so a second install deletes the new AppImage and has nothing to
 * move: Quo is gone (it happened in a sandbox on 16 December 2026). Its quit handler runs a second install whenever
 * quitAndInstall is called again after one that worked (the refusal clears its own mark), and another Quo sharing the
 * download (a second sandbox) would do the same as it quits. `missing` hears of a download that has gone.
 */
function installOnce(autoUpdater, { exists = file => fs.existsSync(file), missing = () => {} } = {}) {
  if (typeof autoUpdater.install !== 'function') return; // macOS: Quo's Mac app doesn't install updates
  const install = autoUpdater.install.bind(autoUpdater);
  let installed = false;
  autoUpdater.install = (...args) => {
    if (installed) return false;
    const file = autoUpdater.installerPath;
    if (typeof file !== 'string' || !exists(file)) {
      missing();
      return false;
    }
    installed = install(...args) === true;
    return installed;
  };
}

/**
 * Replies running in the app's windows, as each page reports them (web chat/runs.ts). Restarting cuts them off, so a
 * restart waits for them: the prompt after a download appears only once nothing is running, and a restart the person
 * asks for while something is offers to wait.
 */
function workTracker() {
  const counts = new Map();
  const waiting = [];
  const busy = () => [...counts.values()].reduce((sum, count) => sum + count, 0);
  const settle = () => {
    if (busy() === 0) for (const callback of waiting.splice(0)) callback();
  };
  return {
    busy,
    /** What one window reports; a window that closes counts as nothing running. */
    set(id, count) {
      const running = Number.isInteger(count) && count > 0 ? Math.min(count, 1000) : 0;
      if (running) counts.set(id, running);
      else counts.delete(id);
      settle();
    },
    /** Runs `callback` once nothing is running (now, if nothing is). */
    whenIdle(callback) {
      if (busy() === 0) callback();
      else waiting.push(callback);
    },
  };
}

/** Restarting would stop work in progress: wait for it, restart now, or not at all. */
async function confirmRestart(count) {
  const options = {
    type: 'question',
    buttons: ['Restart when they finish', 'Restart now', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    message: count === 1 ? 'Quo is still working in a chat.' : `Quo is still working in ${count} chats.`,
    detail: 'Restarting now stops that work where it is. Quo can restart by itself as soon as it finishes.',
  };
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  return ['wait', 'now', 'cancel'][response] ?? 'cancel';
}

/** Asks to restart into a downloaded update (after a check at start-up; one started in Settings shows a Restart button there). */
async function askToRestart(info, install) {
  const options = {
    type: 'info',
    buttons: ['Restart', 'Later'],
    defaultId: 0,
    cancelId: 1,
    message: 'A new version of Quo is ready. Restart to update?',
    detail: `Quo ${info.version} has been downloaded.`,
  };
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  if (response === 0) install();
}

/**
 * The one updater, for the check at start-up and the one the person starts in Settings → About. Its state is what the
 * page shows: idle, checking, current (up to date), downloading (with a percent), ready (restart to finish), available
 * (a Mac that can't update itself: the download page), error, or why there are no updates here: flathub, off.
 * `load` gives electron-updater's autoUpdater and whether this build can install its own updates; `blocked` says why
 * not to check at all.
 */
function updateController({ load, version, blocked, tell = tellAboutUpdate, ask = askToRestart, work = workTracker(), confirm = confirmRestart }) {
  let state = { state: 'idle' };
  let byPerson = false;
  let wired = null;
  let waitingToRestart = false;
  /** Restarts now. A wait for replies is over then: the windows closing as Quo quits must not restart it a second time. */
  const restartNow = autoUpdater => {
    waitingToRestart = false;
    return restartInto(autoUpdater);
  };
  /** Restarts into the update, unless replies are running: then the person chooses to wait for them, go now, or not. */
  const restart = async () => {
    const autoUpdater = await wire();
    if (work.busy() === 0) return restartNow(autoUpdater);
    const choice = await confirm(work.busy());
    if (choice === 'now') return restartNow(autoUpdater);
    if (choice !== 'wait') {
      waitingToRestart = false;
      return;
    }
    if (waitingToRestart) return;
    waitingToRestart = true;
    work.whenIdle(() => {
      if (waitingToRestart) restartNow(autoUpdater);
    });
  };
  const wire = () =>
    (wired ??= (async () => {
      const { autoUpdater, selfUpdate } = await load();
      installOnce(autoUpdater, {
        missing: () => {
          warn('the downloaded update has gone, so nothing was installed');
          state = { state: 'error' };
        },
      });
      autoUpdater.autoDownload = selfUpdate;
      // "Later" still installs the update the next time Quo quits.
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.on('error', error => {
        warn(error);
        if (state.state === 'checking' || state.state === 'downloading') state = { state: 'error' };
      });
      autoUpdater.on('update-not-available', () => {
        state = { state: 'current' };
      });
      autoUpdater.on('update-available', info => {
        state = selfUpdate ? { state: 'downloading', version: info.version, percent: 0 } : { state: 'available', version: info.version };
        // Checked in Settings, the page shows it; at start-up the person is told once per version.
        if (!selfUpdate && !byPerson) tell(info).catch(warn);
      });
      autoUpdater.on('download-progress', progress => {
        if (state.state === 'downloading') state = { ...state, percent: Math.max(0, Math.min(100, Math.round(Number(progress?.percent) || 0))) };
      });
      autoUpdater.on('update-downloaded', info => {
        state = { state: 'ready', version: info.version };
        // Asked once nothing is running, never in the middle of a reply.
        if (!byPerson) work.whenIdle(() => ask(info, () => restart().catch(warn)).catch(warn));
      });
      return autoUpdater;
    })());
  const status = () => ({ ...(blocked() ? { state: blocked() } : state), current: version, ...(state.state === 'ready' && waitingToRestart ? { waiting: true } : {}) });
  return {
    status,
    /** Checks GitHub for a newer version, unless one is already being checked, downloaded or ready. */
    async check({ person = false } = {}) {
      if (blocked() || ['checking', 'downloading', 'ready'].includes(state.state)) return status();
      if (person) byPerson = true;
      try {
        const autoUpdater = await wire();
        state = { state: 'checking' };
        const result = await autoUpdater.checkForUpdates();
        if (state.state === 'checking') state = result?.isUpdateAvailable ? { state: 'available', version: result.updateInfo?.version ?? null } : { state: 'current' };
      } catch (error) {
        warn(error);
        state = { state: 'error' };
      }
      return status();
    },
    /** Restarts into the downloaded update (or waits for running replies, as the person chooses); nothing before one is ready. */
    async install() {
      if (state.state === 'ready') await restart();
      return status();
    },
  };
}

let controller = null;
const work = workTracker();
const updates = () =>
  (controller ??= updateController({
    work,
    load: async () => {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.logger = null;
      return { autoUpdater, selfUpdate: await canSelfUpdate() };
    },
    version: app.getVersion(),
    blocked: () => (inFlatpak() ? 'flathub' : !app.isPackaged || process.env.QUO_DISABLE_UPDATES === '1' ? 'off' : null),
  }));

async function initAutoUpdates() {
  if (readUpdateChecks()) await updates().check();
}

const seen = new Set(); // windows whose reports are counted (updates:busy)

/** Settings → About: the page can ask for the state, to check, or to restart into a ready update. Nothing else, no arguments. */
function setupUpdates() {
  const { ipcMain } = require('electron');
  const { trusted } = require('./trust');
  const handle = (channel, task) =>
    ipcMain.handle(channel, async event => {
      if (!trusted(event)) return { error: { code: 'untrusted', message: 'Not allowed.' } };
      try {
        return { ok: await task() };
      } catch (error) {
        warn(error);
        return { error: { code: 'failed', message: 'Something went wrong.' } };
      }
    });
  handle('updates:status', () => updates().status());
  handle('updates:check', () => updates().check({ person: true }));
  handle('updates:install', () => updates().install());
  // How many replies are running in this window: only a whole number, kept per window, gone with the window.
  ipcMain.handle('updates:busy', (event, payload) => {
    if (!trusted(event)) return { error: { code: 'untrusted', message: 'Not allowed.' } };
    const id = event.sender.id;
    if (!seen.has(id)) {
      seen.add(id);
      event.sender.once('destroyed', () => {
        seen.delete(id);
        work.set(id, 0);
      });
    }
    work.set(id, payload?.count);
    return { ok: true };
  });
}

module.exports = { initAutoUpdates, setupUpdates, updateController, restartInto, installOnce, workTracker, readUpdateChecks, writeUpdateChecks, hasDeveloperId, toldAbout, rememberTold };
