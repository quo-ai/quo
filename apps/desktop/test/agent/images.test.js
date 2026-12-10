'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, describe, it } = require('node:test');
const files = require('../../src/agent/files');
const { MAX_IMAGE_BYTES } = require('../../src/agent/files/image');
const { AgentSession } = require('../../src/agent/session');
const { temp, write, rejects, ctxFor, trySymlink } = require('./helpers');

// read_file on a picture: the picture comes back for the page to hand to a model that can see it. Every path rule of
// read_file holds, and a file is a picture only when its first bytes say so.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const GIF = Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

describe('looking at pictures', () => {
  let root;
  let outside;
  before(() => {
    root = temp();
    outside = temp();
    write(root, 'shots/home.png', PNG);
    write(root, 'shots/photo.JPG', JPEG);
    write(root, 'shots/anim.gif', GIF);
    write(root, 'shots/new.webp', WEBP);
    write(root, 'shots/script.png', '#!/bin/sh\necho not a picture\n');
    write(root, 'shots/program.png', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]));
    write(root, 'shots/empty.png', Buffer.alloc(0));
    write(root, 'shots/riff.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVEfmt ')]));
    write(root, '.env.png', PNG);
    write(root, '.ssh/key.png', PNG);
    write(outside, 'private.png', PNG);
  });

  it('gives back the picture itself, with its kind and size, for each kind it knows', async () => {
    const result = await files.readFile(ctxFor(root), { path: 'shots/home.png' });
    assert.equal(result.text, `shots/home.png (PNG picture, ${PNG.length} B)`);
    assert.deepEqual(result.display, { kind: 'image', path: 'shots/home.png', size: PNG.length });
    assert.equal(result.image, `data:image/png;base64,${PNG.toString('base64')}`);
    assert.match((await files.readFile(ctxFor(root), { path: 'shots/photo.JPG' })).image, /^data:image\/jpeg;base64,/);
    assert.match((await files.readFile(ctxFor(root), { path: 'shots/anim.gif' })).image, /^data:image\/gif;base64,/);
    assert.match((await files.readFile(ctxFor(root), { path: 'shots/new.webp' })).image, /^data:image\/webp;base64,/);
  });

  it('never sends a file as a picture on its name alone', async () => {
    for (const name of ['shots/script.png', 'shots/program.png', 'shots/empty.png', 'shots/riff.webp']) await rejects(files.readFile(ctxFor(root), { path: name }), 'binary');
  });

  it('keeps every rule of reading: no secrets, nothing outside, no links out, not too large', async () => {
    await rejects(files.readFile(ctxFor(root), { path: '.env.png' }), 'secret');
    await rejects(files.readFile(ctxFor(root), { path: '.ssh/key.png' }), 'secret');
    await rejects(files.readFile(ctxFor(root), { path: `../${path.basename(outside)}/private.png` }), 'outside_project');
    await rejects(files.readFile(ctxFor(root), { path: path.join(outside, 'private.png') }), 'outside_project');
    if (trySymlink(path.join(outside, 'private.png'), path.join(root, 'shots', 'link.png'))) await rejects(files.readFile(ctxFor(root), { path: 'shots/link.png' }), 'outside_project');
    const big = write(root, 'shots/big.png', PNG);
    fs.truncateSync(big, MAX_IMAGE_BYTES + 1);
    await rejects(files.readFile(ctxFor(root), { path: 'shots/big.png' }), 'too_large');
  });

  it('doesn’t count as a read that unlocks an edit', async () => {
    const ctx = ctxFor(root);
    await files.readFile(ctx, { path: 'shots/home.png' });
    assert.equal(ctx.reads.size, 0);
  });

  it('reaches the page through the session, and a small (offline) session gets the name without the bytes', async () => {
    const session = compact => new AgentSession({ root, name: 'demo', compact, approve: async () => 'once' });
    const full = await session(false).callTool('read_file', { path: 'shots/home.png' });
    assert.equal(full.ok, true);
    assert.equal(full.image, `data:image/png;base64,${PNG.toString('base64')}`);
    const small = await session(true).callTool('read_file', { path: 'shots/home.png' });
    assert.equal(small.ok, true);
    assert.equal(small.image, undefined);
    assert.equal(small.display.kind, 'image');
    // A refusal is a result with no picture in it.
    const refused = await session(false).callTool('read_file', { path: '.env.png' });
    assert.equal(refused.ok, false);
    assert.equal(refused.image, undefined);
  });

  it('gives a picture from no other tool', async () => {
    const session = new AgentSession({ root, name: 'demo', approve: async () => 'once' });
    for (const [name, args] of [['list_directory', { path: 'shots' }], ['find_files', { pattern: '*.png' }], ['search_text', { query: 'PNG' }]]) assert.equal((await session.callTool(name, args)).image, undefined, name);
  });
});
