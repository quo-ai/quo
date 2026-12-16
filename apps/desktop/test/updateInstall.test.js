'use strict';

// electron-updater's own AppImage install, replayed on throwaway files: what deleted Quo in a sandbox on 16 December
// 2026, and Quo's guard against it (installOnce, src/updater.js). electron-updater deletes the AppImage and then moves
// the download into its place; a second install deletes the new AppImage and has nothing left to move.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { afterEach, test } = require('node:test');
const { tempDir } = require('./tempdir');

// quitAndInstall tells Electron's own autoUpdater that the app is quitting: a stand-in, as the tests run in Node.
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { autoUpdater: new EventEmitter() } };
const { AppImageUpdater } = require('electron-updater');
const { installOnce } = require('../src/updater');

const before = process.env.APPIMAGE;
afterEach(() => {
  if (before === undefined) delete process.env.APPIMAGE;
  else process.env.APPIMAGE = before;
});

/** Quo's AppImage and a downloaded update beside it, as small scripts (installing runs the new one once). */
function files() {
  const dir = tempDir('quo-update-');
  const appImage = path.join(dir, 'bin', 'quo');
  const download = path.join(dir, 'cache', 'pending', 'Quo-linux-x86_64.AppImage');
  for (const [file, which] of [[appImage, 'old'], [download, 'new']]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `#!/bin/sh\n# ${which}\nexit 0\n`, { mode: 0o755 });
  }
  process.env.APPIMAGE = appImage;
  return { appImage, download };
}

/** electron-updater's AppImage updater holding a downloaded update, in an app that can be made to quit. */
function updaterFor(download) {
  const onQuit = [];
  const app = { version: '1.9.4', name: 'Quo', isPackaged: true, onQuit: handler => onQuit.push(handler), quit: () => {}, whenReady: () => Promise.resolve(), relaunch: () => {} };
  const updater = new AppImageUpdater(null, app);
  updater.logger = null;
  updater.downloadedUpdateHelper = { file: download, downloadedFileInfo: { isAdminRightsRequired: false } };
  const errors = [];
  updater.on('error', error => errors.push(String(error?.message ?? error).split('\n')[0]));
  updater.addQuitHandler(); // as after a download: "Later" still installs when Quo quits
  return { updater, errors, quit: () => onQuit.forEach(handler => handler(0)) };
}

const which = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').match(/# (\w+)/)[1] : 'gone');

test('on its own, electron-updater deletes the new AppImage when a restart is asked for twice and Quo quits', () => {
  if (process.platform === 'win32') return;
  const { appImage, download } = files();
  const { updater, errors, quit } = updaterFor(download);
  updater.quitAndInstall();
  assert.equal(which(appImage), 'new');
  updater.quitAndInstall(); // refused, but the refusal clears its mark
  quit(); // so its quit handler installs again
  assert.equal(which(appImage), 'gone', 'electron-updater no longer does this: installOnce may not be needed');
  assert.match(errors.join(' '), /mv/);
});

test('with Quo’s guard, the new AppImage stays: a second restart and the quit handler install nothing', () => {
  if (process.platform === 'win32') return;
  const { appImage, download } = files();
  const { updater, errors, quit } = updaterFor(download);
  installOnce(updater);
  updater.quitAndInstall();
  updater.quitAndInstall();
  quit();
  assert.equal(which(appImage), 'new');
  assert.equal(fs.statSync(appImage).mode & 0o111, 0o111);
  assert.deepEqual(errors, []);
});

test('a download that has gone is never installed, so the AppImage Quo runs from stays', () => {
  if (process.platform === 'win32') return;
  const { appImage, download } = files();
  fs.rmSync(download); // another Quo sharing the download installed it, or it was cleared
  const unguarded = updaterFor(download);
  const guarded = updaterFor(download);
  const missing = [];
  installOnce(guarded.updater, { missing: () => missing.push('gone') });
  guarded.updater.quitAndInstall();
  guarded.quit();
  assert.equal(which(appImage), 'old');
  assert.ok(missing.length >= 1);
  unguarded.updater.quitAndInstall(); // without the guard: the AppImage goes first, then the move fails
  assert.equal(which(appImage), 'gone');
});

test('two Quos sharing one download (two sandboxes): the second to quit leaves the first one’s install alone', () => {
  if (process.platform === 'win32') return;
  const { appImage, download } = files();
  const first = updaterFor(download);
  const second = updaterFor(download);
  installOnce(first.updater);
  installOnce(second.updater);
  first.updater.quitAndInstall();
  first.quit();
  second.quit();
  assert.equal(which(appImage), 'new');
  assert.deepEqual([...first.errors, ...second.errors], []);
});
