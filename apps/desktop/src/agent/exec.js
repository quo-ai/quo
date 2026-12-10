'use strict';

const { spawn } = require('node:child_process');
const { forProject, inFlatpak } = require('../flatpak');

/**
 * Runs one shell command the user has approved: in the project folder, with a
 * scrubbed environment, no input, a time limit, and its output capped. When the
 * time is up (or the user stops the turn) the whole process tree is killed.
 *
 * `adopt`: when it is given and the time is up, the command is offered to it first (background.js keeps an approved
 * command running there, on its own leash, as Claude Code and OpenCode do with a long build or test run). If it takes
 * the command, this call ends with what was printed so far and `adopted` set to its id; if it doesn't, the command is
 * killed as before. Stopping the turn always kills it.
 */

const HEAD_CHARS = 10_000;
const TAIL_CHARS = 20_000;

function killTree(child) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  }
}

function runCommand({ command, cwd, env, timeoutMs = 120_000, signal, headChars = HEAD_CHARS, tailChars = TAIL_CHARS, adopt = null }) {
  return new Promise(resolve => {
    // On Windows, cmd.exe looks in the project folder before anywhere else; this stops a `git.bat` there from replacing git.
    const safeEnv = process.platform === 'win32' ? { ...env, NoDefaultCurrentDirectoryInExePath: '1' } : env;
    const options = { cwd, env: safeEnv, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
    // In the Flathub build the command runs on the computer, outside the sandbox (../flatpak.js).
    const child = inFlatpak() ? spawn(...forProject('/bin/sh', ['-c', command], options)) : spawn(command, { shell: true, ...options });
    let head = '';
    let tail = '';
    let total = 0;
    let timedOut = false;
    let aborted = false;

    const take = chunk => {
      const text = chunk.toString('utf8');
      total += text.length;
      if (head.length < headChars) {
        const room = headChars - head.length;
        head += text.slice(0, room);
        tail += text.slice(room);
      } else tail += text;
      if (tail.length > tailChars * 2) tail = tail.slice(-tailChars);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);

    const outputNow = () => {
      const kept = head.length + Math.min(tail.length, tailChars);
      return total <= headChars + tailChars ? head + tail : `${head}\n… [${(total - kept).toLocaleString('en-US')} characters cut] …\n${tail.slice(-tailChars)}`;
    };
    const timer = setTimeout(() => {
      timedOut = true;
      const adopted = adopt?.({ child, command }) ?? null;
      if (!adopted) return killTree(child);
      // It carries on in the background, which listens to it from here: this call is over, the command is not.
      child.stdout.off('data', take);
      child.stderr.off('data', take);
      child.off('error', onError);
      child.off('close', finish);
      signal?.removeEventListener('abort', onAbort);
      resolve({ exitCode: null, signal: null, timedOut, aborted, adopted, output: outputNow() });
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (exitCode, exitSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ exitCode, signal: exitSignal, timedOut, aborted, output: outputNow() });
    };
    const onError = error => {
      head += `Couldn’t start the command: ${error.message}`;
      finish(null, null);
    };
    child.on('error', onError);
    child.on('close', finish);
  });
}

module.exports = { runCommand, killTree };
