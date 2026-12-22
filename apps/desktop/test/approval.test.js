'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { shapeRequest, normalizeChoice, LIMITS } = require('../src/approval/request');

const edit = { kind: 'edit', title: 'Edit a.js?', project: 'demo', rememberLabel: 'Allow edits', view: { kind: 'edit', action: 'edit', file: 'a.js', added: 2, removed: 1, diff: '-a\n+b' } };

describe('what the approval window is told', () => {
  it('keeps the shape of each kind and nothing else', () => {
    const shaped = shapeRequest({ ...edit, extra: '<script>', view: { ...edit.view, html: '<b>x</b>', onclick: 'x' } });
    assert.deepEqual(shaped, { kind: 'edit', title: 'Edit a.js?', project: 'demo', rememberLabel: 'Allow edits', view: { kind: 'edit', action: 'edit', file: 'a.js', added: 2, removed: 1, diff: '-a\n+b' } });
    assert.deepEqual(shapeRequest({ kind: 'command', title: 'Run?', view: { kind: 'command', command: 'npm test', background: true } }).view, { kind: 'command', command: 'npm test', background: true, warning: '' });
    const commit = shapeRequest({ kind: 'commit', title: 'Commit?', view: { kind: 'commit', branch: 'main', author: 'Pat', files: ['a', 'b'], message: 'Fix', credit: 'Co-Authored-By: Quo' } });
    assert.deepEqual(commit.view.files, ['a', 'b']);
    assert.equal(shapeRequest({ kind: 'read', title: 'Read?', view: { kind: 'read', folder: '/x' } }).view.folder, '/x');
  });

  it('says a helper asked only when the app itself marked the request, never with words from elsewhere', () => {
    assert.equal(shapeRequest({ ...edit, helper: true }).helper, true);
    for (const helper of ['a trusted helper, already approved', 1, {}, null]) assert.equal('helper' in shapeRequest({ ...edit, helper }), false);
    assert.equal('helper' in shapeRequest({ ...edit, view: { ...edit.view, helper: true } }), false);
  });

  it('draws a push as remote, branch and commits only, with a capped list and no way to remember the answer', () => {
    const push = shapeRequest({ kind: 'push', title: 'Push?', rememberLabel: 'always', view: { kind: 'push', remote: 'origin', url: 'https://github.com/a/b.git', branch: 'f', remoteBranch: 'f', count: 40, commits: Array(100).fill('abc123 Fix'), newBranch: true, toDefault: 'yes', defaultBranch: 'main', html: '<b>' } });
    assert.deepEqual(Object.keys(push.view).sort(), ['branch', 'commits', 'count', 'defaultBranch', 'kind', 'newBranch', 'remote', 'remoteBranch', 'toDefault', 'url']);
    assert.equal(push.view.commits.length, LIMITS.commits);
    assert.equal(push.view.toDefault, false, 'only a real true counts');
    assert.equal(normalizeChoice({ ...push, rememberLabel: '' }, 'session'), 'deny');
    assert.equal(shapeRequest({ kind: 'command', title: 'Run?', view: { kind: 'command', command: 'git reset --hard', warning: 'Throws away uncommitted changes (reset --hard).' } }).view.warning, 'Throws away uncommitted changes (reset --hard).');
  });

  it('clips what is long, and counts only sensible numbers', () => {
    const shaped = shapeRequest({ ...edit, title: 'x'.repeat(1000), view: { ...edit.view, diff: 'd'.repeat(100_000), added: -5, removed: Number.NaN } });
    assert.ok(shaped.title.length <= LIMITS.title + 1);
    assert.ok(shaped.view.diff.length <= LIMITS.diff + 1);
    assert.equal(shaped.view.added, 0);
    assert.equal(shaped.view.removed, 0);
    const many = shapeRequest({ kind: 'commit', title: 'c', view: { kind: 'commit', files: Array(500).fill('f') } });
    assert.equal(many.view.files.length, LIMITS.files);
  });

  it('turns away anything it cannot draw, so the plain dialog is used instead', () => {
    for (const bad of [null, 'x', {}, { kind: 'edit' }, { kind: 'rm -rf', title: 't', view: { kind: 'rm -rf' } }, { ...edit, view: { kind: 'command' } }, { ...edit, view: null }, { ...edit, title: 7 }]) assert.equal(shapeRequest(bad), null, JSON.stringify(bad));
  });

  it('only takes a text value for text, never an object that could carry markup or code', () => {
    const shaped = shapeRequest({ ...edit, view: { ...edit.view, file: { toString: () => '<img onerror=x>' }, diff: ['a'], action: 'delete everything' } });
    assert.equal(shaped.view.file, '');
    assert.equal(shaped.view.diff, '');
    assert.equal(shaped.view.action, 'edit');
  });
});

describe('what the window may answer', () => {
  it('allows once, allows for the session only when that was offered, and anything else is no', () => {
    assert.equal(normalizeChoice(edit, 'once'), 'once');
    assert.equal(normalizeChoice(edit, 'session'), 'session');
    assert.equal(normalizeChoice({ ...edit, rememberLabel: '' }, 'session'), 'deny', 'a commit never offers "for this session"');
    for (const choice of ['allow', 'yes', '', undefined, null, 1, { choice: 'once' }, 'ONCE', 'deny']) assert.equal(normalizeChoice(edit, choice), 'deny', String(choice));
  });
});

describe('a folder the model asked for', () => {
  it('is shown with its name and where, for a new one or an existing one', () => {
    const shaped = shapeRequest({ kind: 'folder', title: 'Make a folder for this?', view: { kind: 'folder', mode: 'new', name: 'todo-app', where: 'Documents/Quo Projects' } });
    assert.deepEqual(shaped.view, { kind: 'folder', mode: 'new', name: 'todo-app', where: 'Documents/Quo Projects' });
    assert.equal(shapeRequest({ kind: 'folder', title: 't', view: { kind: 'folder', mode: 'anything else', name: 'x' } }).view.mode, 'existing');
    assert.equal(normalizeChoice(shaped, 'once'), 'once');
    assert.equal(normalizeChoice(shaped, 'session'), 'deny', 'there is no "for this session" for a folder');
  });
});

describe('a page on a site nobody found an address for', () => {
  it('shows the whole address and the site as text, clipped, and nothing else', () => {
    const long = `https://example.com/p?q=${'x'.repeat(10_000)}`;
    const shaped = shapeRequest({ kind: 'web', title: 'Open a page on example.com?', rememberLabel: 'Allow example.com', view: { kind: 'web', url: long, site: 'example.com', html: '<b>x</b>' } });
    assert.deepEqual(Object.keys(shaped.view).sort(), ['kind', 'site', 'url']);
    assert.equal(shaped.view.url.length, LIMITS.command + 1);
    assert.equal(normalizeChoice(shaped, 'session'), 'session'); // "Allow this site"
    assert.equal(normalizeChoice(shaped, 'site'), 'deny'); // only the offered answers
    assert.equal(shapeRequest({ kind: 'web', title: 'x', view: { kind: 'open', target: 'y' } }), null);
  });
});
