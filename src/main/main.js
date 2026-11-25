/*
 * App lifecycle. Wires store + poller + windows + IPC together (design 2.5/2.12).
 *
 * - startup fetch guard (typeof fetch)
 * - single poller in main; both windows are passive subscribers
 * - auto-connect to the persisted host on launch (first-paint order-independent
 *   thanks to the cached-snapshot + replay-on-subscribe design)
 */
'use strict';

const path = require('node:path');
const { app, BrowserWindow, screen, ipcMain, globalShortcut, Menu, shell, dialog } = require('electron');

const { createStore } = require('./store.js');
const { migrateLegacySettings } = require('./migrate.js');
const { createPoller } = require('./poller.js');
const { createWindowManager } = require('./windows.js');
const { registerIpc, CHANNELS } = require('./ipc.js');
const companion = require('./companion.js');
const { createHelpWindowManager } = require('./help-window.js');
const { createLifecycle } = require('./lifecycle.js');
const { buildMenuTemplate } = require('./menu.js');

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const PRELOAD_DIR = path.join(__dirname, '..', 'preload');

let store = null;
let poller = null;
let windowManager = null;
let lifecycle = null;

function pushTo(getWindow, channel, payload) {
  const win = getWindow();
  if (win && !win.isDestroyed() && win.webContents) {
    win.webContents.send(channel, payload);
  }
}

function wireRendererPushes() {
  // Dashboard gets the full snapshot + cards array (joins at render).
  // Output gets the main-built tile subset.
  poller.subscribe((snapshot) => {
    const dash = windowManager.getDashboardWindow();
    if (dash && !dash.isDestroyed()) {
      dash.webContents.send(CHANNELS.DATA, {
        snapshot,
        cards: store.getCards()
      });
    }
    const out = windowManager.getOutputWindow();
    if (out && !out.isDestroyed()) {
      out.webContents.send(CHANNELS.DATA, {
        outputSelection: store.getOutputSelection(),
        snapshotSubset: poller.buildSnapshotSubset(
          store.getOutputSelection(),
          store.getCards()
        )
      });
    }
  });

  poller.subscribeStatus((status) => {
    pushTo(() => windowManager.getDashboardWindow(), CHANNELS.CONNECTION_STATUS, status);
    pushTo(() => windowManager.getOutputWindow(), CHANNELS.CONNECTION_STATUS, status);
  });
}

function bootstrap() {
  // Startup fetch guard (design 2.7).
  if (typeof companion.resolveFetch() !== 'function') {
    console.error(
      '[main] No fetch implementation available (global fetch missing and ' +
        'undici not installed). Companion polling will not work on this runtime.'
    );
  }

  // Copy settings from the pre-0.5.4 folder before electron-store is created.
  migrateLegacySettings({
    userDataDir: app.getPath('userData'),
    appDataDir: app.getPath('appData')
  });
  store = createStore();
  poller = createPoller({
    companion,
    getCards: () => store.getCards()
  });

  const helpManager = createHelpWindowManager({
    BrowserWindow,
    shell,
    rendererDir: RENDERER_DIR,
    getVersion: () => app.getVersion()
  });
  lifecycle = createLifecycle({
    app,
    stopPoller: () => poller && poller.stop(),
    closeOutput: () => windowManager && windowManager.closeOutput(),
    closeHelp: () => helpManager.close()
  });
  windowManager = createWindowManager({
    BrowserWindow,
    screen,
    store,
    globalShortcut,
    rendererDir: RENDERER_DIR,
    preloadDir: PRELOAD_DIR,
    onDashboardClosed: () => lifecycle.onDashboardClosed(),
    onOutputTarget: (info) => {
      pushTo(() => windowManager.getDashboardWindow(), CHANNELS.OUTPUT_TARGET, info);
    }
  });

  registerIpc({ ipcMain, store, poller, windowManager });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildMenuTemplate({ app, shell, dialog, platform: process.platform, showHelp: helpManager.open })
    )
  );

  const dashboard = windowManager.createDashboardWindow();
  windowManager.wireDisplayEvents();
  wireRendererPushes();

  // Restore the output window from the persisted display descriptor (FR10 /
  // Acceptance #15). Done after the dashboard renderer has loaded so that a
  // 'repick' prompt reaches the dashboard's onOutputTarget listener. Opens only
  // on a confident match; otherwise asks the operator to re-pick (never a
  // silent guess).
  if (dashboard && dashboard.webContents) {
    dashboard.webContents.once('did-finish-load', () => {
      try {
        windowManager.restoreOutputDisplay();
      } catch (err) {
        console.error('[main] restoreOutputDisplay failed:', err && err.message);
      }
    });
  }

  // Auto-connect to the persisted host (FR3). The poller keeps retrying on
  // failure and recovers automatically.
  const host = store.getHost();
  if (host) poller.start(host);
}

app.whenReady().then(() => {
  bootstrap();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      windowManager.createDashboardWindow();
    }
  });
});

// The Console is the app: when every window is gone, end the session on all
// platforms (macOS included). Closing the Console itself is handled by the
// dashboard 'closed' hook (lifecycle.onDashboardClosed).
app.on('window-all-closed', () => {
  if (lifecycle) lifecycle.onWindowAllClosed();
  else app.quit();
});
// Release any registered global shortcuts on quit (Electron best practice).
app.on('will-quit', () => {
  try {
    globalShortcut.unregisterAll();
  } catch (_) {
    // ignore
  }
});

// Keep the app alive on an unexpected error (design 2.14).
process.on('uncaughtException', (err) => {
  console.error('[main] uncaughtException:', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[main] unhandledRejection:', reason);
});
