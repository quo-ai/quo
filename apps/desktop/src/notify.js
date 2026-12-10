'use strict';

const { Notification, app, ipcMain } = require('electron');
const { trusted } = require('./trust');

/**
 * A system notification when a reply is ready, couldn't be finished, or the model has a question, and Quo is not the
 * window in front: a long Code mode run is usually left to work. The page says what happened and in which chat; the
 * words are Quo's own, and the chat's name is shown as one plain line. Nothing is shown while Quo has the keyboard, and
 * at most one every few seconds. A click brings Quo forward. It is a setting in the page (Settings → General): turned
 * off, the page never asks. Nothing leaves the computer: the system draws it.
 */

const KINDS = { done: 'Reply ready', failed: 'A reply couldn’t be finished', question: 'Quo has a question for you' };
// Windows shows a notification under the app's own name only when the running app carries the id its Start menu shortcut
// was installed with: electron-builder.yml's appId (a test compares them).
const APP_ID = 'com.quo.desktop';
const GAP_MS = 3000;
const NAME_CHARS = 80;

/** The chat's name as one plain line, cut short. */
const plain = value => (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_CHARS);

/** What to show for a request from the page, or null when it asks for nothing Quo says. */
function announcement(payload) {
  const title = payload && typeof payload === 'object' && Object.hasOwn(KINDS, payload.kind) ? KINDS[payload.kind] : null;
  if (!title) return null;
  const chat = plain(payload.chat);
  return { title, body: chat || 'Quo' };
}

/**
 * Decides and shows: `focused` says whether Quo is in front, `show` puts the notification up and calls `onClick` when
 * it is clicked, `attention` marks the window in the taskbar or dock.
 */
function createNotifier({ focused, show, attention = () => {}, now = Date.now }) {
  let last = -Infinity;
  return payload => {
    const what = announcement(payload);
    if (!what || focused() || now() - last < GAP_MS) return false;
    last = now();
    attention();
    show(what);
    return true;
  };
}

function setupNotifications({ getWindow, focus }) {
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
  const notify = createNotifier({
    focused: () => Boolean(getWindow()?.isFocused()),
    attention: () => {
      const window = getWindow();
      if (!window || window.isDestroyed()) return;
      if (process.platform === 'darwin') app.dock?.bounce('informational');
      else {
        // The taskbar button asks for attention until Quo is looked at.
        window.flashFrame(true);
        window.once('focus', () => window.flashFrame(false));
      }
    },
    show: ({ title, body }) => {
      if (!Notification.isSupported()) return;
      const notification = new Notification({ title, body, silent: false });
      notification.on('click', focus);
      notification.show();
    },
  });
  ipcMain.handle('notify:reply', (event, payload) => {
    if (!trusted(event)) return { error: { code: 'untrusted', message: 'Not allowed.' } };
    return { shown: notify(payload) };
  });
}

module.exports = { setupNotifications, createNotifier, announcement, GAP_MS, APP_ID };
