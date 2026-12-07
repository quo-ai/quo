'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * The approval levels the person chose to keep for a project folder (autonomy.js), so a new session there starts at that
 * level instead of "ask". Main alone reads and writes this file; a level gets here only from the native dialog in ipc.js
 * (agent:autonomy) with "Remember for this folder" ticked, and only for the folder's real path, so it never applies to
 * another folder. "ask" is never stored: it is where every other folder starts, and choosing it forgets the folder.
 */

const KEPT = new Set(['risky', 'all']);
const MAX_FOLDERS = 200;

class RememberedLevels {
  constructor(file) {
    this.file = file;
  }

  read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) return new Map();
      return new Map(Object.entries(data).filter(([folder, level]) => path.isAbsolute(folder) && KEPT.has(level)));
    } catch {
      return new Map();
    }
  }

  /** The level kept for this folder (its real path), or null to start at "ask". */
  get(folder) {
    return (typeof folder === 'string' && this.read().get(folder)) || null;
  }

  /** Keeps `level` for the folder, or forgets it ("ask", or anything else). */
  set(folder, level) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return;
    const levels = this.read();
    levels.delete(folder);
    if (KEPT.has(level)) levels.set(folder, level);
    const kept = [...levels].slice(-MAX_FOLDERS);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }
}

module.exports = { RememberedLevels };
