'use strict';

const { ModelCatalog, canCheck, listOf, rowsOf } = require('./catalog');
const { versionProblem } = require('./session');
const { loadSdk } = require('./sdk');

/**
 * Whether Claude Code is installed and signed in, and which models it offers. Starting it and reading what it reports at
 * start-up sends no message (checking a model it doesn't list does: catalog.js). The page is told how they're signed in
 * (a Claude plan, an API key, a cloud provider), never their email or organization.
 */

const STATUS_MS = 30_000;

function accountOf(account = {}) {
  const plan = typeof account.subscriptionType === 'string' ? account.subscriptionType.replace(/[^\w -]/g, '').slice(0, 24) : null;
  if (account.apiProvider && account.apiProvider !== 'firstParty') return { signedIn: true, kind: 'cloud', plan: null };
  if (account.apiKeySource) return { signedIn: true, kind: 'api_key', plan: null };
  // Newer versions report the plan and email of a Claude login and no token source; older ones say where the token came from.
  const claudeLogin = account.tokenSource ? account.tokenSource !== 'none' : Boolean(account.subscriptionType || account.email);
  return claudeLogin ? { signedIn: true, kind: 'subscription', plan } : { signedIn: false, kind: null, plan: null };
}

/** A Claude Code process that is started, reports in and is closed, sending nothing: its prompt never yields a message. */
async function openProbe(options, load = loadSdk) {
  const { query } = await load();
  let finish;
  const done = new Promise(resolve => {
    finish = resolve;
  });
  const session = query({ prompt: (async function* idle() { await done; })(), options });
  return { session, close: () => { finish(); session.close(); } };
}

/**
 * The status, with the models as far as `catalog` knows them for this version and sign-in. When something is left to ask
 * (a window, a newer model than Claude Code's short name stands for), `checking` is set and the same process asks it in
 * the background.
 */
async function checkClaude({ executable, options, load = loadSdk, catalog = new ModelCatalog() }) {
  if (!executable) return { installed: false };
  const open = () => openProbe(options, load);
  let probe = await open();
  try {
    const init = await Promise.race([
      probe.session.initializationResult(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Claude Code didn’t start within 30 seconds.')), STATUS_MS).unref?.()),
    ]);
    const account = accountOf(init.account);
    const status = { installed: true, version: init.claude_code_version ?? null, problem: versionProblem(init.claude_code_version), ...account };
    const rows = rowsOf(init);
    if (!account.signedIn || status.problem) return { ...status, models: listOf(rows, new Map()) };
    catalog.last = { key: `${status.version}|${account.kind}|${account.plan ?? ''}`, rows, able: canCheck(init), open };
    const { models, refused, complete } = catalog.list(catalog.last);
    if (complete) return { ...status, models, refused };
    if (!catalog.pending()) {
      catalog.check(catalog.last, probe).catch(() => {});
      probe = null; // the check closes it
    }
    return { ...status, models, refused, checking: true };
  } catch (error) {
    return { installed: true, problem: `Claude Code couldn’t start: ${String(error?.message ?? error).slice(0, 200)}` };
  } finally {
    probe?.close();
  }
}

module.exports = { checkClaude, accountOf };
