'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const { tempDir } = require('../tempdir');
const { RememberedLevels } = require('../../src/agent/levels');

const store = () => {
  const dir = tempDir('quo-levels-');
  return { dir, file: path.join(dir, 'code-levels.json'), levels: new RememberedLevels(path.join(dir, 'code-levels.json')) };
};
const folder = name => path.resolve(path.sep, 'projects', name);

describe('approval levels kept for a folder', () => {
  it('keeps "risky" and "all" for exactly that folder, and nothing for any other', () => {
    const { levels } = store();
    levels.set(folder('trusted'), 'all');
    levels.set(folder('other'), 'risky');
    assert.equal(levels.get(folder('trusted')), 'all');
    assert.equal(levels.get(folder('other')), 'risky');
    assert.equal(levels.get(folder('trusted-too')), null);
    assert.equal(levels.get(`${folder('trusted')}${path.sep}sub`), null);
    assert.equal(levels.get(path.dirname(folder('trusted'))), null);
  });

  it('forgets a folder set back to "ask", or to anything that is not a level', () => {
    const { levels } = store();
    levels.set(folder('a'), 'all');
    levels.set(folder('a'), 'ask');
    assert.equal(levels.get(folder('a')), null);
    levels.set(folder('b'), 'risky');
    levels.set(folder('b'), 'everything');
    assert.equal(levels.get(folder('b')), null);
  });

  it('never keeps a relative path, a level that does not exist, or one for a made-up key', () => {
    const { levels, file } = store();
    levels.set('projects/relative', 'all');
    levels.set('', 'all');
    levels.set(undefined, 'all');
    levels.set(folder('x'), 'sudo');
    assert.equal(fs.existsSync(file) ? Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).length : 0, 0);
    assert.equal(levels.get('projects/relative'), null);
    assert.equal(levels.get('__proto__'), null);
    assert.equal(levels.get('constructor'), null);
  });

  it('ignores a damaged or tampered file: entries it does not recognise are dropped, never applied', () => {
    const { levels, file } = store();
    fs.writeFileSync(file, '{not json');
    assert.equal(levels.get(folder('a')), null);
    fs.writeFileSync(file, JSON.stringify(['all']));
    assert.equal(levels.get(folder('a')), null);
    fs.writeFileSync(file, JSON.stringify({ [folder('a')]: 'all', 'relative/b': 'all', [folder('c')]: 'root', __proto__: { polluted: 'all' } }));
    assert.equal(levels.get(folder('a')), 'all');
    assert.equal(levels.get('relative/b'), null);
    assert.equal(levels.get(folder('c')), null);
    assert.equal(levels.get('polluted'), null);
    assert.equal({}.polluted, undefined);
  });

  it('keeps the newest folders only, and the file is the person’s own', () => {
    const { levels, file } = store();
    for (let i = 0; i < 210; i++) levels.set(folder(`p${i}`), 'risky');
    assert.equal(levels.get(folder('p0')), null);
    assert.equal(levels.get(folder('p209')), 'risky');
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).length, 200);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  });
});
