import { WEB_TOOLS } from '../../shared/agentTools';
import { agentBridge, NativeError, unwrap, type Autonomy, type CodeProject, type CodeSessionInfo, type DesktopAgent, type FileChange, type FileView, type FolderListing, type UndoResult } from '../native';
import type { ToolCaller, ToolResult } from './types';

/** The project a person last used, so turning Code mode on again needs no dialog. */
const LAST_KEY = 'quo.codeProject';

export const lastProjectId = (): string | null => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};
const CHATS_KEY = 'quo.chatProjects';

/** The project a chat used, so turning Code on in it again goes back to the same folder. */
export function chatProject(conversationId: string | undefined): string | null {
  if (!conversationId) return null;
  try {
    return (JSON.parse(localStorage.getItem(CHATS_KEY) ?? '{}') as Record<string, string>)[conversationId] ?? null;
  } catch {
    return null;
  }
}

export function rememberChatProject(conversationId: string, projectId: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(CHATS_KEY) ?? '{}') as Record<string, string>;
    delete all[conversationId];
    const kept = Object.entries({ ...all, [conversationId]: projectId }).slice(-60);
    localStorage.setItem(CHATS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Private mode: it just won't be remembered.
  }
}

/** The person took the folder away from this chat: it doesn't come back when the chat opens again. */
export function forgetChatProject(conversationId: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(CHATS_KEY) ?? '{}') as Record<string, string>;
    delete all[conversationId];
    localStorage.setItem(CHATS_KEY, JSON.stringify(all));
  } catch {
    // Private mode: nothing was remembered.
  }
}

const remember = (id: string) => {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    // Private mode: it just won't be remembered.
  }
};

/** A running Code session: a project folder, and the tools that work in it. */
export class CodeSession {
  /** Plan mode: only reading. The desktop app enforces it too, so this is what the model is offered, not the rule. */
  plan = false;
  /** The approval level (native Autonomy): "ask", unless the person chose to remember a looser one for this folder. */
  autonomy: Autonomy = 'ask';
  /** The settings let models search (and the computer is online): the web tools are offered to the model only then. */
  webOn = true;
  /** Replies working in it now (use()): ending it waits for them. */
  private users = 0;
  /** Asked to end while a reply was still working in it: it ends when the last one is done. */
  private ending = false;
  /** The person took the folder away from the chat (takeAway()). */
  private takenAway = false;
  private ended = false;

  private constructor(private bridge: DesktopAgent, readonly info: CodeSessionInfo, readonly project: CodeProject) {
    if (info.autonomy === 'risky' || info.autonomy === 'all') this.autonomy = info.autonomy;
  }

  /** Ended, by Quo once nothing needed it or by the person taking the folder away. */
  get closed(): boolean {
    return this.ended;
  }

  /** The tools to offer the model right now. */
  get tools(): string[] {
    const tools = this.plan ? this.info.planTools : this.info.tools;
    return this.webOn ? tools : tools.filter(name => !WEB_TOOLS.includes(name));
  }

  /** Asks the desktop app to change the approval level; it asks the person first, so the level may stay as it was. */
  async setAutonomy(level: Autonomy): Promise<Autonomy> {
    if (!this.bridge.autonomy) throw new NativeError('unavailable', 'Update the Quo app to choose this.');
    this.autonomy = unwrap(await this.bridge.autonomy(this.info.sessionId, level));
    return this.autonomy;
  }

  async setPlan(plan: boolean): Promise<void> {
    unwrap(await this.bridge.mode(this.info.sessionId, plan ? 'plan' : 'work'));
    this.plan = plan;
  }

  /** The file panel: a folder's entries, one file, the agent's changes, and which mentioned paths exist. Reading only. */
  async browse(path = '.'): Promise<FolderListing> {
    return unwrap(await this.bridge.browse(this.info.sessionId, path));
  }

  async view(path: string): Promise<FileView> {
    return unwrap(await this.bridge.view(this.info.sessionId, path));
  }

  async changes(): Promise<FileChange[]> {
    return unwrap(await this.bridge.changes(this.info.sessionId));
  }

  async exists(paths: string[]): Promise<string[]> {
    return unwrap(await this.bridge.exists(this.info.sessionId, paths));
  }

