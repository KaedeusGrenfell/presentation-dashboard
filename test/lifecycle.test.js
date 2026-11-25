'use strict';
// Console-is-primary lifecycle: closing the Console quits and closes Output +
// Help; closing Output or Help alone, or recreating Output, never quits.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLifecycle } = require('../src/main/lifecycle.js');
const { createWindowManager } = require('../src/main/windows.js');
const { createHelpWindowManager } = require('../src/main/help-window.js');

const P = { id: 1, label: 'Primary', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isPrimary: true };
const X = { id: 2, label: 'DELL', bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, isPrimary: false };

function fakeScreen(displays) {
  const l = {};
  return {
    getAllDisplays: () => displays.map((d) => ({ id: d.id, label: d.label, bounds: d.bounds })),
    getPrimaryDisplay: () => ({ id: 1 }),
    on(ev, fn) { (l[ev] = l[ev] || []).push(fn); }
  };
}
function fakeWinClass() {
  return class W {
    constructor(opts) {
      this.opts = opts; this._l = {}; this._closed = false; this.webContents = { setWindowOpenHandler() {}, on() {} };
      W.all.push(this);
    }
    loadFile() {} on(ev, fn) { this._l[ev] = fn; } once(ev, fn) { this._l[ev] = fn; }
    getBounds() { return this.opts; } setBounds() {} setFullScreen() {} setKiosk() {}
    isMinimized() { return false; } restore() {} focus() {} setMenuBarVisibility() {}
    isDestroyed() { return this._closed; }
    close() { if (this._closed) return; this._closed = true; if (this._l.closed) this._l.closed(); }
    static outputs() { return W.all.filter((w) => /preload-output/.test((w.opts.webPreferences || {}).preload || '')); }
  };
}
function setup(displays = [P, X]) {
  const W = fakeWinClass();
  W.all = [];
  const calls = { quit: 0, stop: 0, esc: [] };
  const app = { quit() { calls.quit++; } };
  const globalShortcut = { register: (k) => calls.esc.push('+' + k), unregister: (k) => calls.esc.push('-' + k) };
  const store = {
    getWindowBounds: () => ({}), setWindowBounds: () => true, getOutputDisplay: () => null,
    setOutputDisplay: () => true, getOutputMode: () => 'windowed', setOutputMode: () => true,
    getWindowedBounds: () => null, setWindowedBounds: () => true
  };
  const help = createHelpWindowManager({ BrowserWindow: W, shell: {}, rendererDir: '/r', getVersion: () => '0' });
  let wm;
  const lc = createLifecycle({
    app, stopPoller: () => calls.stop++, closeOutput: () => wm.closeOutput(), closeHelp: () => help.close(),
    logger: { error() {} }
  });
  wm = createWindowManager({
    BrowserWindow: W, screen: fakeScreen(displays), store, globalShortcut, rendererDir: '/r', preloadDir: '/p',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onDashboardClosed: () => lc.onDashboardClosed(), onOutputTarget() {}
  });
  return { W, calls, wm, help, lc };
}

test('closing the Console closes Output and Help, stops the poller, quits once', () => {
  const { W, calls, wm, help } = setup();
  const dash = wm.createDashboardWindow();
  wm.openOutput(1, 'windowed');
  const helpWin = help.open();
  const out = W.outputs()[0];
  dash.close();
  assert.equal(out.isDestroyed(), true);
  assert.equal(helpWin.isDestroyed(), true);
  assert.equal(wm.getOutputWindow(), null);
  assert.equal(calls.stop, 1);
  assert.equal(calls.quit, 1);
  assert.ok(calls.esc.length === 0 || calls.esc[calls.esc.length - 1].startsWith('-'), 'Esc shortcut released');
});

test('closing the Console while fullscreen output is open releases Esc and quits', () => {
  const { calls, wm } = setup();
  const dash = wm.createDashboardWindow();
  wm.openOutput(2, 'fullscreen');
  assert.ok(calls.esc.includes('+Escape'));
  dash.close();
  assert.equal(calls.esc[calls.esc.length - 1], '-Escape');
  assert.equal(calls.quit, 1);
});

test('window-all-closed after the Console closed does not quit twice', () => {
  const { calls, wm, lc } = setup();
  wm.createDashboardWindow().close();
  lc.onWindowAllClosed();
  assert.equal(calls.quit, 1);
});

test('closing Output alone does not quit or close the Console', () => {
  const { W, calls, wm } = setup();
  const dash = wm.createDashboardWindow();
  wm.openOutput(1, 'windowed');
  W.outputs()[0].close();
  assert.equal(calls.quit, 0);
  assert.equal(calls.stop, 0);
  assert.equal(dash.isDestroyed(), false);
});

test('closing Help alone does not quit or close the Console', () => {
  const { calls, wm, help } = setup();
  const dash = wm.createDashboardWindow();
  help.open().close();
  assert.equal(calls.quit, 0);
  assert.equal(dash.isDestroyed(), false);
});

test('programmatic Output close-and-recreate never quits (mode switch, closeOutput, display removal)', () => {
  const screen = fakeScreen([P, X]);
  const W = fakeWinClass();
  W.all = [];
  const calls = { quit: 0 };
  const lc = createLifecycle({ app: { quit() { calls.quit++; } }, logger: { error() {} } });
  const store = {
    getWindowBounds: () => ({}), setWindowBounds: () => true, getOutputDisplay: () => null,
    setOutputDisplay: () => true, getOutputMode: () => 'fullscreen', setOutputMode: () => true,
    getWindowedBounds: () => null, setWindowedBounds: () => true
  };
  let displays = [P, X];
  const sc = { getAllDisplays: () => displays, getPrimaryDisplay: () => ({ id: 1 }), on(ev, fn) { (sc[ev] = fn); } };
  const wm = createWindowManager({
    BrowserWindow: W, screen: sc, store, rendererDir: '/r', preloadDir: '/p',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onDashboardClosed: () => lc.onDashboardClosed(), onOutputTarget() {}
  });
  void screen;
  const dash = wm.createDashboardWindow();
  wm.wireDisplayEvents();
  wm.openOutput(2, 'fullscreen');
  wm.openOutput(1, 'windowed');
  wm.applyOutputMode('fullscreen');
  wm.leaveFullscreen();
  wm.openOutput(2, 'fullscreen');
  displays = [P];
  sc['display-removed']();
  wm.closeOutput();
  assert.equal(calls.quit, 0);
  assert.equal(dash.isDestroyed(), false);
  assert.ok(W.all.filter((w) => w.isDestroyed()).length >= 3, 'outputs were really closed and recreated');
});

test('a failing step does not stop the quit', () => {
  const calls = { quit: 0 };
  const lc = createLifecycle({
    app: { quit() { calls.quit++; } }, stopPoller() { throw new Error('x'); }, closeOutput() { throw new Error('y'); },
    closeHelp() {}, logger: { error() {} }
  });
  lc.onDashboardClosed();
  assert.equal(calls.quit, 1);
});
