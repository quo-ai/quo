import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../../ui/Markdown';
import { embeddable, frameDocument, inScript } from '../frame';

// A diagram is drawn in a frame of its own, never in the app's page (diagram/frame.ts).
const colours = { ink: '#111', ink2: '#333', line: '#555', node: '#fff', nodeLine: '#777', group: '#eee', accent: '#33f' };
const page = (code: string, id = 'd1') => frameDocument({ id, code, library: 'globalThis.mermaid = {};', colours, textSize: 16 });

describe('the frame a diagram is drawn in', () => {
  it('allows itself no network at all, and only what it needs to draw', () => {
    const html = page('flowchart TD\n A-->B');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`);
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('tells Mermaid to clean labels, take no clicks and draw nothing for a diagram it can’t read', () => {
    const html = page('flowchart TD\n A-->B');
    expect(html).toContain('"securityLevel":"strict"');
    expect(html).toContain('"suppressErrorRendering":true');
    expect(html).toContain('"startOnLoad":false');
  });

  it('carries the diagram’s text and its id as data: nothing in them can close the script or start markup', () => {
    const hostile = 'flowchart TD\n A["</script><script>parent.postMessage({evil:1},\'*\')</script><!-- <script>"] --> B';
    const html = page(hostile, '</script><img src=x onerror=1>');
    expect(html.split('<script>').length - 1).toBe(2); // Mermaid's own, and the one that draws
    expect(html.split('</script>').length - 1).toBe(2);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<!--');
    expect(html).toContain('\\u003c/script>\\u003cscript>parent.postMessage');
    // And it reads back as exactly what was given.
    expect(JSON.parse(inScript(hostile))).toBe(hostile);
    expect(inScript('a\u2028b\u2029c')).toBe('"a\\u2028b\\u2029c"');
  });

  it('only takes a library that can sit inside a script tag, and the one the app ships can', () => {
    expect(embeddable('var a = 1;')).toBe(true);
    expect(embeddable('var a = "</script>";')).toBe(false);
    expect(embeddable('var a = "<SCRIPT>";')).toBe(false);
    const file = createRequire(import.meta.url).resolve('@mermaid-js/tiny/dist/mermaid.tiny.js');
    expect(embeddable(fs.readFileSync(file, 'utf8'))).toBe(true);
  });
});

describe('a diagram in a reply', () => {
  const reply = 'Here it is:\n\n```mermaid\nflowchart TD\n  A --> B\n```\n';
  const draw = (live: boolean) => renderToStaticMarkup(createElement(Markdown, { text: reply, live }));

  it('stays code while the reply is being written', () => {
    const html = draw(true);
    expect(html).toContain('<span>mermaid</span>');
    expect(html).not.toContain('Show code');
  });

  it('is drawn once the reply is whole, with its code a click away, and never as markup in the app’s own page', () => {
    const html = draw(false);
    expect(html).toContain('<span>diagram</span>');
    expect(html).toContain('Show code');
    // Until its frame is ready the code shows; the drawing itself only ever exists inside the frame.
    expect(html).toContain('<pre><code class="language-mermaid">flowchart TD');
    expect(html).not.toMatch(/foreignObject|aria-roledescription|<g /);
  });

  it('leaves other code alone, and a diagram that is empty or far too long stays code', () => {
    expect(renderToStaticMarkup(createElement(Markdown, { text: '```ts\nconst a = 1;\n```' }))).not.toContain('Show code');
    expect(renderToStaticMarkup(createElement(Markdown, { text: '```mermaid\n\n```' }))).not.toContain('Show code');
    expect(renderToStaticMarkup(createElement(Markdown, { text: `\`\`\`mermaid\nflowchart TD\n${'  A --> B\n'.repeat(3000)}\`\`\`` }))).not.toContain('Show code');
  });
});
