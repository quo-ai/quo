'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Sites the person let models open any page on ("Allow this site" in the approval window, service.js). Main alone reads
 * and writes this file; the page can list the sites and take one off, never add one. A site is an address's host
 * (lower case, with a port only when it isn't the usual one), so allowing www.example.com allows nothing else.
 */

const MAX_SITES = 500;
const HOST = /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/;

/** The site an address belongs to, or null when it isn't a web address. */
function siteOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

class AllowedSites {
  constructor(file) {
    this.file = file;
  }

  list() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(data) ? [...new Set(data.filter(site => typeof site === 'string' && HOST.test(site)))] : [];
    } catch {
      return [];
    }
  }

  has(site) {
    return typeof site === 'string' && this.list().includes(site);
  }

  add(site) {
    if (typeof site !== 'string' || !HOST.test(site)) return;
    this.#write([...this.list().filter(known => known !== site), site].slice(-MAX_SITES));
  }

  /** Takes one site off, or all of them (no site given). */
  remove(site) {
    this.#write(site === undefined ? [] : this.list().filter(known => known !== site));
  }

  #write(sites) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(sites), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }
}

module.exports = { AllowedSites, siteOf };
