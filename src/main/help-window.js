/*
 * Help window factory. A single small, resizable, non-modal window showing the
 * static local Quick Start page. No preload and no IPC: the app version is
 * passed as a query parameter and the page sets it with textContent.
 * Navigation is blocked; allow-listed GitHub URLs go to the default browser.
 */
'use strict';
const path = require('node:path');
const { openAllowedExternal } = require('./links.js');
function createHelpWindowManager({ BrowserWindow, shell, rendererDir, getVersion }) {
  let helpWindow = null;
  function open() {
    if (helpWindow && !helpWindow.isDestroyed()) {
      if (helpWindow.isMinimized()) helpWindow.restore();
      helpWindow.focus();
      return helpWindow;
    }
    const win = new BrowserWindow({
      width: 720,
      height: 640,
      minWidth: 420,
      minHeight: 360,
      resizable: true,
      fullscreen: false,
      modal: false,
      backgroundColor: '#f3f3f3',
      title: 'Presentation Dashboard Help',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    helpWindow = win;
    if (typeof win.setMenuBarVisibility === 'function') win.setMenuBarVisibility(false);
    const wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      openAllowedExternal(shell, url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (event, url) => {
      event.preventDefault();
      openAllowedExternal(shell, url);
    });
    win.loadFile(path.join(rendererDir, 'help', 'index.html'), {
      query: { v: String(getVersion()) }
    });
    win.on('closed', () => {
      helpWindow = null;
    });
    return win;
  }
  function close() {
    if (helpWindow && !helpWindow.isDestroyed()) helpWindow.close();
  }
  return { open, close, getHelpWindow: () => helpWindow };
}
module.exports = { createHelpWindowManager };
