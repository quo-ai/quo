#!/usr/bin/env node
'use strict';
/**
 * Which of CI's jobs a push or pull request needs, from the files it changed: `node scripts/ci-areas.js <base> <head>`
 * prints `mobile=…`, `web=…`, `desktop=…` and `interop=…` lines for $GITHUB_OUTPUT. Generous on purpose: the web app's
 * tests read the desktop app, the phone app's constants and sync code, and the website; the desktop's read the web app
 * and the website. CI itself, the shared scripts, or a base it can't compare with (a new branch, a force push): all.
 *
 * `mac`: the desktop tests on macOS too, only when the desktop app itself changed. What differs on a Mac (paths, the
 * engine for Macs, signing) lives there; a change to the web app or the website is tested on Linux and Windows, and the
 * Mac runners are the slowest to start. Printed as `desktop_os`, the list the desktop job runs on.
 */
const { execFileSync } = require('node:child_process');

const ALL = { mobile: true, web: true, desktop: true, interop: true, mac: true };

function areas(files) {
  const touched = prefix => files.some(file => file.startsWith(prefix));
  if (files.some(file => file.startsWith('.github/') || file.startsWith('scripts/') || /^package(-lock)?\.json$/.test(file))) return { ...ALL };
  const mobile = touched('apps/mobile/');
  const web = touched('apps/web/') || touched('apps/desktop/') || touched('website/') || touched('apps/mobile/constants/') || touched('apps/mobile/services/sync/');
  const desktop = touched('apps/desktop/') || touched('apps/web/') || touched('website/');
  const interop = touched('apps/web/') || touched('apps/mobile/');
  const mac = touched('apps/desktop/');
  return { mobile, web, desktop, interop, mac };
}

/** The systems the desktop job runs on. */
// Intel: GitHub's Apple-chip Mac runners have been short (jobs cancelled before they started, "not acquired by Runner").
const desktopSystems = result => JSON.stringify(['ubuntu-latest', 'windows-latest', ...(result.mac ? ['macos-26-intel'] : [])]);

function changedFiles(base, head) {
  if (!base || /^0+$/.test(base)) return null;
  try {
    return execFileSync('git', ['diff', '--name-only', base, head], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    return null; // a base this clone doesn't have
  }
}

if (require.main === module) {
  const files = changedFiles(process.argv[2], process.argv[3] || 'HEAD');
  const result = files ? areas(files) : ALL;
  for (const [name, needed] of Object.entries(result)) if (name !== 'mac') console.log(`${name}=${needed}`);
  console.log(`desktop_os=${desktopSystems(result)}`);
}

module.exports = { areas, changedFiles, desktopSystems };
