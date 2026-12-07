import { agentSystemPrompt, chatPrompt, toolDefinitions, webSystemPrompt, WEB_TOOLS } from '../../shared/agentTools';
import type { ContextMode } from './usage';

/**
 * What the rules and the tool list really take in each mode, from the prompts and tool definitions Quo sends
 * (shared/prompts.ts, shared/agentTools.ts) at the same 3.5 characters a token as the rest of the count. Measured from
 * the text, not a set figure: a cloud chat's rules are about 370 tokens, Code mode's rules and tools about 5,000, and a
 * project's notes for coding agents add to that.
 */

const PER_TOKEN = 3.5;
const cache = new Map<string, number>();
const tokens = (text: string) => Math.ceil(text.length / PER_TOKEN);

export function fixedTokens(mode: ContextMode, { where, tools = [], notesChars = 0 }: { where: 'cloud' | 'local'; tools?: string[]; notesChars?: number }): number {
  const key = `${mode}:${where}:${tools.join(',')}`;
  let base = cache.get(key);
  if (base === undefined) {
    base = mode === 'chat'
      ? tokens(chatPrompt(where))
      : mode === 'web'
        ? tokens(webSystemPrompt(where, '2026-01-01')) + tokens(JSON.stringify(toolDefinitions(WEB_TOOLS)))
        : tokens(agentSystemPrompt('project', 'linux', tools, null, where)) + tokens(JSON.stringify(toolDefinitions(tools)));
    cache.set(key, base);
  }
  return base + (mode === 'code' ? Math.ceil(notesChars / PER_TOKEN) : 0);
}
