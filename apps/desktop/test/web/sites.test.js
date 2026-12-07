'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const { tempDir } = require('../tempdir');
const { AllowedSites, siteOf } = require('../../src/web/sites');

const store = () => new AllowedSites(path.join(tempDir('quo-sites-'), 'web-sites.json'));

describe('sites the person allowed', () => {
  it('are hosts: a whole site, and nothing beside it', () => {
    assert.equal(siteOf('https://Docs.Example.com/a?b=1#c'), 'docs.example.com');
    assert.equal(siteOf('http://example.com:8080/x'), 'example.com:8080');
    assert.equal(siteOf('file:///etc/passwd'), null);
    assert.equal(siteOf('not an address'), null);
    const sites = store();
    sites.add('docs.example.com');
    assert.equal(sites.has('docs.example.com'), true);
    assert.equal(sites.has('example.com'), false);
    assert.equal(sites.has('evil.docs.example.com.attacker.net'), false);
  });

  it('can be taken off one by one or all at once, and only hosts are ever kept', () => {
    const sites = store();
    for (const site of ['a.example', 'b.example', 'c.example']) sites.add(site);
    sites.remove('b.example');
    assert.deepEqual(sites.list(), ['a.example', 'c.example']);
    for (const bad of ['', 'https://x.example', 'x.example/path', '../etc', 'a b', 42, null]) sites.add(bad);
    assert.deepEqual(sites.list(), ['a.example', 'c.example']);
    sites.remove();
    assert.deepEqual(sites.list(), []);
  });

  it('ignore a damaged or tampered file, keep the newest 500, and the file is the person’s own', () => {
    const sites = store();
    fs.writeFileSync(sites.file, '{not json');
    assert.deepEqual(sites.list(), []);
    fs.writeFileSync(sites.file, JSON.stringify(['ok.example', 'https://bad.example', { host: 'x' }, 'ok.example']));
    assert.deepEqual(sites.list(), ['ok.example']);
    for (let i = 0; i < 510; i++) sites.add(`s${i}.example`);
    assert.equal(sites.list().length, 500);
    assert.equal(sites.has('s0.example'), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(sites.file).mode & 0o077, 0);
  });
});
