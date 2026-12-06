'use strict';

const fs = require('node:fs');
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

/** Removes this user's copies of other versions (called once Quo holds its single-instance lock, so none is in use). */
function removeOtherCopies(execPath = process.execPath) {
  const current = path.dirname(execPath);
  if (!COPY.test(path.basename(current))) return;
  const parent = path.dirname(current);
  for (const name of fs.readdirSync(parent)) {
    const dir = path.join(parent, name);
    if (COPY.test(name) && dir !== current && ours(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The copy Quo runs from, if it does (so it can go when Quo quits). */
const runningCopy = (execPath = process.execPath) => (COPY.test(path.basename(path.dirname(execPath))) && ours(path.dirname(execPath)) ? path.dirname(execPath) : null);

module.exports = { stableCopy, movedEnv, removeOtherCopies, runningCopy, extractedRoot };
