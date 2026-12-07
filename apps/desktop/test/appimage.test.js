'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir } = require('./tempdir');
const { extractedRoot, movedEnv, removeOtherCopies, runningCopy, stableCopy, relaunchFile, requestRelaunch, takeRelaunch } = require('../src/appimage');

const HASH = '236ca11fb478304098ef0917a9ed1bad';
// AppImages are Linux only; these use Linux ownership, permissions and links, which Windows doesn't have.
const posix = { skip: process.platform === 'win32' };
/** What the AppImage runtime unpacks for a run without FUSE: a 0700 folder named after the AppImage's MD5. */
function unpacked() {
  const tmp = tempDir('quo-appimage-');
  const root = path.join(tmp, `appimage_extracted_${HASH}`);
  fs.mkdirSync(path.join(root, 'resources', 'claude-agent-sdk'), { recursive: true, mode: 0o700 });
  fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, 'quo-desktop'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'resources', 'claude-agent-sdk', 'sdk.mjs'), 'export const x = 1;\n');
  fs.symlinkSync('quo-desktop', path.join(root, 'AppRun'));
  return { tmp, root, execPath: path.join(root, 'quo-desktop'), copy: path.join(tmp, `quo-${HASH}`) };
}

test('Quo knows when it runs from the runtime’s own folder, and only then', () => {
  assert.equal(extractedRoot(`/tmp/appimage_extracted_${HASH}/quo-desktop`), `/tmp/appimage_extracted_${HASH}`);
  for (const other of ['/tmp/.mount_quoAbC/quo-desktop', '/opt/Quo/quo-desktop', `/tmp/appimage_extracted_${HASH}x/quo-desktop`, '/tmp/appimage_extracted_nothex/quo-desktop']) {
    assert.equal(extractedRoot(other), null, other);
  }
});

test('its copy is the same files, closed to others, and survives the runtime deleting its folder', posix, () => {
  const { root, execPath, copy } = unpacked();
  const moved = stableCopy({ execPath });
  assert.deepEqual(moved, { root, copy, execPath: path.join(copy, 'quo-desktop') });
  assert.equal(fs.statSync(copy).mode & 0o777, 0o700);
  const sdk = ['resources', 'claude-agent-sdk', 'sdk.mjs'];
  assert.equal(fs.statSync(path.join(copy, ...sdk)).ino, fs.statSync(path.join(root, ...sdk)).ino, 'a hard link, not a copy');
  assert.equal(fs.readlinkSync(path.join(copy, 'AppRun')), 'quo-desktop');
  fs.rmSync(root, { recursive: true, force: true }); // what a second launch's runtime does
  assert.equal(fs.readFileSync(path.join(copy, ...sdk), 'utf8'), 'export const x = 1;\n');
  assert.equal(runningCopy(path.join(copy, 'quo-desktop')), copy);
});

test('a finished copy is used again; a half-made one of ours is made again', posix, () => {
  const { execPath, copy } = unpacked();
  stableCopy({ execPath });
  fs.writeFileSync(path.join(copy, 'kept'), '');
  stableCopy({ execPath });
  assert.ok(fs.existsSync(path.join(copy, 'kept')), 'used as it was');
  fs.rmSync(path.join(copy, '.quo-copied'));
  stableCopy({ execPath });
  assert.ok(!fs.existsSync(path.join(copy, 'kept')), 'made again');
  assert.ok(fs.existsSync(path.join(copy, '.quo-copied')));
});

test('never runs from a copy it didn’t make for this user: a folder others can enter, or a link planted there', posix, () => {
  const open = unpacked();
  fs.mkdirSync(open.copy, { mode: 0o755 });
  fs.chmodSync(open.copy, 0o755);
  fs.writeFileSync(path.join(open.copy, 'quo-desktop'), 'someone else’s');
  assert.equal(stableCopy({ execPath: open.execPath }), null);
  assert.equal(fs.readFileSync(path.join(open.copy, 'quo-desktop'), 'utf8'), 'someone else’s', 'left alone');

  const planted = unpacked();
  const elsewhere = tempDir('quo-elsewhere-');
  fs.symlinkSync(elsewhere, planted.copy);
  assert.equal(stableCopy({ execPath: planted.execPath }), null);
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing written through the link');
});

test('the copy gets the environment AppRun pointed at the runtime’s folder', () => {
  const root = `/tmp/appimage_extracted_${HASH}`;
  const env = movedEnv({ APPDIR: root, LD_LIBRARY_PATH: `${root}/usr/lib:/usr/lib`, PATH: `${root}:${root}/usr/sbin:/usr/bin`, HOME: '/home/a', APPIMAGE: '/home/a/.local/bin/quo' }, root, `/tmp/quo-${HASH}`);
  assert.deepEqual(env, { APPDIR: `/tmp/quo-${HASH}`, LD_LIBRARY_PATH: `/tmp/quo-${HASH}/usr/lib:/usr/lib`, PATH: `/tmp/quo-${HASH}:/tmp/quo-${HASH}/usr/sbin:/usr/bin`, HOME: '/home/a', APPIMAGE: '/home/a/.local/bin/quo' });
});

