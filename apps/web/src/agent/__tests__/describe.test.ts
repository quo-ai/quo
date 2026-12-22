import { describe, expect, it } from 'vitest';
import { describeDone, describeRunning } from '../describe';
import type { ToolResult } from '../types';

describe('describing steps', () => {
  const done = (tool: string, args: Record<string, unknown>, result: Partial<ToolResult>) => describeDone(tool, args, { ok: true, text: '', ...result });

  it('says what is happening, before the person has said yes', () => {
    expect(describeRunning('read_file', { path: 'src/a.ts' })).toBe('Reading src/a.ts…');
    expect(describeRunning('read_file', { path: 'README.md', repo: 'a/b' })).toBe('Reading a/b/README.md…');
    expect(describeRunning('edit_file', { path: 'a.ts' })).toBe('Waiting for your OK to edit a.ts…');
    expect(describeRunning('run_command', { command: 'npm test' })).toBe('Running npm test…');
    expect(describeRunning('open_repo', { repo: 'facebook/react' })).toBe('Downloading facebook/react…');
    expect(describeRunning('mystery', {})).toBe('Working (mystery)…');
  });

  it('says what was done', () => {
    expect(done('read_file', { path: 'a.ts' }, { display: { kind: 'read', from: 1, to: 80, total: 200 } }).title).toBe('Read a.ts, lines 1–80 of 200');
    expect(done('search_text', {}, { display: { kind: 'search', pattern: 'foo', matches: 1, files: 1 } }).title).toBe('Searched for “foo”: 1 match in 1 file');
    expect(done('find_files', {}, { display: { kind: 'find', pattern: '*.ts', matches: 4 } }).title).toBe('Found 4 files matching *.ts');
    expect(done('list_directory', { path: 'src' }, { display: { kind: 'list', entries: 1 } }).title).toBe('Looked in src (1 item)');
    expect(done('edit_file', {}, { display: { kind: 'edit', path: 'a.ts', added: 2, removed: 1, diff: '-a\n+b' } })).toMatchObject({ title: 'Edited a.ts  +2 −1', detail: { kind: 'diff', body: '-a\n+b' } });
    expect(done('write_file', {}, { display: { kind: 'create', path: 'b.ts', added: 5, removed: 0 } }).title).toBe('Created b.ts  +5');
    expect(done('open_repo', {}, { display: { kind: 'repo', repo: 'a/b' } }).title).toBe('Opened a/b');
  });

  it('marks commands by how they ended, with their output to open', () => {
    expect(done('run_command', {}, { display: { kind: 'command', command: 'npm test', exitCode: 0, output: 'ok' } })).toMatchObject({ status: 'done', title: 'Ran npm test (OK)', detail: { kind: 'output', body: 'ok' } });
    expect(done('run_command', {}, { display: { kind: 'command', command: 'npm test', exitCode: 1, output: 'FAIL' } })).toMatchObject({ status: 'failed', title: 'Ran npm test (exit 1)' });
    expect(done('run_command', {}, { display: { kind: 'command', command: 'sleep 99', exitCode: null, timedOut: true } }).title).toBe('Ran sleep 99 (timed out)');
    expect(done('run_command', {}, { display: { kind: 'command', command: 'x', exitCode: 0, output: '' } }).detail).toBeUndefined();
  });

  it('says plainly when something was declined or failed', () => {
    expect(done('run_command', {}, { ok: false, display: { kind: 'command', command: 'rm -rf build', denied: true } })).toMatchObject({ status: 'declined', title: 'You declined: rm -rf build' });
    expect(done('edit_file', {}, { ok: false, display: { kind: 'edit', path: 'a.ts', denied: true } }).title).toBe('You declined the change to a.ts');
    expect(done('read_file', { path: '.env' }, { ok: false, text: '.env looks like a secrets file, so Quo doesn’t read it.' })).toMatchObject({ status: 'failed', title: 'Reading .env didn’t work: .env looks like a secrets file, so Quo doesn’t read it.' });
  });
});
