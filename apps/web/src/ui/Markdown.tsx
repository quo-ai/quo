import { Suspense, createContext, lazy, memo, isValidElement, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { PluggableList } from 'unified';
import { Check, Copy } from 'lucide-react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { codePanel, useFileExists } from '../agent/codePanel';
import { fileRefFromHref, parseFileRef, type FileRef } from '../agent/fileRefs';
import { CodeText } from '../code/CodeText';
import { useNear } from '../code/near';
import { languageOf } from '../code/languages';
import { hasMath, normalizeMath } from '../math/normalize';
import type { MathPlugins } from '../math/load';
import { useMath } from '../math/useMath';
import { NO_CHUNKS, chunksIn, rehypeFresh, syncFresh, useFresh, type Chunk } from './fresh';
import { blocksOf, splitBlocks, type Split } from './markdownBlocks';
import { MAX_DIAGRAM_CHARS } from '../diagram/frame';

// Mermaid's own file loads in the diagram's frame the first time a reply has a diagram (diagram/).
const Diagram = lazy(() => import('../diagram/Diagram'));
/** Whether the text being rendered is still being written: a diagram is drawn once its reply is whole. */
const Writing = createContext(false);

/**
 * Renders model output as markdown (GitHub-flavoured: tables, lists, code), with code coloured (code/) and maths drawn
 * by KaTeX (math/), each loaded the first time a reply needs it. Raw HTML in the text is not rendered, so model output
 * can't inject markup; links open in a new tab without access to this page.
 */

/** The plain text inside rendered children. */
export function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf((node as ReactElement<{ children?: ReactNode }>).props.children);
  return '';
}

/** A code block with its language, its colours and a copy button. A finished `mermaid` block is drawn as its diagram, with the code a click away. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const code = isValidElement(children) ? (children as ReactElement<{ className?: string; children?: ReactNode }>) : null;
  const language = /language-([\w+#.-]+)/.exec(code?.props.className ?? '')?.[1];
  const text = textOf(code?.props.children);
  const writing = useContext(Writing);
  const [asCode, setAsCode] = useState(false);
  const [failed, setFailed] = useState(false);
  const onFail = useCallback(() => setFailed(true), []);
  const drawable = language === 'mermaid' && !writing && text.trim().length > 0 && text.length <= MAX_DIAGRAM_CHARS && !failed;
  // Coloured once it comes near the screen (code/near.ts): a long chat doesn't colour all its code to open.
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text.replace(/\n$/, ''));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the text can still be selected.
    }
  }

  const source = <pre><code className={code?.props.className}><CodeText code={text.replace(/\n$/, '')} language={near ? languageOf(language) : null} /></code></pre>;
  return (
    <div className="code" ref={box}>
      <div className="code-head">
        <span>{drawable ? 'diagram' : failed ? 'mermaid (couldn’t be drawn)' : language ?? 'code'}</span>
        {drawable && <button type="button" className="code-copy" onClick={() => setAsCode(shown => !shown)} aria-pressed={asCode}>{asCode ? 'Show diagram' : 'Show code'}</button>}
        <button type="button" className="code-copy" onClick={() => void copy()} aria-label="Copy code">{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}</button>
      </div>
      {drawable && !asCode ? <Suspense fallback={source}><Diagram code={text} onFail={onFail} /></Suspense> : source}
    </div>
  );
}

/**
 * A path the agent named. It becomes a link to look inside the file only once the project confirms it is a real file there
 * (so "node.js" in a sentence stays text); until then, and for anything else, it is drawn as it would have been.
 */
function FileMention({ file, inline, children, fallback }: { file: FileRef; inline: boolean; children: ReactNode; fallback: ReactNode }) {
  const exists = useFileExists(file.path);
  if (!exists) return <>{fallback}</>;
  const open = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    codePanel.openFile(file.path, file.line);
  };
  return inline
    ? <code className="file-link" role="link" tabIndex={0} title="Look inside in the file panel" onClick={open} onKeyDown={event => event.key === 'Enter' && open(event)}>{children}</code>
    : <a className="file-link" href="#" title="Look inside in the file panel" onClick={open}>{children}</a>;
}

const components: Components = {
  a: ({ href, children }) => {
    const file = fileRefFromHref(href);
    const plain = <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    return file ? <FileMention file={file} inline={false} fallback={plain}>{children}</FileMention> : plain;
  },
  code: ({ className, children }) => {
    const text = textOf(children);
    const file = !className && !text.includes('\n') ? parseFileRef(text) : null;
    const plain = <code className={className}>{children}</code>;
    return file ? <FileMention file={file} inline fallback={plain}>{children}</FileMention> : plain;
  },
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
};

const PLUGINS: PluggableList = [remarkGfm];
const withMath = new WeakMap<MathPlugins, PluggableList>();
/** The remark plugins, the same list each time (markdownBlocks.ts keeps a parser per list). */
function remarkPlugins(math: MathPlugins | null): PluggableList {
  if (!math) return PLUGINS;
  let plugins = withMath.get(math);
  if (!plugins) withMath.set(math, (plugins = [remarkGfm, math.remark] as PluggableList));
  return plugins;
}

/** One block of a reply being written (markdownBlocks.ts): drawn again only when its text or its fresh words change. */
const Block = memo(function Block({ text, plugins, math, chunks, caret }: { text: string; plugins: PluggableList; math: MathPlugins | null; chunks: Chunk[]; caret: boolean }) {
  const rehype = [...(math ? [math.rehype] : []), ...(caret || chunks.length ? [rehypeFresh(chunks, caret)] : [])];
  return <ReactMarkdown remarkPlugins={plugins} rehypePlugins={rehype} components={components}>{text}</ReactMarkdown>;
});

/**
 * `live` while the reply is being written: its newest words dissolve in, and a caret follows them (fresh.ts). A reply
 * being written is drawn block by block, and only its last block is parsed and drawn again (markdownBlocks.ts); it stays
 * that way once finished, so nothing is drawn afresh when it ends. Other text is drawn whole.
 */
export const Markdown = memo(function Markdown({ text, muted = false, live = false }: { text: string; muted?: boolean; live?: boolean }) {
  const math = useMath(hasMath(text));
  const source = math ? normalizeMath(text) : text;
  const chunks = useFresh(source, live);
  const root = useRef<HTMLDivElement>(null);
  const split = useRef<Split | null>(null);
  useLayoutEffect(() => {
    if (live && root.current) syncFresh(root.current);
  });
  const plugins = remarkPlugins(math);
  let body: ReactNode;
  if (live || split.current) {
    split.current = splitBlocks(split.current, source, plugins);
    const blocks = blocksOf(split.current);
    body = blocks.map((block, i) => (
      <Block key={block.start} text={block.text} plugins={plugins} math={math} chunks={live ? chunksIn(chunks, block.start, block.start + block.text.length) : NO_CHUNKS} caret={live && i === blocks.length - 1} />
    ));
  } else {
    body = <ReactMarkdown remarkPlugins={plugins} rehypePlugins={math ? [math.rehype] : []} components={components}>{source}</ReactMarkdown>;
  }
  return (
    <div ref={root} className={muted ? 'md muted' : 'md'}>
      <Writing.Provider value={live}>{body}</Writing.Provider>
    </div>
  );
});
