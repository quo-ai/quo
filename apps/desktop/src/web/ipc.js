'use strict';

const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { AgentError } = require('../agent/safety');
const { trusted } = require('../trust');
const { WebConfig } = require('./config');
const { WebError } = require('./errors');
const { renderPage } = require('./render');
const { BACKENDS } = require('./search');
const { WebService } = require('./service');
const { AllowedSites } = require('./sites');
const { askInApp } = require('../approval/window');

/**
 * Connects the web app to web search and page reading, from the app's own pages only. A search key can be saved or
 * cleared but never read back (it lives in the same encrypted store as the provider keys). The service decides which
 * addresses may be opened (sessions.js); this only passes requests in and answers out.
 */

/** What the person is told before models may open any address (web:open-any). */
const OPEN_ANY_DIALOG = {
  type: 'warning',
  title: 'Quo',
  message: 'Let models open any public web address?',
  detail: 'Models can then read any public page, not only ones a search found, you wrote, or a page they read links to.\n\nA page can hold instructions written for the model. With this on, a model that follows them could send parts of your chat or your files to a website, inside an address it opens.\n\nQuo still opens only public addresses, sends no cookies or logins, and refuses addresses with keys or passwords in them. You can turn it off at any time.',
  buttons: ['Open any address', 'Keep the limit'],
  defaultId: 1, // Enter keeps the limit.
  cancelId: 1,
  noLink: true,
};

const COMPACT_CHARS = 5000;
const FULL_CHARS = 14_000;

/**
 * Asks whether a chat may open a page on a site nobody found an address for (service.js): Quo's approval window, or the
 * plain system dialog when it can't be shown. Never the page.
 */
async function askAboutSite(window, { url, site }) {
  const request = { kind: 'web', title: `Open a page on ${site}?`, project: '', detail: url, view: { kind: 'web', url, site }, rememberLabel: `Allow ${site}` };
  let answer;
  try {
    answer = await askInApp(window, request);
  } catch {
    const result = await dialog.showMessageBox(window ?? undefined, {
      type: 'question',
      title: 'Quo',
      message: request.title,
      detail: `${url.slice(0, 2000)}\n\nNo search found this address, you didn’t write it, and no page Quo read links to it. Everything in it goes to the site.`,
      buttons: ['Open once', 'Allow this site', 'Don’t open'],
      defaultId: 2, // Enter means no.
      cancelId: 2,
      noLink: true,
    }).catch(() => ({ response: 2 }));
    answer = ['once', 'session', 'deny'][result.response] ?? 'deny';
  }
  return answer === 'session' ? 'site' : answer === 'once' ? 'once' : 'deny';
}

function setupWeb({ keys }) {
  const config = new WebConfig(path.join(app.getPath('userData'), 'web-search.json'));
  // Sites the person allowed in the approval window: main adds them; the page may only list them and take them off.
  const sites = new AllowedSites(path.join(app.getPath('userData'), 'web-sites.json'));
  const service = new WebService({ keys, config, sites, render: renderPage });

  const handle = (channel, task) =>
    ipcMain.handle(channel, async (event, payload) => {
      if (!trusted(event)) return { error: { code: 'untrusted', message: 'Not allowed.' } };
      try {
        return { ok: await task(payload ?? {}, event) };
      } catch (error) {
        if (error instanceof AgentError) return { error: { code: error.code, message: error.message } };
        console.warn(`[${channel}]`, error?.message);
        return { error: { code: 'failed', message: 'Something went wrong.' } };
      }
    });

  const keyed = backend => {
    if (!BACKENDS[backend]?.needsKey) throw new WebError('bad_args', 'That search service doesn’t use a key.');
    return `web:${backend}`;
  };

  handle('web:state', () => service.state());
  // Any public address, or only found ones (sessions.js). Back to found ones at once; any address only after the person
  // agrees in a window the page can't draw or click.
  ipcMain.handle('web:open-any', async (event, payload) => {
    if (!trusted(event)) return { error: { code: 'untrusted', message: 'Not allowed.' } };
    try {
      if (payload?.on === true) {
        const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
        const choice = await dialog.showMessageBox(window, OPEN_ANY_DIALOG).catch(() => ({ response: 1 }));
        if (choice.response !== 0) return { ok: await service.state() };
      }
      await config.setOpenAny(payload?.on === true);
      return { ok: await service.state() };
    } catch (error) {
      console.warn('[web:open-any]', error?.message);
      return { error: { code: 'failed', message: 'Something went wrong.' } };
    }
  });
  handle('web:configure', async patch => {
    await config.set({ backend: patch.backend, searxngUrl: patch.searxngUrl });
    return service.state();
  });
  handle('web:set-key', async ({ backend, key }) => {
    await keys.set(keyed(backend), key);
    return service.state();
  });
  handle('web:clear-key', async ({ backend }) => {
    await keys.clear(keyed(backend));
    return service.state();
  });
  // Addresses the user wrote in a message: the model may open those, as written.
  handle('web:allow', ({ sessionId, urls }) => {
    service.sessions.allow(sessionId, (Array.isArray(urls) ? urls : []).slice(0, 20).filter(url => typeof url === 'string' && /^https?:\/\//i.test(url) && url.length < 2000));
  });
  handle('web:search', ({ sessionId, query, count, compact }) => service.search(sessionId, query, { count, maxChars: compact ? COMPACT_CHARS : FULL_CHARS }));
  handle('web:read', ({ sessionId, url, compact }, event) => service.read(sessionId, url, { maxChars: compact ? COMPACT_CHARS : FULL_CHARS, approve: about => askAboutSite(BrowserWindow.fromWebContents(event.sender) ?? undefined, about) }));
  handle('web:sites', () => sites.list());
  handle('web:forget-site', ({ site }) => {
    sites.remove(typeof site === 'string' ? site : undefined);
    return sites.list();
  });
  return service;
}

module.exports = { setupWeb };
