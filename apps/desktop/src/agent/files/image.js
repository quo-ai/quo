'use strict';

const path = require('node:path');

/**
 * Pictures the model may look at with read_file: PNG, JPEG, GIF and WebP, known by their name and by their first bytes,
 * so a file that only carries a picture's name is never sent as one. The bytes go to the page as a data address; the
 * page makes the picture smaller (which also drops what a camera or a screenshot tool wrote into the file) and gives it
 * only to a model that can see pictures (apps/web/src/agent/toolImages.ts). Every path rule of read_file applies first.
 */

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const starts = (...bytes) => buffer => buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte);
const isGif = buffer => ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('latin1'));
const isWebp = buffer => buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP';

const KINDS = {
  '.png': { type: 'image/png', label: 'PNG', matches: starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) },
  '.jpg': { type: 'image/jpeg', label: 'JPEG', matches: starts(0xff, 0xd8, 0xff) },
  '.jpeg': { type: 'image/jpeg', label: 'JPEG', matches: starts(0xff, 0xd8, 0xff) },
  '.gif': { type: 'image/gif', label: 'GIF', matches: isGif },
  '.webp': { type: 'image/webp', label: 'WebP', matches: isWebp },
};

/** What kind of picture a path names, or null. */
const imageKind = relative => KINDS[path.extname(relative).toLowerCase()] ?? null;

module.exports = { imageKind, MAX_IMAGE_BYTES };
