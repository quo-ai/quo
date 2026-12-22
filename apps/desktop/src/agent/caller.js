'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { isReadOnlyCommand } = require('./commands');
const { AgentError } = require('./safety');

/**
 * Whose call a tool call is. The page says it with each one (`by`): the agent's own in one reply, or a helper's (the task
 * tool, web src/agent/subagent.ts). Two things follow from it here:
 *
 *  - A helper is held to its kind, whatever the page lets through: one that looks can only read, one that searches the
 *    web can't touch the project, and one that makes a change can't commit, push or go online. The page and Quo's server
 *    hand out the same lists (HELPER_TOOLS in shared/agentTools.ts; a web test compares them); this is the last of the
 *    three checks. `by` only ever takes away: what it says never skips an approval.
 *  - What someone has been shown is kept per caller. Each starts with none of the others' results, so a folder's own
 *    notes come with the first file each of them reads there (session.js: withNotes).
 */

const READING = ['list_directory', 'read_file', 'find_files', 'search_text'];
const HELPER_TOOLS = {
  look: [...READING, 'run_command'],
  change: [...READING, 'edit_file', 'write_file', 'run_command', 'command_output', 'stop_command'],
  web: ['web_search', 'fetch_url'],
};
const REFUSED = {
  look: 'A helper that looks can only read the project and its git history.',
  change: 'A helper can’t do that. Leave it to the agent that asked.',
  web: 'A web helper can only search the web and read pages.',
};

const current = new AsyncLocalStorage();
const MAX_ID = 80;

/** The caller as Quo uses it, or null for a call that doesn't say (the person's own clicks, older pages). Throws for one that makes no sense. */
function callerOf(by) {
  if (by === undefined || by === null) return null;
  const { id, helper = null } = Object(by);
  if (typeof id !== 'string' || !id || id.length > MAX_ID || (helper !== null && (typeof helper !== 'string' || !Object.hasOwn(HELPER_TOOLS, helper)))) throw new AgentError('bad_args', 'That call doesn’t say properly whose it is.');
  return { id, helper };
}

/** Refuses a helper's call that its kind may not make. A looking helper's command is never asked about: it only reads, or it doesn't run. */
function checkCaller(caller, name, args, { autoReadOnly }) {
  if (!caller?.helper) return;
  if (!HELPER_TOOLS[caller.helper].includes(name)) throw new AgentError('not_for_helpers', `${REFUSED[caller.helper]} ${name} did not run.`);
  if (caller.helper === 'look' && name === 'run_command' && (!autoReadOnly || args.background === true || !isReadOnlyCommand(args.command))) {
    throw new AgentError('read_only', 'A helper that looks can run only git commands that read (log, show, diff, blame, status, ls-files, describe, rev-parse), written plainly: no quotes, pipes, redirects or paths outside the project. Nothing was run.');
  }
}

/** Runs `work` as this caller: `calling()` says who, for as long as it takes. */
const as = (caller, work) => (caller ? current.run(caller, work) : work());
const calling = () => current.getStore() ?? null;

module.exports = { HELPER_TOOLS, as, callerOf, calling, checkCaller };
