/**
 * The page a diagram is drawn in. Mermaid turns the model's text into SVG and HTML, and the app's page can talk to the
 * desktop app, so a diagram is never drawn in that page: it is drawn in a frame with `sandbox="allow-scripts"` and no
 * `allow-same-origin`, which gives it an origin of its own. Whatever a diagram's text manages to make there has no way
 * to the app, the chats or the desktop app's calls; all the app takes back is how tall the drawing is.
 *
 * Mermaid itself is the app's own copy (never a CDN): its "tiny" build is one file. The app reads it as text and writes
 * it into the frame's document, because a frame with an origin of its own may not load the app's files (the app is
 * served cross-origin isolated). So the frame needs no network at all, and its content policy allows none: whatever
 * ran in it could send nothing anywhere.
 */

/** The colours a diagram is drawn in: the appearance's own roles, read from the page (styles/appearances.ts). */
export interface DiagramColours {
  ink: string;
  ink2: string;
  line: string;
  node: string;
  nodeLine: string;
  group: string;
  accent: string;
}

/** Text that is safe inside a `<script>`: JSON, with every `<` written as an escape so nothing can close the tag. */
export const inScript = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Longest diagram source drawn: past it, the code is shown instead. */
export const MAX_DIAGRAM_CHARS = 20_000;
/** The tallest a diagram's frame gets, in pixels: a taller one scrolls inside it. */
export const MAX_DIAGRAM_HEIGHT = 900;

/** Whether Mermaid's file can be written inside a script tag as it is: it must hold nothing that opens or closes one. */
export const embeddable = (library: string): boolean => !/<\/?script/i.test(library);

/**
 * The frame's document. `id` comes back with every message it posts, so the app knows which frame is speaking.
 * `library` is the text of Mermaid's file (checked with `embeddable`).
 */
export function frameDocument({ id, code, library, colours, textSize, scheme = 'light' }: { id: string; code: string; library: string; colours: DiagramColours; textSize: number; /** The page's own, so the frame stays see-through: a frame whose scheme differs is given a solid backdrop. */ scheme?: 'light' | 'dark' }): string {
  const variables = {
    background: 'transparent',
    primaryColor: colours.node,
    primaryTextColor: colours.ink,
    primaryBorderColor: colours.nodeLine,
    secondaryColor: colours.group,
    secondaryTextColor: colours.ink,
    secondaryBorderColor: colours.nodeLine,
    tertiaryColor: colours.group,
    tertiaryTextColor: colours.ink,
    tertiaryBorderColor: colours.nodeLine,
    lineColor: colours.line,
    textColor: colours.ink,
    mainBkg: colours.node,
    nodeBorder: colours.nodeLine,
    clusterBkg: colours.group,
    clusterBorder: colours.nodeLine,
    edgeLabelBackground: colours.group,
    titleColor: colours.ink,
    actorBkg: colours.node,
    actorBorder: colours.nodeLine,
    actorTextColor: colours.ink,
    signalColor: colours.line,
    signalTextColor: colours.ink,
    labelBoxBkgColor: colours.group,
    labelBoxBorderColor: colours.nodeLine,
    labelTextColor: colours.ink,
    loopTextColor: colours.ink2,
    noteBkgColor: colours.group,
    noteBorderColor: colours.nodeLine,
    noteTextColor: colours.ink,
    activationBkgColor: colours.group,
    activationBorderColor: colours.accent,
    fontSize: `${textSize}px`,
  };
  // Strict: Mermaid cleans the labels and takes no clicks. A diagram it can't read draws nothing (the app shows its code).
  const config = { startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base', themeVariables: variables, fontFamily: 'system-ui, sans-serif' };
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>html{color-scheme:${scheme === 'dark' ? 'dark' : 'light'}}html,body{margin:0;background:transparent;color:${colours.ink};font:${textSize}px system-ui,sans-serif}body{display:flex;justify-content:center;overflow-x:hidden}#out{max-width:100%}svg{max-width:100%;height:auto;display:block}</style>
</head><body><div id="out"></div>
<script>${library}</script>
<script>
(async () => {
  const say = message => parent.postMessage({ quoDiagram: ${inScript(id)}, ...message }, '*');
  try {
    mermaid.initialize(${inScript(config)});
    const code = ${inScript(code)};
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    // Mermaid measures its labels on the page. Drawn before the frame has been laid out, they measure as nothing and
    // the drawing comes out with broken positions: so it is drawn again, a few times, until it has none.
    let svg = '';
    for (let tries = 0; tries < 8; tries++) {
      await wait(tries ? 250 : 30);
      svg = (await mermaid.render('diagram' + tries, code)).svg;
      if (!/NaN|undefined/.test(svg)) break;
    }
    if (/NaN|undefined/.test(svg)) throw new Error('not laid out');
    const out = document.getElementById('out');
    out.innerHTML = svg;
    const size = () => say({ ok: true, height: Math.ceil(out.getBoundingClientRect().height) });
    size();
    new ResizeObserver(size).observe(out);
  } catch (error) {
    say({ ok: false });
  }
})();
</script></body></html>`;
}