  /** Opens a page in the browser; the person approves it in the desktop app's own window. */
  async openInBrowser(target: string): Promise<{ ok: boolean; text: string }> {
    return unwrap(await this.bridge.open(this.info.sessionId, target));
  }

  async reveal(path: string): Promise<void> {
    unwrap(await this.bridge.reveal(this.info.sessionId, path));
  }

  /** Files in the project matching part of a name, for the @ picker. Empty if the desktop app can't say. */
  async files(query: string): Promise<string[]> {
    try {
      return unwrap(await this.bridge.files(this.info.sessionId, query));
    } catch {
      return [];
    }
  }

  /** Takes back the last `count` changes the agent made, wherever the files are still as it left them. */
  async undo(count: number): Promise<UndoResult> {
    return unwrap(await this.bridge.undo(this.info.sessionId, count));
  }

  static async start(project: CodeProject, options: { autoReadOnly?: boolean; compact?: boolean; creditQuo?: boolean; allowPush?: boolean; /** The model asked for this folder: the desktop app asks the person first. */ confirm?: boolean } = {}): Promise<CodeSession> {
    const bridge = agentBridge();
    if (!bridge) throw new NativeError('unavailable', 'Code mode needs the Quo desktop app.');
    const info = unwrap(await bridge.start(project.id, options));
    remember(project.id);
    return new CodeSession(bridge, info, project);
  }

  /**
   * Runs a tool. A failure comes back as a result the model can read, never as an exception. `by`: whose call it is, the
   * agent's in one reply or a helper's (agent/subagent.ts), which the desktop app holds to what its kind may do.
   */
  async run(name: string, args: Record<string, unknown>, by?: ToolCaller): Promise<ToolResult> {
    if (this.closed) return { ok: false, text: this.takenAway ? 'The person took the folder away from this chat, so you can’t use its files now.' : 'This folder isn’t open in the chat any more.', display: { kind: 'error' } };
    try {
      return unwrap(await this.bridge.tool(this.info.sessionId, name, args, by));
    } catch (error) {
      return { ok: false, text: error instanceof NativeError ? error.message : 'That didn’t work.', display: { kind: 'error' } };
    }
  }

  /** Stops whatever tool is running (a command is killed). */
  stop(): void {
    void this.bridge.abort(this.info.sessionId).catch(() => {});
  }

  /**
   * A reply works in this session until the reply ends. Moving to another chat, choosing another folder or model, or
   * Code mode becoming unavailable doesn't take the folder away from it: the session ends after the reply, if it was
   * asked to end meanwhile. Call the function this returns when the reply ends.
   */
  use(): () => void {
    this.users++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.users--;
      if (this.users === 0 && this.ending) this.close();
    };
  }

  /** Ends the session now, or when the replies working in it are done. */
  end(): void {
    if (this.users > 0) this.ending = true;
    else this.close();
  }

  /** Its chat is on screen again before its reply ended: it doesn't end then after all. False if it has ended already. */
  keep(): boolean {
    this.ending = false;
    return !this.closed;
  }

  /** The person took the folder away from the chat: it ends at once, also under a reply that is working, which is told so. */
  takeAway(): void {
    this.takenAway = true;
    this.close();
  }

  private close(): void {
    if (this.ended) return;
    this.ended = true;
    void this.bridge.end(this.info.sessionId).catch(() => {});
  }
}

export async function recentProjects(): Promise<CodeProject[]> {
  const bridge = agentBridge();
  return bridge ? unwrap(await bridge.projects()).slice() : [];
}

/** A new empty folder for a project Quo is asked to build, named from the request (the desktop app decides where and what the name may hold). */
export async function createWorkspace(name: string): Promise<CodeProject> {
  const bridge = agentBridge();
  if (!bridge) throw new NativeError('unavailable', 'Code mode needs the Quo desktop app.');
  return unwrap(await bridge.workspace(name));
}

/** Opens the folder dialog. Null if the person cancels. */
export async function pickProject(): Promise<CodeProject | null> {
  const bridge = agentBridge();
  return bridge ? unwrap(await bridge.pick()) : null;
}
