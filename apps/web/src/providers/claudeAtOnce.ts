import { claudeBridge, type DesktopClaude } from '../native';

/**
 * How many replies Claude Agent may write at once (Claude Agent settings): each is a Claude Code process on this computer
 * (desktop claude/sessions.js), so more lets more chats and Code mode's helpers answer together, at the cost of memory
 * and of the plan's usage. Past it, a reply waits its turn. Kept on this device and given to the desktop app, which
 * checks it.
 */

export const AT_ONCE_CHOICES = [2, 4, 6, 8, 10] as const;
const KEY = 'quo.claudeAtOnce';
const DEFAULT = 6;

export function claudeAtOnce(): number {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return (AT_ONCE_CHOICES as readonly number[]).includes(saved) ? saved : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** Tells the desktop app the number (when Claude Agent is first used, and on every change). */
export function applyClaudeAtOnce(bridge: DesktopClaude | null = claudeBridge()): void {
  void bridge?.setLimits?.({ maxLive: claudeAtOnce() }).catch(() => {});
}

export function setClaudeAtOnce(count: number): void {
  if (!(AT_ONCE_CHOICES as readonly number[]).includes(count)) return;
  try {
    localStorage.setItem(KEY, String(count));
  } catch {
    // Not kept: it still applies until Quo closes.
  }
  applyClaudeAtOnce();
}
