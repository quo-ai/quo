import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { PluggableList } from 'unified';
import { describe, expect, it } from 'vitest';
import { blocksOf, splitBlocks, type Split } from '../markdownBlocks';
import { NO_CHUNKS, chunksIn } from '../fresh';
import { Markdown } from '../Markdown';

const GFM: PluggableList = [remarkGfm];
const MATH: PluggableList = [remarkGfm, [remarkMath, { singleDollarTextMath: true }]];

// Space between one block and the next is the only difference allowed: the page collapses it (raw HTML, which is shown
// as text, gets the line break before it when drawn whole).
const BLOCK_END = /(<\/(?:p|h[1-6]|ul|ol|table|pre|blockquote|div)>|<hr\/>)\s+/g;
const BLOCK_START = /\s+(<(?:p|h[1-6]|ul|ol|table|pre|blockquote|div|hr)\b)/g;
const tidy = (markup: string) => markup.replace(/>\s+</g, '><').replace(BLOCK_END, '$1').replace(BLOCK_START, '$1').trim();
const html = (text: string, plugins: PluggableList) => tidy(renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: plugins }, text)));
const byBlocks = (split: Split) => tidy(blocksOf(split).map(block => html(block.text, split.plugins)).join(''));

/** Writes `text` a few characters at a time, as a reply arrives, and checks each step against drawing it whole. */
function stream(text: string, plugins: PluggableList, step = 3): Split {
  let split: Split | null = null;
  for (let end = step; ; end = Math.min(text.length, end + step)) {
    const prefix = text.slice(0, end);
    split = splitBlocks(split, prefix, plugins);
    expect(split.done.map(block => block.text).join('') + prefix.slice(split.tail), `blocks cover the text at ${end}`).toBe(split.whole ? split.done.map(b => b.text).join('') + prefix : prefix);
    expect(byBlocks(split), `drawn the same at ${end}: ${JSON.stringify(prefix.slice(-40))}`).toBe(html(prefix, plugins));
    if (end === text.length) return split;
  }
}

const DOCUMENTS: Record<string, string> = {
  paragraphs: 'First paragraph with **bold** and `code`.\n\nSecond one, longer, that goes on for a while.\nWith a second line.\n\nThird.',
  headings: '# Title\n\nSome text\n===\n\nMore text\n---\n\nAfter a setext heading.\n\n## Two\nText right after.',
  lists: '- one\n- two\n  - nested\n  - nested two\n- three\n\n3. third\n4. fourth\n\n   continued in the item\n5. fifth\n\nAfter the list.\n\n- tight\n- list\nlazy line\n\n* other marker',
  table: '| Setting | Default |\n| --- | --- |\n| threads | 4 |\n| batch | 512 |\n\nAfter the table.\n\n| a |\n| - |\nrow without pipes\n\nEnd.',
  code: 'Before.\n\n```js\nconst a = 1;\n\n\nconst b = 2;\n```\n\nBetween.\n\n    indented code\n\n    more of it\n\nAfter.\n\n~~~\nunclosed fence\n\nstill code',
  quotes: '> quoted\nlazy continuation\n\n> second quote\n>\n> - list inside\n\nOutside.\n\n***\n\nAfter a rule.\n---\nSetext after rule?',
  html: 'Text\n<div>\nraw html\n</div>\n\nAfter html.\n\n<!-- comment -->\n\nEnd.',
};

describe('a reply drawn block by block', () => {
  for (const [name, text] of Object.entries(DOCUMENTS)) {
    it(`draws the same as drawn whole, at every step of writing: ${name}`, () => {
      for (const step of [1, 4, 13]) stream(text, GFM, step);
    });
  }

  it('draws maths blocks the same, blank lines inside them included', () => {
    stream('Before $x^2$ inline.\n\n$$\na = b\n\nc = d\n$$\n\nAfter the formula.', MATH, 2);
  });

  it('parses only from the last block on: finished blocks stay as they were', () => {
    const split = stream(DOCUMENTS.paragraphs, GFM, 5);
    expect(split.whole).toBe(false);
    expect(split.done.map(block => block.text)).toEqual(['First paragraph with **bold** and `code`.\n\n', 'Second one, longer, that goes on for a while.\nWith a second line.\n\n']);
    expect(split.tail).toBe(DOCUMENTS.paragraphs.indexOf('Third.'));
    const next = splitBlocks(split, `${DOCUMENTS.paragraphs} And more.`, GFM);
    expect(next.done[0]).toBe(split.done[0]); // the same block, not parsed again
  });

  it('starts again when the text is rewritten rather than added to, or the plugins change', () => {
    const split = stream(DOCUMENTS.paragraphs, GFM);
    const rewritten = splitBlocks(split, 'Something else entirely.\n\nNew.', GFM);
    expect(blocksOf(rewritten).map(block => block.text)).toEqual(['Something else entirely.\n\n', 'New.']);
    expect(splitBlocks(split, DOCUMENTS.paragraphs, MATH).plugins).toBe(MATH);
  });

  it('draws text with link definitions or footnotes whole, since they join blocks', () => {
    for (const text of ['See [the docs][docs].\n\nMore.\n\n[docs]: https://example.com', 'A claim.[^1]\n\nMore.\n\n[^1]: The source.']) {
      const split = stream(text, GFM, 2);
      expect(split.whole).toBe(true);
      expect(blocksOf(split)).toEqual([{ start: 0, text }]);
    }
  });

  it('keeps space after the last finished block with that block, so the caret stays after its last word', () => {
    const split = splitBlocks(null, 'One.\n\nTwo.\n\n', GFM);
    expect(blocksOf(split).map(block => block.text)).toEqual(['One.\n\n', 'Two.\n\n']);
    const caret = renderToStaticMarkup(createElement(Markdown, { text: 'One.\n\nTwo.\n\n', live: true })).replace(/<span class="fresh" data-at="[\d.]+">([^<]*)<\/span>/g, '$1');
    expect(caret.match(/class="caret"/g)).toHaveLength(1);
    expect(caret).toContain('Two.<span class="caret" aria-hidden="true"></span>');
  });
});

describe('the newest words of a block', () => {
  it('are the chunks that touch it, counted from where it starts', () => {
    const chunks = [{ offset: 2, at: 1 }, { offset: 12, at: 2 }, { offset: 30, at: 3 }];
    expect(chunksIn(chunks, 10, 20)).toEqual([{ offset: 0, at: 1 }, { offset: 2, at: 2 }]);
    expect(chunksIn(chunks, 30, 40)).toEqual([{ offset: 0, at: 3 }]);
  });

  it('are the same empty list for a block whose words have all arrived, so it is not drawn again', () => {
    expect(chunksIn([{ offset: 50, at: 1 }], 0, 40)).toBe(NO_CHUNKS);
    expect(chunksIn([], 0, 40)).toBe(NO_CHUNKS);
  });
});
