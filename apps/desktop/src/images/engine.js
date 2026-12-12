'use strict';

// Makes images on this computer with stable-diffusion.cpp's sd-cli, bundled in engine/<target>/images/ and pinned in
// engine.lock.json (scripts/fetch-engine.js). One image at a time, from model files Quo downloaded itself (ModelStore),
// into a temporary PNG that is read back and deleted. Every argument is built here: the page gives a prompt and a shape,
// never a path, a program or an option.

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { lowerPriority } = require('../engine/priority');

/** The files an image model is made of, as ModelStore keeps them in its folder. */
const IMAGE_FILES = { diffusion: 'diffusion.gguf', text: 'text.gguf', vae: 'vae.safetensors' };
/** Each shape Quo asks for, in pixels (multiples of 64): about a megapixel, or about half for "quick". */
const QUICK = {
  '1:1': [768, 768],
  '4:3': [896, 640],
  '3:4': [640, 896],
  '3:2': [960, 640],
  '2:3': [640, 960],
  '16:9': [1024, 576],
  '9:16': [576, 1024],
};
/** Stable Diffusion 1.5 makes pictures of about a quarter megapixel. */
const SMALL = {
  '1:1': [512, 512],
  '4:3': [576, 448],
  '3:4': [448, 576],
  '3:2': [640, 448],
  '2:3': [448, 640],
  '16:9': [704, 384],
  '9:16': [384, 704],
};
const SHAPES = {
  '1:1': [1024, 1024],
  '4:3': [1152, 896],
  '3:4': [896, 1152],
  '3:2': [1216, 832],
  '2:3': [832, 1216],
  '16:9': [1344, 768],
  '9:16': [768, 1344],
};
const MAX_PROMPT = 4000;
const TIME_LIMIT_MS = 10 * 60_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// How every whole PNG ends: its empty IEND chunk and that chunk's checksum.
const PNG_END = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
// How sd-cli says the graphics card is full (ggml's allocators, Vulkan, CUDA, and its own model manager).
const OUT_OF_MEMORY = /out of (device )?memory|ErrorOutOfDeviceMemory|failed to allocate|cudaMalloc failed|alloc\w* (of size \d+ )?fail|cannot make enough memory available|not enough (device |video )?memory/i;
const isOutOfMemory = text => OUT_OF_MEMORY.test(String(text));

class ImageError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

const binaryIn = directory => path.join(directory, process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli');

/** A prompt as sd-cli gets it: text only, no control characters, not starting with "-" (it would read as an option). */
function cleanPrompt(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/^[\s-]+/, '').trim().slice(0, MAX_PROMPT);
}

/** sd-cli's arguments for one image: only Quo's own files and checked numbers. */
function imageArgs({ dir, files = null, prompt, shape, steps, cfg, seed, output, quick = false, small = false, reference = null }) {
  const [width, height] = (small ? SMALL : quick ? QUICK : SHAPES)[shape];
  // A one-file checkpoint (SDXL, SD 1.5: custom.js), or the three parts: a Quo model's folder, or a file and its base's parts.
  const model = files?.checkpoint
    ? ['-m', files.checkpoint]
    : ['--diffusion-model', files?.diffusion ?? path.join(dir, IMAGE_FILES.diffusion), '--llm', files?.text ?? path.join(dir, IMAGE_FILES.text), '--vae', files?.vae ?? path.join(dir, IMAGE_FILES.vae)];
  return [
    ...model,
    '-p', prompt,
    '-W', String(width), '-H', String(height),
    '--steps', String(steps),
    '--cfg-scale', String(cfg),
    '--seed', String(seed),
    '-o', output,
    // A picture to change (a model that edits): a file main wrote from checked image bytes, deleted afterwards.
    ...(reference ? ['-r', reference] : []),
    // Decodes the picture in tiles: about 200 MB less graphics memory at the same speed (measured on an RTX 3070 Ti).
    '--vae-tiling',
  ];
}

/** The newest "step N/M" in sd-cli's sampling bar (timed in s/it or it/s; loading bars count MB/s), or null. */
function parseProgress(text) {
  const matches = [...String(text).matchAll(/\|\s*(\d+)\/(\d+) - +[\d.]+(?:s\/it|it\/s)/g)];
  const last = matches.at(-1);
  return last ? { step: Number(last[1]), steps: Number(last[2]) } : null;
}

