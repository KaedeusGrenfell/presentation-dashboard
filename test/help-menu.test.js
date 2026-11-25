'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isAllowedExternalUrl, openAllowedExternal, REPO_URL, README_URL, ISSUES_URL } = require('../src/main/links.js');
const { buildMenuTemplate } = require('../src/main/menu.js');
const { createHelpWindowManager } = require('../src/main/help-window.js');

test('allow-list accepts exactly the three GitHub URLs', () => {
  for (const u of [REPO_URL, README_URL, ISSUES_URL]) assert.equal(isAllowedExternalUrl(u), true);
});
test('allow-list rejects everything else', () => {
  const bad = [
    'http://github.com/KaedeusGrenfell/presentation-dashboard',
    'https://github.com/other/repo',
    'https://github.com.evil.example/KaedeusGrenfell/presentation-dashboard',
    'https://evil.example/https://github.com/KaedeusGrenfell/presentation-dashboard',
    'https://github.com/KaedeusGrenfell/presentation-dashboard/',
    'https://github.com/KaedeusGrenfell/presentation-dashboard/issues/1',
    'javascript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'not a url', '', null, undefined, 42, {}, ['https://github.com/KaedeusGrenfell/presentation-dashboard']
  ];
  for (const u of bad) assert.equal(isAllowedExternalUrl(u), false, String(u));
});
test('openAllowedExternal only calls shell for allowed URLs', () => {
  const calls = [];
  const shell = { openExternal: (u) => (calls.push(u), Promise.resolve()) };
  assert.equal(openAllowedExternal(shell, 'https://evil.example'), false);
  assert.equal(openAllowedExternal(shell, REPO_URL), true);
  assert.deepEqual(calls, [REPO_URL]);
});

function menuFixture(platform) {
  const opened = [];
  const dialogCalls = [];
  const state = { help: 0 };
  const t = buildMenuTemplate({
    app: { getVersion: () => '9.9.9' },
    shell: { openExternal: (u) => (opened.push(u), Promise.resolve()) },
    dialog: { showMessageBox: (o) => (dialogCalls.push(o), Promise.resolve()) },
    platform,
    showHelp: () => state.help++
  });
  return { t, opened, dialogCalls, state };
}
test('menu keeps File, Edit, View, Window roles in order, then Help', () => {
  const { t } = menuFixture('win32');
  assert.deepEqual(t.map((m) => m.role), ['fileMenu', 'editMenu', 'viewMenu', 'windowMenu', 'help']);
  assert.equal(menuFixture('darwin').t[0].role, 'appMenu');
});
test('Help submenu labels and actions', () => {
  const { t, opened, dialogCalls, state } = menuFixture('win32');
  const items = t[t.length - 1].submenu.filter((i) => i.label);
  assert.deepEqual(items.map((i) => i.label), [
    'Quick Start Guide', 'Open README on GitHub', 'Project Repository on GitHub', 'Report an Issue', 'About'
  ]);
  items.forEach((i) => i.click());
  assert.equal(state.help, 1);
  assert.deepEqual(opened, [README_URL, REPO_URL, ISSUES_URL]);
  assert.match(dialogCalls[0].detail, /Version 9\.9\.9/);
  assert.match(dialogCalls[0].detail, /MIT/);
  assert.match(dialogCalls[0].detail, /David Earp/);
  assert.match(dialogCalls[0].detail, /not affiliated/i);
});

function fakeWin() {
  return class W {
    constructor(opts) {
      this.opts = opts;
      this.focused = 0;
      this.handlers = {};
      this.destroyed = false;
      this.webContents = {
        on: (ev, fn) => (this.handlers[ev] = fn),
        setWindowOpenHandler: (fn) => (this.openHandler = fn)
      };
      W.instances.push(this);
    }
    setMenuBarVisibility() {}
    loadFile(p, o) { this.loaded = [p, o]; }
    on(ev, fn) { this.handlers['win:' + ev] = fn; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    restore() {}
    focus() { this.focused++; }
  };
}
test('help window: single instance, secure prefs, navigation blocked', () => {
  const W = fakeWin();
  W.instances = [];
  const opened = [];
  const mgr = createHelpWindowManager({
    BrowserWindow: W,
    shell: { openExternal: (u) => (opened.push(u), Promise.resolve()) },
    rendererDir: '/r',
    getVersion: () => '1.2.3'
  });
  const a = mgr.open();
  const b = mgr.open();
  assert.equal(a, b);
  assert.equal(W.instances.length, 1);
  assert.equal(a.focused, 1);
  const o = a.opts;
  assert.deepEqual(
    [o.webPreferences.contextIsolation, o.webPreferences.nodeIntegration, o.webPreferences.sandbox],
    [true, false, true]
  );
  assert.equal(o.webPreferences.preload, undefined);
  assert.equal(o.resizable, true);
  assert.equal(o.fullscreen, false);
  assert.equal(o.modal, false);
  assert.match(a.loaded[0], /help[\\/]index\.html$/);
  assert.deepEqual(a.loaded[1], { query: { v: '1.2.3' } });
  // window-open: always denied, allow-listed goes to browser
  assert.deepEqual(a.openHandler({ url: 'https://evil.example' }), { action: 'deny' });
  assert.deepEqual(a.openHandler({ url: ISSUES_URL }), { action: 'deny' });
  // will-navigate: always prevented
  let prevented = 0;
  const ev = { preventDefault: () => prevented++ };
  a.handlers['will-navigate'](ev, README_URL);
  a.handlers['will-navigate'](ev, 'file:///x');
  assert.equal(prevented, 2);
  assert.deepEqual(opened, [ISSUES_URL, README_URL]);
  // after close, a new window can be created
  a.handlers['win:closed']();
  mgr.open();
  assert.equal(W.instances.length, 2);
});

test('help page: CSP, no inline script/handlers, assets exist, links allow-listed', () => {
  const dir = path.join(__dirname, '..', 'src', 'renderer', 'help');
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /default-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  for (const r of refs) {
    if (/^https:/.test(r)) assert.equal(isAllowedExternalUrl(r), true, r);
    else assert.equal(fs.existsSync(path.join(dir, r)), true, r);
  }
  assert.doesNotMatch(html, /bitbucket/i);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'help.js'), 'utf8'), /innerHTML/);
});
test('package.json build.files covers the help files', () => {
  const pkg = require('../package.json');
  assert.ok(pkg.build.files.includes('src/**/*'));
});
