'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * Sign-ins to tool servers on the web (oauth.js): for each server, the access token, the token that renews it, and the
 * client Quo is registered as with that server's sign-in service. Kept like the person's API keys (providers/
 * keystore.js): encrypted on disk with the operating system's secure storage, or only in memory where there is none.
 * Nothing here ever leaves the main process: the page learns only whether a server is signed in.
 *
 * A sign-in belongs to one entry as it was approved (its fingerprint) and to the sign-in service that issued it (its
 * issuer): when either changes, it is not used.
 */

class TokenStore {
  constructor({ file, safeStorage }) {
    this.file = file;
    this.safe = safeStorage;
    this.memory = new Map();
    this.saved = null;
  }

  get secure() {
    try {
      if (!this.safe?.isEncryptionAvailable()) return false;
      const backend = this.safe.getSelectedStorageBackend?.();
      return backend !== 'basic_text' && backend !== 'unknown';
    } catch {
      return false;
    }
  }

  async load() {
    if (this.saved) return this.saved;
    try {
      const data = JSON.parse(await fsp.readFile(this.file, 'utf8'));
      this.saved = data && typeof data.servers === 'object' && data.servers ? { ...data.servers } : {};
    } catch {
      this.saved = {};
    }
    return this.saved;
  }

  async persist() {
    const temporary = `${this.file}.${process.pid}.tmp`;
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    await fsp.writeFile(temporary, JSON.stringify({ servers: this.saved }), { mode: 0o600 });
    await fsp.rename(temporary, this.file);
  }

  /** The sign-in kept for a server, or null: none, unreadable, or made for another version of its entry. */
  async get(name, fingerprint) {
    let record = this.memory.get(name) ?? null;
    if (!record) {
      const encrypted = (await this.load())[name];
      if (!encrypted || !this.secure) return null;
      try {
        record = JSON.parse(this.safe.decryptString(Buffer.from(encrypted, 'base64')));
      } catch {
        return null; // saved under another account or machine
      }
    }
    return record && typeof record === 'object' && record.fingerprint === fingerprint && typeof record.access === 'string' ? record : null;
  }

  async set(name, record) {
    if (this.secure) {
      const saved = await this.load();
      saved[name] = this.safe.encryptString(JSON.stringify(record)).toString('base64');
      this.memory.delete(name);
      await this.persist();
    } else this.memory.set(name, record);
  }

  async clear(name) {
    this.memory.delete(name);
    const saved = await this.load();
    if (name in saved) {
      delete saved[name];
      await this.persist();
    }
  }
}

module.exports = { TokenStore };
