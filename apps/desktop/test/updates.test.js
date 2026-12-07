'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./tempdir');
const { hasDeveloperId, readUpdateChecks, rememberTold, restartInto, toldAbout, writeUpdateChecks } = require('../src/updater');
const { relaunchFile, takeRelaunch } = require('../src/appimage');

test('update checks are on until the person turns them off, and a damaged setting means on', () => {
  const dir = tempDir('quo-updates-');
  assert.equal(readUpdateChecks(dir), true);
  writeUpdateChecks(false, dir);
  assert.equal(readUpdateChecks(dir), false);
  writeUpdateChecks(true, dir);
  assert.equal(readUpdateChecks(dir), true);
  fs.writeFileSync(path.join(dir, 'updates.json'), '{not json');
  assert.equal(readUpdateChecks(dir), true);
});

test('a Mac app updates itself only with a Developer ID signature; ad-hoc and unsigned ones are told instead', () => {
  assert.equal(hasDeveloperId('Executable=/Applications/Quo.app/Contents/MacOS/Quo\nAuthority=Developer ID Application: Astra Labs Ltd (ABCDE12345)\nAuthority=Developer ID Certification Authority\nTeamIdentifier=ABCDE12345'), true);
  assert.equal(hasDeveloperId('Executable=/Applications/Quo.app/Contents/MacOS/Quo\nSignature=adhoc\nTeamIdentifier=not set'), false);
  assert.equal(hasDeveloperId('Authority=Apple Development: someone (X)'), false);
  assert.equal(hasDeveloperId('code object is not signed at all'), false);
  assert.equal(hasDeveloperId(undefined), false);
});

test('a new version is told about once, and the update switch is kept alongside', () => {
  const dir = tempDir('quo-updates-told-');
  writeUpdateChecks(false, dir);
  assert.equal(toldAbout(dir), null);
  rememberTold('1.6.0', dir);
  assert.equal(toldAbout(dir), '1.6.0');
  assert.equal(readUpdateChecks(dir), false);
  writeUpdateChecks(true, dir);
  assert.equal(toldAbout(dir), '1.6.0');
});

// The updater behind Settings → About, with a stand-in for electron-updater.
const { EventEmitter } = require('node:events');
const { updateController } = require('../src/updater');

function fakeUpdater(result) {
  const updater = new EventEmitter();
  updater.installs = 0;
  updater.checks = 0;
  updater.quitAndInstall = () => updater.installs++;
  updater.checkForUpdates = async () => {
    updater.checks++;
    if (result instanceof Error) throw result;
    if (result) {
      updater.emit('update-available', { version: result });
      return { isUpdateAvailable: true, updateInfo: { version: result } };
    }
    updater.emit('update-not-available', {});
    return { isUpdateAvailable: false };
  };
  return updater;
}
const controllerFor = (updater, { selfUpdate = true, blocked = null } = {}) => {
  const told = [];
  const asked = [];
  const controller = updateController({ load: async () => ({ autoUpdater: updater, selfUpdate }), version: '1.8.0', blocked: () => blocked, tell: async info => told.push(info.version), ask: async info => asked.push(info.version) });
  return { controller, told, asked };
};

test('a check the person starts says up to date, or downloads and offers the restart itself', async () => {
  const none = controllerFor(fakeUpdater(null));
  assert.deepEqual(await none.controller.check({ person: true }), { state: 'current', current: '1.8.0' });

  const updater = fakeUpdater('1.8.1');
  const newer = controllerFor(updater);
  assert.deepEqual(await newer.controller.check({ person: true }), { state: 'downloading', version: '1.8.1', percent: 0, current: '1.8.0' });
  updater.emit('download-progress', { percent: 41.6 });
  assert.equal(newer.controller.status().percent, 42);
  // Restarting does nothing until the download is ready.
  await newer.controller.install();
  assert.equal(updater.installs, 0);
  updater.emit('update-downloaded', { version: '1.8.1' });
  assert.deepEqual(newer.controller.status(), { state: 'ready', version: '1.8.1', current: '1.8.0' });
  assert.deepEqual(newer.asked, [], 'the page offers the restart, so no dialog as well');
  await newer.controller.install();
  assert.equal(updater.installs, 1);
});

