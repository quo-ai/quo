import { useEffect, useRef, useState } from 'react';
import { chatProject, CodeSession, createWorkspace, forgetChatProject, lastProjectId, pickProject, recentProjects, rememberChatProject } from '../../agent/session';
import type { CodeSupport } from '../../agent/support';
import { codeSettings } from '../../codeSettings';
import { NativeError, type Autonomy, type CodeProject } from '../../native';
import { toast } from '../Toasts';
import { isRunning, whenIdle } from '../../chat/runs';

/**
 * Code mode's state for one chat: the running session (a project folder and its
 * tools), plan mode, and when it has to end. It belongs to one chat and one capable
 * model; leaving either ends it, along with whatever was allowed in it.
 */
/**
 * Sessions of chats that were left while their reply was still working: kept until that reply ends (chat/runs.ts), and
 * picked up again if the person comes back to the chat first. Any other session ends when its chat is left.
 */
const background = new Map<string, CodeSession>();

export function useCodeMode({ support, conversationId, modelId }: { support: CodeSupport; conversationId: string | undefined; modelId: string | undefined }) {
  const { available, compact, gate, reason } = support;
  const [code, setCode] = useState<CodeSession | null>(null);
  const [starting, setStarting] = useState(false);
  const [plan, setPlan] = useState(false);
  const [autonomy, setAutonomy] = useState<Autonomy>('ask');
  // An offline model that isn't expected to do this well: ask first, once.
  const [caution, setCaution] = useState(false);
  const afterCaution = useRef<(() => Promise<void>) | null>(null);
  // The chat where the person said no to choosing a folder when asked: not asked again there.
  const declinedFolder = useRef<string | null>(null);

  const end = () =>
    setCode(session => {
      session?.end();
      return null;
    });

  useEffect(() => {
    if (!code || available) return;
    code.end();
    setCode(null);
  }, [code, available]);

  // Sending the first message creates the conversation (no id, then an id): that's the same chat, so it stays.
  const lastConversation = useRef(conversationId);
  useEffect(() => {
    const before = lastConversation.current;
    lastConversation.current = conversationId;
    if (before !== undefined && before !== conversationId) {
      setCode(session => {
        if (session && isRunning(before)) {
          // Its reply is still working: the session goes on in the background, and ends when the reply does.
          background.set(before, session);
          whenIdle(before, () => {
            if (background.get(before) !== session) return;
            background.delete(before);
            session.end();
          });
        } else session?.end();
        return null;
      });
    }
    // Back in a chat whose reply kept working here: its session again.
    const kept = conversationId ? background.get(conversationId) : undefined;
    if (kept && conversationId) {
      background.delete(conversationId);
      setCode(kept);
    }
  }, [conversationId]);

  // A chat that had a folder opens with it, after a restart too: no picking it again. Once per chat opened (taking the
  // folder away keeps it away), and when Code mode becomes available for the model.
  const resumedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!conversationId || !available || resumedFor.current === conversationId) return;
    if (!chatProject(conversationId) || background.has(conversationId)) return;
    resumedFor.current = conversationId;
    void resume(true);
  }, [conversationId, available]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(end, [modelId]);
  useEffect(() => setCaution(false), [modelId]);
  // A session put aside for its reply (above) isn't ended here; any other is, when another replaces it.
  useEffect(() => () => {
    if (code && ![...background.values()].includes(code)) code.end();
  }, [code]);

  /** `confirm`: the model asked for this folder, so the desktop app asks the person in its own window before opening it. */
  async function start(project: CodeProject, confirm = false, fresh = false): Promise<CodeSession> {
    // `fresh`: the chat just changed, and the session in this render is the last chat's (ended, or kept for its reply
    // in the background by the effect above): never end it from here.
    if (!fresh) code?.end();
    const settings = codeSettings();
    const session = await CodeSession.start(project, { autoReadOnly: settings.autoReadOnly, compact, creditQuo: settings.creditQuo, allowPush: settings.allowPush, confirm });
    if (settings.startInPlan) await session.setPlan(true);
    setPlan(session.plan);
    setAutonomy(session.autonomy); // "ask", or the level remembered for this folder (desktop agent/levels.js)
    setCode(session);
    // This chat's folder from now on, whichever way it was chosen, so the chat opens with it again.
    if (conversationId) rememberChatProject(conversationId, project.id);
    return session;
  }

  /** Takes the folder away from this chat, and forgets it, so it doesn't come back when the chat opens again. */
  const remove = () => {
    end();
    if (conversationId) forgetChatProject(conversationId);
  };

  /** Runs `action` now, or after the person agrees to use this model for Code mode (an offline one that isn't expected to do well). */
  function guarded(action: () => Promise<void>, confirmed = false): Promise<void> {
    if (gate && !gate.allowed && !confirmed) {
      afterCaution.current = action;
      setCaution(true);
      return Promise.resolve();
    }
    return action();
  }

  /** Turns Code mode on or off (the /code command). On: the folder this chat used, else the last one, else ask. */
  async function toggle() {
    if (code) {
      code.end();
      return setCode(null);
    }
    await guarded(async () => {
      setStarting(true);
      try {
        const recent = await recentProjects();
        const remembered = recent.find(project => project.id === chatProject(conversationId)) ?? recent.find(project => project.id === lastProjectId());
        const project = remembered ?? (await pickProject());
        if (project) await start(project);
      } catch (error) {
        toast(error instanceof NativeError ? error.message : 'Couldn’t turn on Code mode.');
      } finally {
        setStarting(false);
      }
    });
  }

  /** The folder menu: work in this folder (one used before), or pick another in the system's folder dialog. */
  const switchProject = (project: CodeProject) =>
    guarded(async () => {
      try {
        await start(project);
      } catch (error) {
        toast(error instanceof NativeError ? error.message : 'Couldn’t use that folder.');
      }
    });
  const changeFolder = () =>
    guarded(async () => {
      try {
        const project = await pickProject();
        if (project) await start(project);
      } catch (error) {
        toast(error instanceof NativeError ? error.message : 'Couldn’t use that folder.');
      }
    });

  /**
   * A chat that worked in a folder before goes back to it, with no question to anyone: the person already chose it here
   * (whatever the setting for adding a folder by itself says, which is about folders the model picks). Run when the chat
   * opens, so the folder shows before anything is typed, and again on sending in case that start failed.
   */
  async function resume(fresh = false): Promise<CodeSession | null> {
    // `fresh`: the chat has just changed, so the session in this render belongs to the one before.
    if (code && !fresh) return code;
    if (!available || starting || (gate && !gate.allowed)) return null;
    const chat = conversationId;
    try {
      const ofThisChat = (await recentProjects()).find(project => project.id === chatProject(chat));
      if (!ofThisChat || lastConversation.current !== chat) return null;
      const session = await start(ofThisChat, false, fresh);
      // Moved to another chat while it started: it isn't that chat's folder.
      if (lastConversation.current !== chat) {
        session.end();
        setCode(current => (current === session ? null : current));
        return null;
      }
      return session;
    } catch {
      return null;
    }
  }

  /**
   * The model asked for a folder (open_project): it decided, from the whole message, that the request needs the person's
   * files. 'existing' is their project: the folder used last, or, the first time, one they choose in the system dialog
   * (no is remembered for this chat). 'new' is for something built from scratch: a new empty folder under
   * Documents/Quo Projects. Always visible next to the message box and one click to remove. The note is what the model reads.
   */
  async function openProject(kind: 'existing' | 'new', name = ''): Promise<{ session: CodeSession | null; note: string }> {
    if (code) return { session: code, note: '' };
    if (!available || !codeSettings().autoStart || (gate && !gate.allowed)) {
      return { session: null, note: 'Working in a folder is off for this chat. If the person wants it, they can add a folder with the button next to the message box, or turn it on in Settings (Code).' };
    }
    setStarting(true);
    try {
      const recent = await recentProjects();
      const ofThisChat = recent.find(project => project.id === chatProject(conversationId));
      if (kind === 'new') {
        if (ofThisChat) return { session: await start(ofThisChat), note: '' };
        const made = await createWorkspace(name || 'project');
        const session = await start(made);
        toast(`Made a folder for this: Documents/Quo Projects/${made.name}.`);
        return { session, note: '' };
      }
      const known = ofThisChat ?? recent.find(project => project.id === lastProjectId());
      if (known) {
        // This chat's own folder needs no question; the folder used last, picked by the model, does.
        const session = await start(known, !ofThisChat);
        toast(`Working in ${known.name}. You can change the folder next to the message box.`);
        return { session, note: '' };
      }
      if (declinedFolder.current === (conversationId ?? '')) return { session: null, note: 'The person already chose no folder in this chat. Carry on without their files.' };
      const picked = await pickProject();
      if (!picked) {
        declinedFolder.current = conversationId ?? '';
        return { session: null, note: 'The person chose no folder, so you can’t use their files. Carry on without, and say what you can still do.' };
      }
      return { session: await start(picked), note: '' };
    } catch (error) {
      return { session: null, note: error instanceof NativeError ? error.message : 'Couldn’t open a folder.' };
    } finally {
      setStarting(false);
    }
  }

  async function togglePlan() {
    if (!code) return;
    try {
      await code.setPlan(!code.plan);
      setPlan(code.plan);
    } catch (error) {
      toast(error instanceof NativeError ? error.message : 'Couldn’t switch plan mode.');
    }
  }

  /** A looser level is confirmed by the person in the desktop app's own window; the answer may keep it as it was. */
  async function chooseAutonomy(level: Autonomy) {
    if (!code) return;
    try {
      setAutonomy(await code.setAutonomy(level));
    } catch (error) {
      toast(error instanceof NativeError ? error.message : 'Couldn’t change how Quo asks.');
    }
  }

  /** "Turn it on anyway": remembered for this model, which can be changed in Models & storage → Code. */
  async function confirmCaution() {
    gate?.allow();
    setCaution(false);
    const action = afterCaution.current;
    afterCaution.current = null;
    await action?.();
  }

  return { code, available, unavailableReason: reason ?? null, gate, caution, dismissCaution: () => { afterCaution.current = null; setCaution(false); }, confirmCaution, starting, plan, autonomy, toggle, resume, openProject, changeFolder, switchProject, togglePlan, chooseAutonomy, end, remove };
}

export type CodeMode = ReturnType<typeof useCodeMode>;
