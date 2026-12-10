'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, dialog, nativeTheme, session, shell, systemPreferences } = require('electron');
const { APP_HOST, APP_URL, API_ORIGIN, registerScheme, handleAppProtocol, setEngineTarget } = require('./protocol');
const { setupAgent } = require('./agent/ipc');
const { setupToolServers } = require('./mcp/ipc');
const { setupClaude } = require('./claude/ipc');
const { setupProviders } = require('./providers/ipc');
const { setupWeb } = require('./web/ipc');
const { engineAvailable, engineDirectory, setupEngine } = require('./engine/ipc');
const { setupImages } = require('./images/ipc');
const { CustomImageModels } = require('./images/custom');
const { setupLocalApi } = require('./server/ipc');
const { MIN_SIZE, loadWindowState, trackWindowState } = require('./windowState');
const { buildMenu } = require('./menu');
const { initAutoUpdates, setupUpdates } = require('./updater');
const { runSmoke } = require('./smoke');
const { windowIcon } = require('./appIcon');
const { loadTheme, setupTheme, windowBackground } = require('./theme');
const { setupLinks } = require('./links');
const { setupNotifications } = require('./notify');
const { claudeAgentOffered } = require('./claude/release');
const { movedEnv, removeOtherCopies, runningCopy, stableCopy, relaunchFile, takeRelaunch, RELAUNCH_ENV } = require('./appimage');

const isSmoke = process.argv.includes('--smoke') || process.env.QUO_SMOKE === '1';

// Bundled by electron-builder (extraResources) when packaged; ../web/dist in dev.
const webRoot = app.isPackaged
  ? path.join(process.resourcesPath, 'web')
  : path.resolve(process.env.QUO_WEB_DIR || path.join(__dirname, '../../web/dist'));

// App pages that only work on the hosted site, opened there instead. None today: checkout is
// Stripe's own page, a web address the app opens in the browser.
const HOSTED_PAGES = [];
const EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:'];

// No Chromium switches needed: WebGPU (Metal / D3D12 / Vulkan) and JSPI are on
// by default in Electron 44. See README "WebGPU" before adding any.
registerScheme();
app.userAgentFallback = `${app.userAgentFallback} QuoDesktop/${app.getVersion()}`;
// Separate profiles, so dev builds and the smoke test run next to an installed
// Quo without sharing its data (or its single-instance lock).
if (process.env.QUO_PROFILE_DIR) {
  app.setPath('userData', path.resolve(process.env.QUO_PROFILE_DIR));
} else if (isSmoke) {
  const profile = path.join(os.tmpdir(), 'quo-smoke-profile');
  fs.rmSync(profile, { recursive: true, force: true });
  app.setPath('userData', profile);
} else if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'Quo Dev'));
}

let mainWindow = null;
// Whether this build includes the native llama.cpp engine (see engine.lock.json), and the image engine beside it.
let hasEngine = false;
let hasImages = false;

function createWindow({ hidden = false } = {}) {
  const state = loadWindowState();
  const icon = windowIcon({ packaged: app.isPackaged });
  const win = new BrowserWindow({
    ...state.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: 'Quo',
    ...(icon ? { icon } : {}),
    backgroundColor: windowBackground(),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: [`--quo-version=${app.getVersion()}`, ...(hasEngine ? ['--quo-engine=1'] : []), ...(hasImages ? ['--quo-images=1'] : []), ...(claudeAgentOffered(app.isPackaged) ? ['--quo-claude=1'] : [])],
    },
  });
  if (!hidden) {
    trackWindowState(win);
    win.once('ready-to-show', () => {
      if (state.maximized) win.maximize();
      win.show();
    });
  }
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.loadURL(APP_URL);
  mainWindow = win;
  return win;
}

/** Where a link should open outside the app, or null if it shouldn't. */
function externalUrl(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol === 'app:') {
    return url.host === APP_HOST && HOSTED_PAGES.includes(url.pathname) ? new URL(url.pathname + url.search, API_ORIGIN).href : null;
  }
  return EXTERNAL_PROTOCOLS.includes(url.protocol) ? url.href : null;
}

function isInAppUrl(href) {
  try {
    const url = new URL(href);
    return url.protocol === 'app:' && url.host === APP_HOST && !HOSTED_PAGES.includes(url.pathname);
  } catch {
    return false;
  }
}

function openExternal(href) {
  const url = externalUrl(href);
  if (url) shell.openExternal(url).catch(error => console.warn('[open]', error.message));
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', event => {
    if (isInAppUrl(event.url)) return;
    event.preventDefault();
    openExternal(event.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
});

function focusMainWindow() {
  if (!mainWindow) return createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Only what the app uses: the microphone (voice input, audio only), writing to
// the clipboard and fullscreen. Everything else is refused.
const PERMISSIONS = new Set(['media', 'clipboard-sanitized-write', 'fullscreen']);
const isAppOrigin = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'app:' && url.host === APP_HOST;
  } catch {
    return false;
  }
};

function restrictPermissions(ses) {
  ses.setPermissionCheckHandler((_contents, permission, origin) => PERMISSIONS.has(permission) && isAppOrigin(origin));
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const allowed = PERMISSIONS.has(permission) && isAppOrigin(details.requestingUrl ?? contents.getURL());
    if (!allowed || permission !== 'media') return callback(allowed);
    if (details.mediaTypes?.some(type => type !== 'audio')) return callback(false);
    // macOS asks the user itself the first time; Windows and Linux just allow it.
    if (process.platform !== 'darwin') return callback(true);
    systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false));
  });
}

