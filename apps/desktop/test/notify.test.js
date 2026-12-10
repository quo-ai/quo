'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { announcement, createNotifier, GAP_MS, APP_ID } = require('../src/notify');

// A system notification when a reply is ready and Quo isn't in front (src/notify.js).
const harness = (focused = false) => {
  const shown = [];
  let flashes = 0;
  let clock = 1_000_000;
  const notify = createNotifier({ focused: () => focused, show: what => shown.push(what), attention: () => flashes++, now: () => clock });
  return { notify, shown, flashes: () => flashes, wait: ms => (clock += ms), focus: value => (focused = value) };
};

test('says what happened in Quo’s own words, with the chat’s name as one plain line', () => {
  assert.deepEqual(announcement({ kind: 'done', chat: 'Fix the login tests' }), { title: 'Reply ready', body: 'Fix the login tests' });
  assert.deepEqual(announcement({ kind: 'failed', chat: 'Fix the login tests' }), { title: 'A reply couldn’t be finished', body: 'Fix the login tests' });
  assert.deepEqual(announcement({ kind: 'question', chat: '' }), { title: 'Quo has a question for you', body: 'Quo' });
  // The page can't choose the words: a kind Quo doesn't have shows nothing, and a title it sends is ignored.
  for (const payload of [null, undefined, 'done', {}, { kind: 'Your password expired' }, { kind: '__proto__' }, { kind: 'constructor', chat: 'x' }]) assert.equal(announcement(payload), null);
  assert.deepEqual(announcement({ kind: 'done', chat: 'x', title: 'Click here', body: 'Now' }), { title: 'Reply ready', body: 'x' });
});

test('keeps the chat’s name to one short plain line', () => {
  const { body } = announcement({ kind: 'done', chat: 'Line one\nLine two\r\n\tand\u0000 a\u2028 tab ' + 'x'.repeat(200) });
  assert.ok(!/[\n\r\t\u0000\u2028]/.test(body));
  assert.ok(body.startsWith('Line one Line two and a tab'));
  assert.equal(body.length, 80);
  assert.equal(announcement({ kind: 'done', chat: { toString: () => 'object' } }).body, 'Quo');
  assert.equal(announcement({ kind: 'done', chat: 42 }).body, 'Quo');
});

test('shows nothing while Quo is the window in front', () => {
  const quo = harness(true);
  assert.equal(quo.notify({ kind: 'done', chat: 'A chat' }), false);
  assert.equal(quo.shown.length, 0);
  assert.equal(quo.flashes(), 0);
  quo.focus(false);
  assert.equal(quo.notify({ kind: 'done', chat: 'A chat' }), true);
  assert.deepEqual(quo.shown, [{ title: 'Reply ready', body: 'A chat' }]);
  assert.equal(quo.flashes(), 1);
});

test('shows at most one every few seconds, so many replies ending together don’t flood the screen', () => {
  const quo = harness();
  assert.equal(quo.notify({ kind: 'done', chat: 'One' }), true);
  assert.equal(quo.notify({ kind: 'done', chat: 'Two' }), false);
  quo.wait(GAP_MS - 1);
  assert.equal(quo.notify({ kind: 'failed', chat: 'Three' }), false);
  quo.wait(1);
  assert.equal(quo.notify({ kind: 'question', chat: 'Four' }), true);
  assert.deepEqual(quo.shown.map(what => what.body), ['One', 'Four']);
  // A request that shows nothing doesn't use up the turn.
  quo.wait(GAP_MS);
  assert.equal(quo.notify({ kind: 'nonsense' }), false);
  assert.equal(quo.notify({ kind: 'done', chat: 'Five' }), true);
});

test('carries the id the Windows installer gives the app, or its notifications show under another name', () => {
  const config = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8');
  assert.equal(/^appId:\s*(\S+)/m.exec(config)?.[1], APP_ID);
});
