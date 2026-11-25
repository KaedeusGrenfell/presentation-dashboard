/*
 * Dashboard preload. Exposes a minimal, frozen window.dashboardAPI via
 * contextBridge. Sandbox-safe: uses only contextBridge + ipcRenderer, exposes
 * no require / Node globals, and never hands the raw event to renderer code.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CH = {
  CONNECT: 'connect',
  GET_STATE: 'getState',
  GET_CONNECTIONS: 'getConnections',
  SET_CARDS: 'setCards',
  SET_OUTPUT_SELECTION: 'setOutputSelection',
  LIST_DISPLAYS: 'listDisplays',
  OPEN_OUTPUT: 'openOutput',
  CLOSE_OUTPUT: 'closeOutput',
  SET_OUTPUT_MODE: 'setOutputMode',
  GET_DISPLAY_COUNT: 'getDisplayCount',
  DATA: 'data',
  CONNECTION_STATUS: 'connection-status',
  OUTPUT_TARGET: 'output-target'
};

function on(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('dashboardAPI', {
  connect: (host) => ipcRenderer.invoke(CH.CONNECT, host),
  getState: () => ipcRenderer.invoke(CH.GET_STATE),
  getConnections: () => ipcRenderer.invoke(CH.GET_CONNECTIONS),
  setCards: (cards) => ipcRenderer.invoke(CH.SET_CARDS, cards),
  setOutputSelection: (ids) => ipcRenderer.invoke(CH.SET_OUTPUT_SELECTION, ids),
  listDisplays: () => ipcRenderer.invoke(CH.LIST_DISPLAYS),
  openOutput: (displayId, mode) => ipcRenderer.invoke(CH.OPEN_OUTPUT, displayId, mode),
  closeOutput: () => ipcRenderer.invoke(CH.CLOSE_OUTPUT),
  setOutputMode: (mode) => ipcRenderer.invoke(CH.SET_OUTPUT_MODE, mode),
  getDisplayCount: () => ipcRenderer.invoke(CH.GET_DISPLAY_COUNT),
  onData: (cb) => on(CH.DATA, cb),
  onConnectionStatus: (cb) => on(CH.CONNECTION_STATUS, cb),
  onOutputTarget: (cb) => on(CH.OUTPUT_TARGET, cb)
});