class ImageEngine {
  /** `command` is for tests only: a stand-in program ({ file, args } put before sd-cli's own arguments). */
  constructor({ directory, tmpdir = os.tmpdir(), timeLimitMs = TIME_LIMIT_MS, command = null }) {
    this.directory = directory;
    this.command = command ?? (directory ? { file: binaryIn(directory), args: [] } : null);
    this.tmpdir = tmpdir;
    this.timeLimitMs = timeLimitMs;
    this.child = null;
  }

  get available() {
    return Boolean(this.command) && fs.existsSync(this.command.file);
  }

  get busy() {
    return this.child !== null;
  }

  cancel() {
    this.stop?.();
  }

  /** Makes one PNG from the model in `dir` (checked by the caller); onProgress gets { step, steps }. */
  make({ dir, files = null, prompt, shape, steps, cfg, seed, quick = false, small = false, reference = null }, onProgress = () => {}) {
    if (this.child) return Promise.reject(new ImageError('busy', 'An image is already being made.'));
    const output = path.join(this.tmpdir, `quo-image-${crypto.randomUUID()}.png`);
    const args = [...this.command.args, ...imageArgs({ dir, files, prompt, shape, steps, cfg, seed, output, quick, small, reference })];
    const child = spawn(this.command.file, args, { cwd: this.directory ?? this.tmpdir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    lowerPriority(child.pid); // the window and other programs first (engine/priority.js)
    this.child = child;
    let tail = '';
    const read = chunk => {
      tail = (tail + chunk.toString()).slice(-16_384);
      const progress = parseProgress(tail.slice(-512));
      if (progress) onProgress(progress);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    // Stopped by Quo (the person, or the time limit): whatever is on disk then is not an image to show.
    let stopped = false;
    this.stop = () => {
      stopped = true;
      child.kill();
    };
    const timer = setTimeout(this.stop, this.timeLimitMs);
    return new Promise((resolve, reject) => {
      child.once('error', error => reject(new ImageError('failed', error.message)));
      child.once('exit', async (code, signal) => {
        clearTimeout(timer);
        this.child = null;
        this.stop = null;
        let image = null;
        let failure = null;
        // sd-cli sometimes crashes while it exits, after the image is saved (seen with a new shader cache: the first
        // image on a computer). The image is good then: it said so, and the file is checked to be whole below.
        const savedThenCrashed = code !== 0 && !stopped && /\b\d+\/\d+ images saved\b/.test(tail);
        try {
          if (code !== 0 && !savedThenCrashed) {
            // Its error lines (not the prompt) go to the log, so a failure can be understood later.
            const errors = tail.split(/[\r\n]+/).filter(line => line.startsWith('[E]')).slice(-4).map(line => line.slice(0, 200));
            if (errors.length) console.warn('[images] sd-cli:', errors.join(' | '));
            if (isOutOfMemory(tail)) throw new ImageError('out_of_memory', 'Not enough graphics memory for this image.');
            throw new ImageError(signal ? 'stopped' : 'failed', signal ? 'Stopped.' : 'The image couldn’t be made.');
          }
          image = await fsp.readFile(output);
          if (!image.subarray(0, PNG.length).equals(PNG)) throw new ImageError('failed', 'The image couldn’t be made.');
          if (savedThenCrashed) {
            if (!image.subarray(-PNG_END.length).equals(PNG_END)) throw new ImageError('failed', 'The image couldn’t be made.');
            console.warn(`[images] sd-cli ended with ${signal ?? `code ${code}`} after saving the image; the image is whole and is used`);
          }
        } catch (error) {
          failure = error instanceof ImageError ? error : new ImageError('failed', 'The image couldn’t be made.');
        }
        // Gone before the answer: the image lives on only in the chat that asked for it.
        await fsp.rm(output, { force: true }).catch(() => {});
        if (failure) reject(failure);
        else resolve(image);
      });
    });
  }
}

module.exports = { ImageEngine, ImageError, IMAGE_FILES, SHAPES, QUICK, SMALL, MAX_PROMPT, cleanPrompt, imageArgs, parseProgress, isOutOfMemory, binaryIn };
