'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { lowerPriority } = require('../src/engine/priority');

test('a model’s process runs below normal priority, so the window and other programs come first', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore', windowsHide: true });
  try {
    assert.equal(lowerPriority(child.pid), true);
    assert.equal(os.getPriority(child.pid), os.constants.priority.PRIORITY_BELOW_NORMAL);
  } finally {
    child.kill();
  }
});

test('where the system refuses, the process carries on at normal priority', () => {
  assert.equal(lowerPriority(12345, () => { throw Object.assign(new Error('not allowed'), { code: 'EACCES' }); }), false);
  assert.equal(lowerPriority(undefined), false);
});
