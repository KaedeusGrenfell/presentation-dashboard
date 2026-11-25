'use strict';
// Regression: the console must follow display topology changes (push from main)
// without a restart: list, count, "only one display" hint, Fullscreen button.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Format = require('../src/renderer/shared/format.js');
function mk(tag) {
  const e = {
    tag, children: [], listeners: {}, className: '', value: '', style: {}, disabled: false, parent: null,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); } },
    appendChild(c) { c.parent = e; e.children.push(c); if (tag === 'select' && e.value === '') e.value = c.value; return c; },
    addEventListener(t, f) { (e.listeners[t] = e.listeners[t] || []).push(f); },
    setAttribute() {}, focus() {}, select() {},
    fire(t, ev) { (e.listeners[t] || []).forEach((f) => f(ev || {})); }
  };
  Object.defineProperty(e, 'textContent', {
    get() { return e._t || ''; },
    set(v) { e._t = v; if (v === '') { e.children = []; if (tag === 'select') e.value = ''; } }
  });
  return e;
}
const P = { id: 1, label: 'Primary', isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const X = { id: 2, label: 'DELL', isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } };
const X2 = { id: 3, label: 'EXT-B', isPrimary: false, bounds: { x: 3840, y: 0, width: 1920, height: 1080 } };
async function boot(savedDisplay) {
  const ids = {};
  const doc = { readyState: 'complete', getElementById: (id) => ids[id] || (ids[id] = mk(id === 'displaySelect' ? 'select' : id)), createElement: mk, addEventListener() {} };
  let live = [P];
  let targetCb;
  let statusCb;
  const opened = [];
  const api = {
    getState: async () => ({ ok: true, config: { cards: [], outputSelection: [], outputMode: 'fullscreen', outputDisplay: savedDisplay }, snapshot: null }),
    onData() {}, onConnectionStatus: (cb) => { statusCb = cb; }, onOutputTarget: (cb) => { targetCb = cb; },
    getDisplayCount: async () => ({ ok: true, count: live.length }),
    listDisplays: async () => ({ ok: true, displays: JSON.parse(JSON.stringify(live)) }),
    openOutput: async (id, mode) => { opened.push([id, mode]); return { ok: true, effectiveMode: mode, display: { label: 'x' } }; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/renderer/dashboard/dashboard.js'), 'utf8'),
    { window: { dashboardAPI: api, Format, crypto: {} }, document: doc, setTimeout, clearTimeout, console });
  const tick = () => new Promise((r) => setTimeout(r, 20));
  await tick();
  return { ids, tick, opened, setLive: (d) => { live = d; }, push: (i) => targetCb(i), status: (s) => statusCb(s) };
}
const opts = (ids) => ids.displaySelect.children.map((o) => o.value);
test('single display at start: Fullscreen disabled + hint; connecting a second display updates both without restart', async () => {
  const t = await boot(null);
  assert.equal(t.ids.modeFullscreenBtn.disabled, true);
  assert.match(t.ids.modeNote.textContent, /Only one display detected/);
  t.setLive([P, X]);
  t.push({ displaysChanged: true, count: 2 });
  await t.tick();
  assert.equal(t.ids.modeFullscreenBtn.disabled, false);
  assert.equal(t.ids.modeNote.classList._s.has('hidden'), true, 'single-display hint hidden');
  assert.deepEqual(opts(t.ids), ['1', '2']);
  assert.equal(t.ids.displaySelect.value, '2', 'first non-primary is the default pick');
});
test('unplugging returns to one display: Fullscreen disabled, hint back, list shrinks', async () => {
  const t = await boot(null);
  t.setLive([P, X]);
  t.push({ displaysChanged: true });
  await t.tick();
  t.setLive([P]);
  t.push({ displaysChanged: true });
  await t.tick();
  assert.equal(t.ids.modeFullscreenBtn.disabled, true);
  assert.match(t.ids.modeNote.textContent, /Only one display detected/);
  assert.equal(t.ids.modeNote.classList._s.has('hidden'), false, 'hint visible again');
  assert.deepEqual(opts(t.ids), ['1']);
});
test('explicit pick survives a topology refresh and is what Open Output sends', async () => {
  const t = await boot(null);
  t.setLive([P, X, X2]);
  t.push({ displaysChanged: true });
  await t.tick();
  t.ids.displaySelect.value = '3';
  t.push({ displaysChanged: true });
  await t.tick();
  assert.equal(t.ids.displaySelect.value, '3');
  t.ids.openOutputBtn.fire('click');
  await t.tick();
  assert.deepEqual(t.opened[0], [3, 'fullscreen']);
});
test('refresh button also updates the count (list and count cannot disagree)', async () => {
  const t = await boot(null);
  t.setLive([P, X]);
  t.ids.refreshDisplaysBtn.fire('click');
  await t.tick();
  assert.equal(t.ids.modeFullscreenBtn.disabled, false);
});
test('pickDisplaySelection precedence: current > saved > first non-primary > first', () => {
  const L = [P, X, X2];
  assert.equal(Format.pickDisplaySelection(L, 3, 2), 3);
  assert.equal(Format.pickDisplaySelection(L, 9, 3), 3);
  assert.equal(Format.pickDisplaySelection(L, 9, 9), 2);
  assert.equal(Format.pickDisplaySelection([P], 9, 9), 1);
  assert.equal(Format.pickDisplaySelection([], 1, 1), null);
});
test('connection status toggles classes (no inline colour) so the light-console CSS override applies', async () => {
  const t = await boot(null);
  const el = t.ids.connectionStatus;
  t.status({ connected: true, host: 'localhost:8000' });
  assert.ok(el.classList._s.has('status-good') && !el.classList._s.has('status-bad'));
  assert.match(el.textContent, /Connected/);
  t.status({ connected: false, host: 'localhost:8000' });
  assert.ok(el.classList._s.has('status-bad') && !el.classList._s.has('status-good'));
  assert.match(el.textContent, /Disconnected/);
  assert.equal(el.style.color, undefined, 'no inline colour set');
});
test('launch with Output not auto-opened: console shows the Open Output hint', async () => {
  const t = await boot(null);
  t.push({ open: false, label: null, id: null, reason: 'single-display', hint: 'Output is closed. Click Open Output to open it.' });
  assert.equal(t.ids.outputNote.textContent, 'Output is closed. Click Open Output to open it.');
  assert.equal(t.ids.outputNote.classList._s.has('hidden'), false);
  assert.equal(t.ids.outputTarget.textContent, 'Output → (none)');
});
