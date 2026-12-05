'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./tempdir');
const { hasDeveloperId, readUpdateChecks, rememberTold, toldAbout, writeUpdateChecks } = require('../src/updater');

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
