import { unified, type PluggableList, type Processor } from 'unified';
import remarkParse from 'remark-parse';
import type { Root, RootContent } from 'mdast';

/**
 * A reply as its top-level Markdown blocks (paragraphs, lists, tables, code, headings, quotes). A reply is written by
 * adding text at its end, and once a block is followed by another, nothing added later can change it: so a reply being
 * written is parsed again only from where its last block starts, and only that block is drawn again (Markdown.tsx).
 * Parsing and drawing the whole reply on every update made the work grow with its length (measured in the browser: the
 * page busy 33% at 2,800 characters and 57% at 11,000, with Markdown parsing the largest part).
 *
 * Link definitions and footnotes tie blocks together (a definition at the end changes a link at the start), so text
 * that has one is drawn whole.
 */

export interface Block {
  /** Where the block starts in the text. */
  start: number;
  text: string;
}

export interface Split {
  source: string;
  plugins: PluggableList;
  /** Blocks that can no longer change. */
  done: Block[];
  /** Where the last block, which can still change, starts. */
  tail: number;
  /** Drawn as one: the text has a link definition or a footnote. */
  whole: boolean;
}

const parsers = new WeakMap<PluggableList, Processor<Root>>();

function parser(plugins: PluggableList): Processor<Root> {
  let processor = parsers.get(plugins);
  if (!processor) {
    processor = unified().use(remarkParse).use(plugins).freeze() as unknown as Processor<Root>;
    parsers.set(plugins, processor);
  }
  return processor;
}

/** Whether a tree has something that joins blocks: a link definition or a footnote (at any depth). */
function joined(nodes: readonly RootContent[]): boolean {
  return nodes.some(node => node.type === 'definition' || node.type === 'footnoteDefinition' || node.type === 'footnoteReference' || ('children' in node && joined(node.children as RootContent[])));
}

/**
 * The text's blocks after it became `source`, from the previous split when the text was only added to (with the same
 * plugins): only the part from the last block on is parsed. Anything else (text rewritten, other plugins) starts again.
 */
export function splitBlocks(previous: Split | null, source: string, plugins: PluggableList): Split {
  const kept = previous && previous.plugins === plugins && source.startsWith(previous.source) ? previous : null;
  if (kept?.whole) return { ...kept, source };
  const done = kept?.done ?? [];
  const tail = kept?.tail ?? 0;
  const tree = parser(plugins).parse(source.slice(tail));
  if (joined(tree.children)) return { source, plugins, done: [], tail: 0, whole: true };
  const starts = tree.children.map(node => node.position?.start.offset).filter((offset): offset is number => offset !== undefined);
  if (starts.length < 2) return { source, plugins, done, tail, whole: false };
  const finished = [...done];
  for (let i = 0; i < starts.length - 1; i++) {
    const from = tail + (i === 0 ? 0 : starts[i]);
    finished.push({ start: from, text: source.slice(from, tail + starts[i + 1]) });
  }
  return { source, plugins, done: finished, tail: tail + starts[starts.length - 1], whole: false };
}

/** The blocks to draw. Space after the last finished block goes with it, so the caret stays after its last word. */
export function blocksOf(split: Split): Block[] {
  if (split.whole) return [{ start: 0, text: split.source }];
  const last: Block = { start: split.tail, text: split.source.slice(split.tail) };
  if (!last.text.trim() && split.done.length) {
    const before = split.done[split.done.length - 1];
    return [...split.done.slice(0, -1), { start: before.start, text: before.text + last.text }];
  }
  return [...split.done, last];
}
