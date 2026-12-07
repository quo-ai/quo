'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { desktopSystems, areas, changedFiles } = require('./ci-areas');

test('a change to one app runs that app’s jobs and the ones whose tests read it', () => {
  assert.deepEqual(areas(['apps/mobile/app/index.tsx']), { mobile: true, web: false, desktop: false, interop: true, mac: false });
  assert.deepEqual(areas(['apps/web/src/App.tsx']), { mobile: false, web: true, desktop: true, interop: true, mac: false }); // tested on Linux and Windows
  assert.deepEqual(areas(['apps/desktop/src/main.js']), { mobile: false, web: true, desktop: true, interop: false, mac: true });
  assert.deepEqual(areas(['website/index.html']), { mobile: false, web: true, desktop: true, interop: false, mac: false });
  // The web app's tests read the phone app's model list and its copy of the sync engine.
  assert.equal(areas(['apps/mobile/constants/models.ts']).web, true);
  assert.equal(areas(['apps/mobile/services/sync/engine.ts']).web, true);
});

test('CI, the shared scripts and the root package files run everything; notes alone run none of the apps', () => {
  for (const file of ['.github/workflows/ci.yml', 'scripts/check-secrets.js', 'package.json']) {
    assert.deepEqual(areas([file]), { mobile: true, web: true, desktop: true, interop: true, mac: true }, file);
  }
  assert.deepEqual(areas(['README.md', 'CHANGELOG.md', 'CLAUDE.md']), { mobile: false, web: false, desktop: false, interop: false, mac: false });
});

test('a base it can’t compare with means every job', () => {
  assert.equal(changedFiles('', 'HEAD'), null);
  assert.equal(changedFiles('0000000000000000000000000000000000000000', 'HEAD'), null);
  assert.equal(changedFiles('not-a-commit-anywhere', 'HEAD'), null);
});

test('the desktop job runs on macOS only when the desktop app changed', () => {
  assert.equal(desktopSystems(areas(['apps/web/src/App.tsx'])), '["ubuntu-latest","windows-latest"]');
  assert.equal(desktopSystems(areas(['apps/desktop/src/main.js'])), '["ubuntu-latest","windows-latest","macos-26-intel"]');
  assert.equal(desktopSystems(areas(['.github/workflows/ci.yml'])), '["ubuntu-latest","windows-latest","macos-26-intel"]');
});
