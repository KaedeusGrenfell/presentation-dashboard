/*
 * Output preload. Narrow read-only window.outputAPI. The output window never
 * receives the host or the card list — only the main-built tile subset.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CH = {
  GET_OUTPUT_STATE: 'getOutputState',
  LEAVE_FULLSCREEN: 'leaveFullscreen',
  DATA: 'data',
  CONNECTION_STATUS: 'connection-status'
};

function on(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('outputAPI', {
  getOutputState: () => ipcRenderer.invoke(CH.GET_OUTPUT_STATE),
  leaveFullscreen: () => ipcRenderer.invoke(CH.LEAVE_FULLSCREEN),
  onData: (cb) => on(CH.DATA, cb),
  onConnectionStatus: (cb) => on(CH.CONNECTION_STATUS, cb)
});
