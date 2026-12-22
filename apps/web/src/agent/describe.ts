import { planToText } from './plan';
import type { AgentStep, HelperView, ToolResult } from './types';

/**
 * The words the chat shows for each tool call: while it's running ("Reading
 * src/app.ts…") and once it's done ("Read src/app.ts, lines 1-80"). Pure, so they
 * can be tested without a screen.
 */

type Args = Record<string, unknown>;
const text = (value: unknown, fallback = '') => (typeof value === 'string' && value ? value : fallback);
const clip = (value: string, max = 70) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return clip(url, 40);
  }
};
const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
/** A tool server's tool (`mcp__<server>__<tool>`), as the person knows it: the tool's name and its server. */
const serverTool = (name: string) => {
  const [server, ...rest] = name.slice('mcp__'.length).split('__');
  return `${rest.join('__') || server} from ${server}`;
};
const place = (args: Args) => (args.repo ? `${text(args.repo)}/${text(args.path, '')}`.replace(/\/$/, '') : text(args.path, 'the project'));

export function describeRunning(tool: string, args: Args): string {
  if (tool.startsWith('mcp__')) return `Using ${serverTool(tool)}…`;
  switch (tool) {
    case 'list_directory': return `Looking in ${place(args)}…`;
    case 'read_file': return `Reading ${place(args)}…`;
    case 'find_files': return `Finding ${clip(text(args.pattern))}…`;
    case 'search_text': return `Searching for “${clip(text(args.pattern), 40)}”…`;
    case 'edit_file': return `Waiting for your OK to edit ${text(args.path)}…`;
    case 'write_file': return `Waiting for your OK to write ${text(args.path)}…`;
    case 'run_command': return `Running ${clip(text(args.command), 50)}…`;
    case 'open_in_browser': return `Waiting for your OK to open ${clip(text(args.target), 50)}…`;
    case 'open_project': return args.kind === 'new' ? 'Making a folder for this…' : 'Looking for your project folder…';
    case 'ask_user': return `Asking you: ${clip(text(args.question, 'a question'), 80)}`;
    case 'search_chats': return 'Searching your chats…';
    case 'read_chat': return 'Reading a chat…';
    case 'command_output': return `Checking ${text(args.id, 'a background command')}…`;
    case 'stop_command': return `Stopping ${text(args.id, 'a background command')}…`;
    case 'task': return args.kind === 'change' ? `Helper making a change: ${clip(text(args.description, 'a change'), 60)}…` : args.kind === 'web' ? `Helper on the web: ${clip(text(args.description, 'looking into it'), 60)}…` : `Helper: ${clip(text(args.description, 'looking into it'), 60)}…`;
    case 'update_plan': return 'Updating the plan…';
    case 'git_commit': return 'Waiting for your OK to commit…';
    case 'git_push': return 'Waiting for your OK to push…';
    case 'open_repo': return `Downloading ${text(args.repo)}…`;
    case 'web_search': return `Searching the web for “${clip(text(args.query), 50)}”…`;
    case 'fetch_url': return `Reading ${host(text(args.url))}…`;
    default: return `Working (${tool})…`;
  }
}

