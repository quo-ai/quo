import type { GrammarState, HighlighterCore, ThemedToken } from 'shiki/core';
import { LANGUAGES, type Language } from './languages';
import { QUO_THEME, roleOf, type Role } from './theme';

/**
 * Colours code with Shiki (the grammars VS Code uses), on the page, with no network: the engine, the theme and each
 * grammar load the first time they're needed. Returns lines of tokens, each with a role (styles/syntax.css), or null
 * when the code should stay plain (no known language, too long, or a grammar that couldn't load).
 */

export interface Token { text: string; role: Role | null; italic: boolean; bold: boolean }
export type Lines = Token[][];

/** Longer code is shown plain: colouring it would hold up the page. */
export const CHAT_LIMIT = 40_000;
export const FILE_LIMIT = 150_000;

let core: Promise<HighlighterCore> | null = null;
const loaded = new Map<Language, Promise<void>>();

function highlighter(): Promise<HighlighterCore> {
  core ??= Promise.all([import('shiki/core'), import('shiki/engine/javascript')]).then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }]) =>
    createHighlighterCore({ themes: [QUO_THEME], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) }));
  core.catch(() => {
    core = null; // offline before it was ever cached: try again next time
  });
  return core;
}

function load(shiki: HighlighterCore, language: Language): Promise<void> {
  let pending = loaded.get(language);
  if (!pending) {
    pending = LANGUAGES[language]().then(grammar => shiki.loadLanguage(grammar.default));
    pending.catch(() => loaded.delete(language));
    loaded.set(language, pending);
  }
  return pending;
}

/**
 * Code coloured while a reply writes it: its finished lines, their tokens, and the grammar's state after them, so the
 * next pass colours only the lines added since (the grammars work line by line, so the result is the same). Without
 * it, a growing code block was coloured from its first line every pass. The last few are kept.
 */
interface Kept { language: Language; text: string; lines: Lines; state: GrammarState }
const kept: Kept[] = [];
const KEEP = 8;

/** Forgets the code kept for the next pass. */
export function forgetKept(): void {
  kept.length = 0;
}

const linesOf = (tokens: ThemedToken[][]): Lines => tokens.map(line => line.map(token => {
  const style = token.fontStyle ?? 0;
  return { text: token.content, role: roleOf(token.color), italic: style > 0 && (style & 1) !== 0, bold: style > 0 && (style & 2) !== 0 };
}));

export async function highlight(code: string, language: Language | null, limit = CHAT_LIMIT): Promise<Lines | null> {
  if (!language || !code || code.length > limit) return null;
  try {
    const shiki = await highlighter();
    await load(shiki, language);
    const options = (state?: GrammarState) => ({ lang: language, theme: 'quo', ...(state ? { grammarState: state } : {}) });
    // Code with Windows line ends is coloured whole: lines are cut at the line break alone below.
    if (code.includes('\r')) return linesOf(shiki.codeToTokens(code, options()).tokens);
    const cut = code.lastIndexOf('\n') + 1;
    const head = code.slice(0, cut);
    let base: Kept | undefined;
    for (const entry of kept) if (entry.language === language && head.startsWith(entry.text) && entry.text.length > (base?.text.length ?? -1)) base = entry;
    let lines = base?.lines ?? [];
    let state = base?.state;
    if (head.length > (base?.text.length ?? 0)) {
      const added = shiki.codeToTokens(head.slice(base?.text.length ?? 0, -1), options(state));
      lines = [...lines, ...linesOf(added.tokens)];
      state = added.grammarState;
      if (state && code.length <= CHAT_LIMIT) {
        kept.unshift({ language, text: head, lines, state });
        kept.length = Math.min(kept.length, KEEP);
      }
    }
    if (head && !state) return linesOf(shiki.codeToTokens(code, options()).tokens);
    // The last line, which may still be growing: coloured from the state the finished lines left.
    return [...lines, ...linesOf(shiki.codeToTokens(code.slice(cut), options(state)).tokens)];
  } catch {
    return null;
  }
}