test('copies of other versions go when Quo starts; this one, other files and others’ folders stay', posix, () => {
  const { tmp, execPath, copy } = unpacked();
  stableCopy({ execPath });
  const old = path.join(tmp, `quo-${'a'.repeat(32)}`);
  fs.mkdirSync(old, { mode: 0o700 });
  const notOurs = path.join(tmp, `quo-${'b'.repeat(32)}`);
  fs.mkdirSync(notOurs, { mode: 0o755 });
  fs.chmodSync(notOurs, 0o755);
  const unrelated = path.join(tmp, 'quo-notes');
  fs.mkdirSync(unrelated, { mode: 0o700 });
  // Note folders: one a crashed launch left goes; this launch's own, and another user's, stay.
  const stale = path.join(tmp, 'quo-relaunch-Ab12Cd');
  const mine = path.join(tmp, 'quo-relaunch-Zz99Yy');
  const othersNote = path.join(tmp, 'quo-relaunch-Qq00Ww');
  for (const dir of [stale, mine]) fs.mkdirSync(dir, { mode: 0o700 });
  fs.mkdirSync(othersNote, { mode: 0o755 });
  fs.chmodSync(othersNote, 0o755);
  removeOtherCopies(path.join(copy, 'quo-desktop'), path.join(mine, 'next'));
  assert.deepEqual([fs.existsSync(copy), fs.existsSync(old), fs.existsSync(notOurs), fs.existsSync(unrelated)], [true, false, true, true]);
  assert.deepEqual([fs.existsSync(stale), fs.existsSync(mine), fs.existsSync(othersNote)], [false, true, true]);
});

/** An installed AppImage, as the updater leaves it: an executable file in the folder Quo was started from. */
function installed(name = 'quo', mode = 0o755) {
  const dir = tempDir('quo-installed-');
  const file = path.join(dir, name);
  fs.writeFileSync(file, '#!/bin/sh\n', { mode });
  fs.chmodSync(file, mode);
  return { dir, file };
}

test('after an update, the launch starts the AppImage the updater installed, from a note in a private folder', posix, () => {
  const { file } = installed();
  const note = relaunchFile();
  assert.equal(fs.statSync(path.dirname(note)).mode & 0o077, 0); // only this user can enter it
  assert.equal(requestRelaunch(file, note), true);
  assert.equal(takeRelaunch(note, file), file);
  assert.equal(fs.existsSync(path.dirname(note)), false); // the note's folder goes
  // A renamed update (Quo-1.8.8.AppImage beside Quo-1.8.7.AppImage) is in the same folder: started too.
  const renamed = installed('Quo-1.8.7.AppImage');
  const next = path.join(renamed.dir, 'Quo-1.8.8.AppImage');
  fs.writeFileSync(next, '#!/bin/sh\n', { mode: 0o755 });
  const again = relaunchFile();
  requestRelaunch(next, again);
  assert.equal(takeRelaunch(again, renamed.file), next);
});

test('the launch starts nothing without a note, or from a note naming anything but the installed AppImage', posix, () => {
  const { dir, file } = installed();
  const take = target => {
    const note = relaunchFile();
    if (target !== undefined) fs.writeFileSync(note, target);
    const result = takeRelaunch(note, file);
    assert.equal(fs.existsSync(path.dirname(note)), false);
    return result;
  };
  assert.equal(take(undefined), null); // quit without an update
  assert.equal(take(''), null);
  assert.equal(take('quo'), null); // relative
  assert.equal(take(path.join(tempDir('quo-elsewhere-'), 'quo')), null); // another folder
  assert.equal(take('/bin/sh'), null);
  assert.equal(take(path.join(dir, 'missing')), null);
  const plain = path.join(dir, 'not-executable');
  fs.writeFileSync(plain, 'x', { mode: 0o644 });
  assert.equal(take(plain), null);
  const link = path.join(dir, 'link');
  fs.symlinkSync('/bin/sh', link);
  assert.equal(take(link), null); // a link, even in the right folder
  fs.mkdirSync(path.join(dir, 'folder'));
  assert.equal(take(path.join(dir, 'folder')), null);
  assert.equal(takeRelaunch(null, file), null);
  assert.equal(requestRelaunch('relative/quo', relaunchFile()), false);
  assert.equal(requestRelaunch(file, undefined), false);
});