/** "12 steps, 2 files changed, 1m 05s", and its model when that isn't the chat's. */
const helperFacts = (display: Record<string, unknown>): string => {
  const changes = Number(display.changes ?? 0);
  const { seconds = 0, model } = (display.helper ?? {}) as Partial<HelperView>;
  return [plural(Number(display.steps ?? 0), 'step'), changes ? `${plural(changes, 'file')} changed` : '', seconds >= 5 ? formatSeconds(seconds) : '', model ? `on ${model}` : ''].filter(Boolean).join(', ');
};
const formatSeconds = (seconds: number) => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`);

/** How a helper ended, in a line. Its work opens under it (ui/HelperStep.tsx), and the files it changed count for Undo. */
function helperDone(display: Record<string, unknown>): Pick<AgentStep, 'title' | 'status' | 'detail' | 'changes' | 'helper'> {
  const how = display.ended === 'stopped' ? 'You stopped the helper'
    : display.ended === 'failed' ? 'Helper stopped early'
      : display.ended === 'steps' ? 'Helper reached the step limit'
        : display.ended === 'errors' ? 'Helper kept running into errors'
          : display.job === 'change' ? 'Helper made a change' : 'Helper done';
  const changes = Number(display.changes ?? 0);
  return {
    status: display.ended === 'stopped' ? 'stopped' : display.ended === 'failed' ? 'failed' : 'done',
    title: `${how}: ${clip(text(display.description), 60)} (${helperFacts(display)})`,
    ...(changes ? { changes } : {}),
    ...(display.helper ? { helper: display.helper as HelperView } : {}),
  };
}

export function describeDone(tool: string, args: Args, result: ToolResult): Pick<AgentStep, 'title' | 'status' | 'detail' | 'changes' | 'helper'> {
  const display = result.display ?? {};
  if (display.kind === 'task') return helperDone(display);
  if (display.denied) {
    if (display.kind === 'tool') return { status: 'declined', title: `You declined ${serverTool(tool)}` };
    if (display.kind === 'fetch') return { status: 'declined', title: `You declined opening a page on ${host(text(display.url))}` };
    return { status: 'declined', title: tool === 'run_command' ? `You declined: ${clip(text(display.command), 60)}${args.background ? ' (background)' : ''}` : tool === 'git_commit' ? 'You declined the commit' : tool === 'git_push' ? 'You declined the push' : tool === 'open_in_browser' ? `You declined opening ${clip(text(display.target), 50)}` : `You declined the change to ${text(display.path)}` };
  }
  if (!result.ok) return { status: 'failed', title: `${verb(tool, args)} didn’t work: ${clip(result.text.split('\n')[0], 110)}` };
  switch (display.kind) {
    case 'list': return { status: 'done', title: `Looked in ${place(args)} (${plural(Number(display.entries ?? 0), 'item')})` };
    case 'read': return { status: 'done', title: `Read ${place(args)}, lines ${display.from}–${display.to} of ${display.total}` };
    case 'image': return { status: 'done', title: `Looked at ${place(args)}` };
    case 'find': return { status: 'done', title: `Found ${plural(Number(display.matches ?? 0), 'file')} matching ${clip(text(display.pattern), 40)}` };
    case 'search': return { status: 'done', title: `Searched for “${clip(text(display.pattern), 40)}”: ${plural(Number(display.matches ?? 0), 'match', 'matches')} in ${plural(Number(display.files ?? 0), 'file')}` };
    case 'edit': return { status: 'done', title: `Edited ${text(display.path)}  +${display.added} −${display.removed}`, detail: diffOf(display) };
    case 'create': return { status: 'done', title: `Created ${text(display.path)}  +${display.added}`, detail: diffOf(display) };
    case 'opened': return { status: 'done', title: `Opened ${clip(text(display.target), 60)} in your browser` };
    case 'folder': return { status: 'done', title: display.created ? `Made the folder ${text(display.name)}` : `Working in ${text(display.name)}` };
    case 'folder_none': return { status: 'done', title: 'No folder chosen' };
    // `after`: it began as an ordinary command and was still running at its time limit, so it carries on in the background.
    case 'background': return typeof display.after === 'number'
      ? { status: 'done', title: `Still running after ${display.after}s, now in the background (${text(display.id)}): ${clip(text(display.command), 40)}`, detail: text(display.output) ? { kind: 'output', body: text(display.output) } : undefined }
      : { status: 'done', title: `Started ${clip(text(display.command), 50)} in the background (${text(display.id)})` };
    case 'background_output': return { status: 'done', title: `${text(display.id)} ${text(display.state)}: ${clip(text(display.command), 40)}`, detail: text(display.output) ? { kind: 'output', body: text(display.output) } : undefined };
    // The question stays readable under the answer.
    case 'answer': return { status: 'done', title: display.skipped ? 'You skipped its question' : `You answered: ${clip(text(display.answer), 70)}`, detail: text(display.question) ? { kind: 'note', body: text(display.question) } : undefined };
    case 'background_stop': return { status: 'done', title: `Stopped ${text(display.id)}: ${clip(text(display.command), 50)}` };
    // The person's saved chats (agent/archive.ts): which ones a model found, and which part of which it read.
    case 'chats': {
      const titles = Array.isArray(display.titles) ? (display.titles as unknown[]).map(String) : [];
      const what = display.words ? `for “${clip(text(display.words), 40)}”` : 'by date';
      return { status: 'done', title: `Searched your chats ${what}: ${plural(Number(display.found ?? 0), 'chat')} found`, ...(titles.length ? { detail: { kind: 'output' as const, body: titles.map(title => `• ${title}`).join('\n') } } : {}) };
    }
    case 'chat': return { status: 'done', title: `Read your chat “${clip(text(display.title), 50)}”, messages ${display.from}–${display.to} of ${display.total}` };
    case 'plan': {
      const items = Array.isArray(display.items) ? display.items as { step?: string; status?: string }[] : [];
      const done = items.filter(item => item.status === 'completed').length;
      return { status: 'done', title: `Plan: ${done} of ${plural(items.length, 'step')} done`, detail: { kind: 'plan', body: planToText(items.map(item => ({ step: text(item.step), status: item.status === 'completed' || item.status === 'in_progress' ? item.status : 'pending' }))) } };
    }
    case 'commit': return { status: 'done', title: `Committed ${plural(Array.isArray(display.files) ? display.files.length : 0, 'file')} (${text(display.hash)})`, detail: text(display.message) ? { kind: 'output', body: text(display.message) } : undefined };
    case 'push': {
      const commits = Array.isArray(display.commits) ? display.commits.map(line => text(line)).filter(Boolean) : [];
      const body = [...commits, ...(text(display.pullRequest) ? ['', `Open a pull request: ${text(display.pullRequest)}`] : [])].join('\n');
      return { status: 'done', title: `Pushed ${plural(Number(display.count ?? 0), 'commit')} to ${text(display.target)}${display.newBranch ? ' (new branch)' : ''}`, detail: body ? { kind: 'output', body } : undefined };
    }
    case 'repo': return { status: 'done', title: `Opened ${text(display.repo)}` };
    case 'tool': return { status: 'done', title: `Used ${serverTool(tool)}`, detail: result.text ? { kind: 'output', body: clip(result.text, 4000) } : undefined };
    case 'web_search': {
      const results = Array.isArray(display.results) ? display.results as { title?: string; url?: string }[] : [];
      return { status: 'done', title: `Searched the web for “${clip(text(display.query), 40)}”: ${plural(results.length, 'result')}`, detail: results.length ? { kind: 'output', body: results.map(r => `${text(r.title)}\n${text(r.url)}`).join('\n\n') } : undefined };
    }
    case 'fetch': return { status: 'done', title: `Read ${clip(text(display.title, host(text(display.url))), 70)}`, detail: text(display.url) ? { kind: 'output', body: text(display.url) } : undefined };
    case 'command': {
      const code = display.aborted ? 'stopped' : display.timedOut ? 'timed out' : display.exitCode === 0 ? 'OK' : `exit ${display.exitCode}`;
      return {
        status: display.exitCode === 0 ? 'done' : 'failed',
        title: `Ran ${clip(text(display.command), 60)} (${code})`,
        detail: text(display.output) ? { kind: 'output', body: text(display.output) } : undefined,
      };
    }
    default: return { status: 'done', title: verb(tool, args) };
  }
}

const diffOf = (display: Record<string, unknown>): AgentStep['detail'] => (text(display.diff) ? { kind: 'diff', body: text(display.diff) } : undefined);

function verb(tool: string, args: Args): string {
  if (tool.startsWith('mcp__')) return `Using ${serverTool(tool)}`;
  switch (tool) {
    case 'list_directory': return `Looking in ${place(args)}`;
    case 'read_file': return `Reading ${place(args)}`;
    case 'find_files': return 'Finding files';
    case 'search_text': return 'Searching';
    case 'edit_file': return `Editing ${text(args.path)}`;
    case 'write_file': return `Writing ${text(args.path)}`;
    case 'run_command': return `Running ${clip(text(args.command), 50)}`;
    case 'open_in_browser': return `Opening ${clip(text(args.target), 50)}`;
    case 'open_project': return args.kind === 'new' ? 'Making a folder' : 'Opening your project folder';
    case 'ask_user': return 'Asking you a question';
    case 'search_chats': return 'Searching your chats';
    case 'read_chat': return 'Reading a chat';
    case 'command_output': return `Checking ${text(args.id, 'a background command')}`;
    case 'stop_command': return `Stopping ${text(args.id, 'a background command')}`;
    case 'task': return args.kind === 'change' ? `Helper making a change: ${clip(text(args.description, 'a change'), 60)}` : `Helper: ${clip(text(args.description, 'looking into it'), 60)}`;
    case 'update_plan': return 'Updating the plan';
    case 'git_commit': return 'Committing';
    case 'git_push': return 'Pushing';
    case 'open_repo': return `Opening ${text(args.repo)}`;
    case 'web_search': return 'Searching the web';
    case 'fetch_url': return `Reading ${host(text(args.url))}`;
    default: return tool;
  }
}