function start() {
  if (!fs.existsSync(path.join(webRoot, 'index.html'))) {
    console.error(`[quo] Web app not found at ${webRoot}. Run "npm run build:web" first.`);
  }
  handleAppProtocol(session.defaultSession, webRoot);
  restrictPermissions(session.defaultSession);
  loadTheme();
  const matchWindow = () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(windowBackground()); };
  setupTheme(matchWindow);
  nativeTheme.on('updated', matchWindow);
  const { keys } = setupProviders();
  // Tool servers (MCP) the person added in mcp.json: off until turned on in a native dialog (mcp/).
  setupAgent({ web: setupWeb({ keys }), mcp: setupToolServers() });
  setupUpdates();
  // A system notification when a reply is ready and Quo isn't in front (notify.js).
  setupNotifications({ getWindow: () => mainWindow, focus: focusMainWindow });
  // Offered while claude/release.js says so (Anthropic's terms for running Claude Code in another product).
  if (claudeAgentOffered(app.isPackaged)) setupClaude();
  hasEngine = engineAvailable();
  if (hasEngine) {
    const { engine, store } = setupEngine();
    // A server other apps on this computer can use, off unless the person turned it on (server/localApi.js).
    setupLocalApi({ settingsFile: path.join(app.getPath('userData'), 'local-api.json'), engine });
    // Images made on this computer (images/): only with the engine, from models it downloaded.
    hasImages = setupImages({
      store,
      engineDirectory: engineDirectory(),
      stopChat: () => engine.unload('images'),
      custom: new CustomImageModels({ listFile: path.join(app.getPath('userData'), 'custom-image-models.json'), store }),
      pickFile: async sender => {
        const window = BrowserWindow.fromWebContents(sender) ?? undefined;
        const result = await dialog.showOpenDialog(window, { title: 'Choose an image model file', properties: ['openFile'], filters: [{ name: 'Image models', extensions: ['safetensors', 'gguf'] }] });
        return result.canceled ? null : result.filePaths[0] ?? null;
      },
    }).available;
    setEngineTarget(() => engine.target(), { started: () => engine.requestStarted(), ended: () => engine.requestEnded() });
  } else {
    console.warn('[quo] The native engine is missing; using the in-browser engine. Run "npm run fetch:engine".');
  }
  if (isSmoke) {
    links.start({ enabled: hasEngine, register: false }); // a quo:// link given to the smoke test opens like a real one
    return runSmoke(createWindow, webRoot);
  }

  buildMenu();
  createWindow();
  links.start({ enabled: hasEngine });
  void initAutoUpdates();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

let links = null;
// An AppImage run without FUSE runs Quo from its own copy of its files, which another launch's runtime can't delete
// (appimage.js). This launch starts the copy and waits for it, rather than exiting: where a sandbox or container ends
// with its first process (bubblewrap's own PID namespace, say), an exited launch would take the copy with it.
const moved = !isSmoke && process.platform === 'linux' && process.env.APPIMAGE ? stableCopy() : null;
if (moved) {
  // It also starts the new version after an update, for the same reason (appimage.js: relaunchFile).
  const relaunch = relaunchFile();
  let current = null;
  const run = (command, args, env, afterwards) => {
    current = require('node:child_process').spawn(command, args, { env, stdio: 'inherit' });
    current.on('exit', (code, signal) => {
      const next = afterwards ? takeRelaunch(relaunch) : null;
      // The new version starts with this launch's switches (--no-sandbox, --ozone-platform=…), as Electron's own relaunch
      // would, but not what it was opened with (a quo:// link is not opened twice).
      if (next) run(next, process.argv.slice(1).filter(arg => arg.startsWith('--')), process.env, false);
      else app.exit(code ?? (signal ? 1 : 0));
    });
    current.on('error', error => {
      console.error('[appimage]', error.message);
      if (afterwards) takeRelaunch(relaunch);
      app.exit(1);
    });
  };
  run(moved.execPath, process.argv.slice(1), { ...movedEnv(process.env, moved.root, moved.copy), ...(relaunch ? { [RELAUNCH_ENV]: relaunch } : {}) }, Boolean(relaunch));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => current?.kill(signal));
} else if (!isSmoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Copies of other versions are no longer in use (this Quo holds the lock); this one's goes when Quo quits.
  const copy = runningCopy();
  if (copy) {
    try {
      removeOtherCopies();
    } catch (error) {
      console.warn('[appimage]', error.message);
    }
    app.on('will-quit', () => fs.rmSync(copy, { recursive: true, force: true }));
  }
  // quo:// links (Hugging Face's "Use this model"): links.js.
  links = setupLinks({ getWindow: () => mainWindow, focus: focusMainWindow });
  app.on('second-instance', (_event, argv) => {
    focusMainWindow();
    links.fromArgs(argv);
  });
  app.on('window-all-closed', () => {
    // macOS apps stay running with no windows open.
    if (process.platform !== 'darwin') app.quit();
  });
  app.whenReady().then(start);
}