test('the check at start-up asks to restart in a dialog, and a Mac that cannot update itself is told once', async () => {
  const updater = fakeUpdater('1.8.1');
  const startup = controllerFor(updater);
  await startup.controller.check();
  updater.emit('update-downloaded', { version: '1.8.1' });
  assert.deepEqual(startup.asked, ['1.8.1']);

  const mac = controllerFor(fakeUpdater('1.8.1'), { selfUpdate: false });
  assert.deepEqual(await mac.controller.check(), { state: 'available', version: '1.8.1', current: '1.8.0' });
  assert.deepEqual(mac.told, ['1.8.1']);
  const macByPerson = controllerFor(fakeUpdater('1.8.1'), { selfUpdate: false });
  await macByPerson.controller.check({ person: true });
  assert.deepEqual(macByPerson.told, [], 'asked in Settings: the page shows the download link instead');
});

test('a failed check says so, a busy one is not repeated, and Flathub or a development build never check', async () => {
  const failed = controllerFor(fakeUpdater(new Error('offline')));
  assert.equal((await failed.controller.check({ person: true })).state, 'error');

  const updater = fakeUpdater('1.8.1');
  const busy = controllerFor(updater);
  await busy.controller.check({ person: true });
  await busy.controller.check({ person: true });
  assert.equal(updater.checks, 1);

  for (const why of ['flathub', 'off']) {
    const stub = fakeUpdater('1.8.1');
    const blocked = controllerFor(stub, { blocked: why });
    assert.deepEqual(await blocked.controller.check({ person: true }), { state: why, current: '1.8.0' });
    assert.equal(stub.checks, 0);
  }
});

/** electron-updater's autoUpdater, as far as restarting goes: installing may rename the AppImage, or fail. */
function installingUpdater({ renameTo = null, fail = false } = {}) {
  const updater = new EventEmitter();
  updater.autoRunAppAfterInstall = true;
  updater.installs = [];
  updater.quitAndInstall = () => {
    updater.installs.push({ runsItself: updater.autoRunAppAfterInstall });
    if (fail) updater.emit('error', new Error('could not move the file'));
    else if (renameTo) updater.emit('appimage-filename-updated', renameTo);
  };
  return updater;
}
const posixOnly = { skip: process.platform === 'win32' };

test('under Quo’s own AppImage launch, restarting into an update leaves the launch a note to start it', posixOnly, () => {
  const dir = tempDir('quo-installed-');
  const appImage = path.join(dir, 'quo');
  fs.writeFileSync(appImage, '#!/bin/sh\n', { mode: 0o755 });
  const note = relaunchFile();
  const updater = installingUpdater();
  let quit = null;
  restartInto(updater, { env: { APPIMAGE: appImage, QUO_RELAUNCH: note }, onQuit: listener => (quit = listener) });
  assert.deepEqual(updater.installs, [{ runsItself: false }]); // the updater doesn't start one that would end with Quo
  quit();
  assert.equal(takeRelaunch(note, appImage), appImage);
});

test('a renamed update is the one started, and a failed install leaves no note', posixOnly, () => {
  const dir = tempDir('quo-installed-');
  const old = path.join(dir, 'Quo-1.8.7.AppImage');
  const renamed = path.join(dir, 'Quo-1.8.8.AppImage');
  for (const file of [old, renamed]) fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
  const note = relaunchFile();
  let quit = null;
  restartInto(installingUpdater({ renameTo: renamed }), { env: { APPIMAGE: old, QUO_RELAUNCH: note }, onQuit: listener => (quit = listener) });
  quit();
  assert.equal(takeRelaunch(note, old), renamed);
  const failedNote = relaunchFile();
  restartInto(installingUpdater({ fail: true }), { env: { APPIMAGE: old, QUO_RELAUNCH: failedNote }, onQuit: listener => (quit = listener) });
  quit();
  assert.equal(takeRelaunch(failedNote, old), null);
});

test('without Quo’s own launch, the updater restarts into the update as it always has', () => {
  const updater = installingUpdater();
  let asked = false;
  restartInto(updater, { env: { APPIMAGE: '/opt/quo/quo' }, onQuit: () => (asked = true) });
  assert.deepEqual(updater.installs, [{ runsItself: true }]);
  assert.equal(asked, false);
});
