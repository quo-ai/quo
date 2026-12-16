import { useEffect, useRef, useState } from 'react';
import { chatProject, CodeSession, createWorkspace, forgetChatProject, lastProjectId, pickProject, recentProjects, rememberChatProject } from '../../agent/session';
import type { CodeSupport } from '../../agent/support';
import { codeSettings } from '../../codeSettings';
import { NativeError, type Autonomy, type CodeProject } from '../../native';
import { toast } from '../Toasts';
import { whenIdle } from '../../chat/runs';

/**
 * Code mode's state for the chat on screen: its session (a project folder and its tools), plan mode, and when the
 * session ends. A session belongs to one chat and one capable model; leaving either ends it, along with whatever was
 * allowed in it, but never under a reply still working in it (CodeSession.use): then it ends when that reply does.
 */
/**
 * Sessions of chats that were left while a reply was still working in them, so coming back to the chat before the reply
 * ends picks the same session up again, with what was allowed in it.
 */
const background = new Map<string, CodeSession>();
function putAside(chat: string, session: CodeSession) {
  for (const [id, kept] of background) if (kept.closed) background.delete(id);
  if (!session.closed) background.set(chat, session);
}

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
  // The session on screen as of the last render, for a reply that asks for a folder after the chat got one.
  const shown = useRef<CodeSession | null>(null);
  useEffect(() => {
    shown.current = code;
  }, [code]);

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
  // The chat whose folder came back when it opened (below): once per chat opened.
  const resumedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    const before = lastConversation.current;
    lastConversation.current = conversationId;
    if (before !== undefined && before !== conversationId) {
      setCode(session => {
        // It ends now, or once the reply working in it is done; coming back to the chat before then picks it up again.
        session?.end();
        if (session) putAside(before, session);
        return null;
      });
    }
    // Back in a chat whose reply kept working: its own session again, and no other is started for it.
    const kept = conversationId ? background.get(conversationId) : undefined;
    if (kept && conversationId) {
      background.delete(conversationId);
      if (kept.keep()) {
        resumedFor.current = conversationId;
        setPlan(kept.plan);
        setAutonomy(kept.autonomy);
        setCode(kept);
      }
    }
  }, [conversationId]);

  // A chat that had a folder opens with it, after a restart too: no picking it again. Once per chat opened (taking the
  // folder away keeps it away), and when Code mode becomes available for the model.
  useEffect(() => {
    if (!conversationId || !available || resumedFor.current === conversationId || !chatProject(conversationId)) return;
    resumedFor.current = conversationId;
    void resume(true);
  }, [conversationId, available]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(end, [modelId]);
  useEffect(() => setCaution(false), [modelId]);
  // A session another replaced, or the last one when the chat closes: it ends, after the reply working in it if there is one.
  useEffect(() => () => code?.end(), [code]);

  /**
   * Starts a session in this folder for `chat`: the chat on screen, or the chat of a reply that asked for a folder
   * (`forReply`), which may be working in the background. `confirm`: the model asked for this folder, so the desktop app
   * asks the person in its own window before opening it. Null if the person moved to another chat meanwhile and no reply
   * is waiting for it.
   */
  async function start(project: CodeProject, { confirm = false, chat = conversationId, forReply = false }: { confirm?: boolean; chat?: string; forReply?: boolean } = {}): Promise<CodeSession | null> {
    const settings = codeSettings();
    const session = await CodeSession.start(project, { autoReadOnly: settings.autoReadOnly, compact, creditQuo: settings.creditQuo, allowPush: settings.allowPush, confirm });
    if (settings.startInPlan) await session.setPlan(true);
    // This chat's folder from now on, whichever way it was chosen, so the chat opens with it again.
    if (chat) rememberChatProject(chat, project.id);
    if (lastConversation.current !== chat) {
      // Not the chat on screen: the reply that asked keeps the session until it ends, and coming back picks it up.
      if (!forReply || !chat) {
        session.end();
        return null;
      }
      putAside(chat, session);
      whenIdle(chat, () => {
        if (background.get(chat) !== session) return;
        background.delete(chat);
        session.end();
      });
      return session;
    }
    setPlan(session.plan);
    setAutonomy(session.autonomy); // "ask", or the level remembered for this folder (desktop agent/levels.js)
    // The session it replaces ends now, or after the reply still working in it.
    setCode(previous => {
      if (previous && previous !== session) previous.end();
      return session;
    });
    return session;
  }

  /** Takes the folder away from this chat, and forgets it, so it doesn't come back when the chat opens again. */
  const remove = () => {
    setCode(session => {
      session?.takeAway();
      return null;
    });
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
      code.takeAway();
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
      return await start(ofThisChat, { chat }); // null if the person moved to another chat while it started
    } catch {
      return null;
    }
  }

  /**
   * The model asked for a folder (open_project): it decided, from the whole message, that the request needs the person's
   * files. 'existing' is their project: the folder used last, or, the first time, one they choose in the system dialog
   * (no is remembered for this chat). 'new' is for something built from scratch: a new empty folder under
   * Documents/Quo Projects. Always visible next to the message box and one click to remove. The note is what the model reads.
   * `chat` is the reply's chat, which may no longer be the one on screen.
   */
  async function openProject(kind: 'existing' | 'new', name = '', chat = conversationId): Promise<{ session: CodeSession | null; note: string }> {
    const here = lastConversation.current === chat;
    if (here && shown.current) return { session: shown.current, note: '' };
    if (!available || !codeSettings().autoStart || (gate && !gate.allowed)) {
      return { session: null, note: 'Working in a folder is off for this chat. If the person wants it, they can add a folder with the button next to the message box, or turn it on in Settings (Code).' };
    }
    if (here) setStarting(true);
    const open = (project: CodeProject, confirm = false) => start(project, { confirm, chat, forReply: true });
    try {
      const recent = await recentProjects();
      const ofThisChat = recent.find(project => project.id === chatProject(chat));
      if (kind === 'new') {
        if (ofThisChat) return { session: await open(ofThisChat), note: '' };
        const made = await createWorkspace(name || 'project');
        const session = await open(made);
        toast(`Made a folder for this: Documents/Quo Projects/${made.name}.`);
        return { session, note: '' };
      }
      const known = ofThisChat ?? recent.find(project => project.id === lastProjectId());
      if (known) {
        // This chat's own folder needs no question; the folder used last, picked by the model, does.
        const session = await open(known, !ofThisChat);
        toast(`Working in ${known.name}. You can change the folder next to the message box.`);
        return { session, note: '' };
      }
      if (declinedFolder.current === (chat ?? '')) return { session: null, note: 'The person already chose no folder in this chat. Carry on without their files.' };
      const picked = await pickProject();
      if (!picked) {
        declinedFolder.current = chat ?? '';
        return { session: null, note: 'The person chose no folder, so you can’t use their files. Carry on without, and say what you can still do.' };
      }
      return { session: await open(picked), note: '' };
    } catch (error) {
      return { session: null, note: error instanceof NativeError ? error.message : 'Couldn’t open a folder.' };
    } finally {
      if (here) setStarting(false);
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
