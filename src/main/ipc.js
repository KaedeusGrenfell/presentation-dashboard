/*
 * Main-side IPC handlers (design 2.4 / 2.14 / 2.15).
 *
 * Every invoke channel resolves a uniform envelope { ok, error?, ...payload }
 * and NEVER rejects for an expected failure. Channel names are a fixed
 * allow-list. Input validation lives here (and in companion.js for the host).
 */
'use strict';

const companion = require('./companion.js');

// Fixed channel allow-list (single source of truth).
const CHANNELS = Object.freeze({
  CONNECT: 'connect',
  GET_STATE: 'getState',
  GET_CONNECTIONS: 'getConnections',
  SET_CARDS: 'setCards',
  SET_OUTPUT_SELECTION: 'setOutputSelection',
  LIST_DISPLAYS: 'listDisplays',
  OPEN_OUTPUT: 'openOutput',
  CLOSE_OUTPUT: 'closeOutput',
  GET_OUTPUT_STATE: 'getOutputState',
  SET_OUTPUT_MODE: 'setOutputMode',
  LEAVE_FULLSCREEN: 'leaveFullscreen',
  GET_DISPLAY_COUNT: 'getDisplayCount',
  // push channels (webContents.send)
  DATA: 'data',
  CONNECTION_STATUS: 'connection-status',
  OUTPUT_TARGET: 'output-target'
});

const TITLE_MAX = 60;
const VAR_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/** Validate + sanitise an incoming cards array (design 2.15). */
function validateCards(cards) {
  if (!Array.isArray(cards)) return [];
  const out = [];
  for (const c of cards) {
    if (!c || typeof c !== 'object') continue;
    if (typeof c.id !== 'string' || c.id === '') continue;
    if (typeof c.connectionLabel !== 'string' || c.connectionLabel === '') continue;
    let title = typeof c.title === 'string' ? c.title.trim() : '';
    if (title.length > TITLE_MAX) title = title.slice(0, TITLE_MAX);
    const customVariables = Array.isArray(c.customVariables)
      ? c.customVariables.filter((v) => typeof v === 'string')
      : [];
    out.push({ id: c.id, connectionLabel: c.connectionLabel, title, customVariables });
  }
  return out;
}

/**
 * Register all IPC handlers.
 * @param {object} deps - { ipcMain, store, poller, windowManager,
 *                          pushToDashboard(channel, payload),
 *                          pushToOutput(channel, payload), logger }
 */
function registerIpc(deps) {
  const { ipcMain, store, poller, windowManager } = deps;
  const log = deps.logger || console;

  ipcMain.handle(CHANNELS.CONNECT, async (_event, hostInput) => {
    let host;
    try {
      host = companion.normaliseHost(hostInput);
    } catch (_) {
      // Keep whatever the operator typed so they can edit it? We only persist a
      // valid host; an unparseable one is a validation error.
      return { ok: false, error: 'bad-host' };
    }
    // Persist the (valid) host either way so a failed connect can be retried.
    store.setHost(host);
    try {
      const connections = await companion.fetchConnections(host);
      poller.start(host);
      return { ok: true, connections };
    } catch (err) {
      // Reachable-but-bad vs unreachable: a non-200 carries "HTTP" in the
      // message and a non-array body is a typed BadBodyError (code 'bad-body');
      // both are a reachable host returning something unusable → bad-response.
      // Network/timeout errors are unreachable.
      const msg = err && err.message ? err.message : '';
      const badBody = err && err.code === 'bad-body';
      const error = badBody || /HTTP \d/.test(msg) ? 'bad-response' : 'unreachable';
      log.warn('[ipc] connect failed:', error, msg);
      // Still start the poller so it keeps retrying and recovers automatically.
      poller.start(host);
      return { ok: false, error };
    }
  });

  ipcMain.handle(CHANNELS.GET_STATE, async () => {
    return { ok: true, config: store.getConfig(), snapshot: poller.getLatestSnapshot() };
  });

  ipcMain.handle(CHANNELS.GET_CONNECTIONS, async () => {
    return { ok: true, connections: poller.getConnections() };
  });

  ipcMain.handle(CHANNELS.SET_CARDS, async (_event, cards) => {
    const clean = validateCards(cards);
    const persisted = store.setCards(clean);
    return persisted ? { ok: true } : { ok: false, error: 'persist-failed' };
  });

  ipcMain.handle(CHANNELS.SET_OUTPUT_SELECTION, async (_event, ids) => {
    const clean = Array.isArray(ids) ? ids.filter((v) => typeof v === 'string') : [];
    const persisted = store.setOutputSelection(clean);
    return persisted ? { ok: true } : { ok: false, error: 'persist-failed' };
  });

  ipcMain.handle(CHANNELS.LIST_DISPLAYS, async () => {
    try {
      return { ok: true, displays: windowManager.listDisplays() };
    } catch (err) {
      log.error('[ipc] listDisplays failed:', err && err.message);
      return { ok: false, error: 'screen-error' };
    }
  });

  ipcMain.handle(CHANNELS.OPEN_OUTPUT, async (_event, displayId, mode) => {
    // Numeric-displayId guard applies to fullscreen opens only (design 4.4.3):
    // a windowed open may legitimately carry no display.
    if (mode === 'fullscreen' && typeof displayId !== 'number') {
      return { ok: false, error: 'display-unavailable' };
    }
    try {
      return windowManager.openOutput(displayId, mode);
    } catch (err) {
      log.error('[ipc] openOutput failed:', err && err.message);
      return { ok: false, error: 'display-unavailable' };
    }
  });

  ipcMain.handle(CHANNELS.SET_OUTPUT_MODE, async (_event, mode) => {
    // Pure enum validation only — never touch state/windows for a bad mode
    // (design 4.4.5). A valid mode delegates to the gate owner.
    if (mode !== 'fullscreen' && mode !== 'windowed') {
      return { ok: false, error: 'bad-mode' };
    }
    return windowManager.applyOutputMode(mode);
  });

  ipcMain.handle(CHANNELS.LEAVE_FULLSCREEN, async () => {
    try {
      return windowManager.leaveFullscreen();
    } catch (err) {
      log.error('[ipc] leaveFullscreen failed:', err && err.message);
      return { ok: true };
    }
  });

  ipcMain.handle(CHANNELS.GET_DISPLAY_COUNT, async () => {
    try {
      return { ok: true, count: windowManager.listDisplays().length };
    } catch (err) {
      log.error('[ipc] getDisplayCount failed:', err && err.message);
      return { ok: false, error: 'screen-error' };
    }
  });

  ipcMain.handle(CHANNELS.CLOSE_OUTPUT, async () => {
    try {
      return windowManager.closeOutput();
    } catch (err) {
      log.error('[ipc] closeOutput failed:', err && err.message);
      return { ok: true };
    }
  });

  ipcMain.handle(CHANNELS.GET_OUTPUT_STATE, async () => {
    const outputSelection = store.getOutputSelection();
    const cards = store.getCards();
    const snapshotSubset = poller.buildSnapshotSubset(outputSelection, cards);
    return { ok: true, outputSelection, snapshotSubset };
  });
}

module.exports = { registerIpc, validateCards, CHANNELS, VAR_NAME_RE, TITLE_MAX };
