'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * An AppImage run without FUSE (--appimage-extract-and-run, or APPIMAGE_EXTRACT_AND_RUN=1) runs from a folder its runtime
 * unpacks to $TMPDIR/appimage_extracted_<md5>, and deletes that folder when the launch exits. Quo runs one copy at a time,
 * so a second launch (the menu again, a quo:// link) exits at once, and its runtime deletes the folder the running Quo
 * uses: what it hasn't opened yet (the Claude Agent SDK, the engine, parts of the page) is gone.
 *
 * So Quo, started from such a folder, makes its own copy beside it, as hard links (instant, and no more space: the same
 * files), and runs from there, where no runtime deletes anything: the launch starts the copy and waits for it (main.js),
 * since a sandbox or container may end with its first process. The copy is used only when it is a real folder of
 * this user's, closed to others, so nothing another account put in the shared temporary folder ever runs. It goes when
 * Quo quits, and copies left from other versions go when Quo next starts.
 */

const EXTRACTED = /^appimage_extracted_([0-9a-f]{32})$/;
const COPY = /^quo-[0-9a-f]{32}$/;
const DONE = '.quo-copied';

/** The runtime's folder Quo runs from, or null. */
function extractedRoot(execPath = process.execPath) {
  const dir = path.dirname(execPath);
  return EXTRACTED.test(path.basename(dir)) ? dir : null;
}

/** A folder of this user's that only they can enter (not a link someone else left). */
function ours(dir) {
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function linkTree(from, to, mode) {
  fs.mkdirSync(to, { mode });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(source), target);
    else if (entry.isDirectory()) linkTree(source, target, fs.statSync(source).mode & 0o777);
    else fs.linkSync(source, target);
  }
}

/**
 * Where Quo should run from instead of the runtime's folder: its own copy, made now if it isn't there yet. Null when Quo
 * doesn't run from such a folder, or the copy can't be made (another disk) or isn't safely ours: then it runs as it is.
 */
function stableCopy({ execPath = process.execPath } = {}) {
  const root = extractedRoot(execPath);
  if (!root) return null;
  const copy = path.join(path.dirname(root), `quo-${EXTRACTED.exec(path.basename(root))[1]}`);
  try {
    if (fs.existsSync(copy) || isLink(copy)) {
      if (!ours(copy)) return null;
      if (!fs.existsSync(path.join(copy, DONE))) fs.rmSync(copy, { recursive: true, force: true }); // left half made
    }
    if (!fs.existsSync(copy)) {
      linkTree(root, copy, 0o700);
      fs.writeFileSync(path.join(copy, DONE), '');
    }
    return ours(copy) ? { root, copy, execPath: path.join(copy, path.basename(execPath)) } : null;
  } catch {
    fs.rmSync(copy, { recursive: true, force: true });
    return null;
  }
}

const isLink = file => {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
};

/** The environment for the copy: everything the AppImage's AppRun pointed into the runtime's folder, pointed at the copy. */
function movedEnv(env, root, copy) {
  return Object.fromEntries(Object.entries(env).map(([name, value]) => [name, typeof value === 'string' ? value.split(root).join(copy) : value]));
}

const RELAUNCH_DIR = /^quo-relaunch-[A-Za-z0-9]{6}$/;

/**
 * Removes this user's copies of other versions, and note folders a launch left behind (one that crashed), keeping this
 * launch's own. Called once Quo holds its single-instance lock, so no other copy is in use.
 */
function removeOtherCopies(execPath = process.execPath, note = process.env.QUO_RELAUNCH) {
  const current = path.dirname(execPath);
  if (!COPY.test(path.basename(current))) return;
  const parent = path.dirname(current);
  const mine = note ? path.dirname(note) : null;
  for (const name of fs.readdirSync(parent)) {
    const dir = path.join(parent, name);
    if ((COPY.test(name) || RELAUNCH_DIR.test(name)) && dir !== current && dir !== mine && ours(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Restarting into an update. The launch that waits for the copy (main.js) must start the new version itself: in a
 * sandbox with its own process space everything ends with the first process, so a new version the copy started as it
 * quit would end with it. So the launch makes a private folder (only this user can enter it) and tells the copy where
 * to leave a note; the updater writes the new AppImage's path there as it quits (updater.js), and the launch starts it.
 */
const RELAUNCH_ENV = 'QUO_RELAUNCH';

/** Where the copy may ask for the new version to be started: a file in a fresh private folder, or null. */
function relaunchFile() {
  try {
    return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'quo-relaunch-')), 'next');
  } catch {
    return null;
  }
}

/** Run by the copy as it quits into an update: the AppImage to start next. */
function requestRelaunch(target, file = process.env[RELAUNCH_ENV]) {
  if (!file || typeof target !== 'string' || !path.isAbsolute(target)) return false;
  fs.writeFileSync(file, target, { mode: 0o600 });
  return true;
}

/**
 * The AppImage to start now that the copy has quit, or null. Only one the updater put where the AppImage was: an
 * absolute path to an executable file of this user's, in the same folder as the AppImage Quo started from. The note's
 * folder goes either way.
 */
function takeRelaunch(file, appImage = process.env.APPIMAGE) {
  if (!file) return null;
  let target = '';
  try {
    target = fs.readFileSync(file, 'utf8').trim();
  } catch {
    // No note: the copy quit without an update.
  }
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  if (!target || !appImage || !path.isAbsolute(target) || path.dirname(target) !== path.dirname(appImage)) return null;
  try {
    const stat = fs.lstatSync(target);
    return stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o100) !== 0 ? target : null;
  } catch {
    return null;
  }
}

/** The copy Quo runs from, if it does (so it can go when Quo quits). */
const runningCopy = (execPath = process.execPath) => (COPY.test(path.basename(path.dirname(execPath))) && ours(path.dirname(execPath)) ? path.dirname(execPath) : null);

module.exports = { stableCopy, movedEnv, removeOtherCopies, runningCopy, extractedRoot, relaunchFile, requestRelaunch, takeRelaunch, RELAUNCH_ENV };
