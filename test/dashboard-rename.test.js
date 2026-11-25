'use strict';
// Regression: a data push replacing `cards` while the rename input is open must
// not swallow the rename. Fake DOM + cloning dashboardAPI (as IPC does).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Format = require('../src/renderer/shared/format.js');
function mk(tag) {
  const e = {
    tag, children: [], listeners: {}, attrs: {}, className: '', value: '', style: {}, parent: null,
    classList: { add() {}, remove() {}, toggle() {} },
    appendChild(c) { c.parent = e; e.children.push(c); return c; },
    replaceWith(n) {
      const p = e.parent;
      if (!p) return;
      p.children[p.children.indexOf(e)] = n;
      n.parent = p;
      e.parent = null;
    },
    addEventListener(t, f) { (e.listeners[t] = e.listeners[t] || []).push(f); },
    setAttribute(k, v) { e.attrs[k] = v; },
    focus() {}, select() {},
    fire(t, ev) { (e.listeners[t] || []).forEach((f) => f(ev || {})); }
  };
  Object.defineProperty(e, 'textContent', {
    get() { return e._t || ''; },
    set(v) { e._t = v; if (v === '') e.children = []; }
  });
  return e;
}
const walk = (n, f) => { f(n); n.children.forEach((c) => walk(c, f)); };
const clone = (o) => JSON.parse(JSON.stringify(o));
async function scenario(key) {
  const ids = {};
  const doc = { readyState: 'complete', getElementById: (id) => ids[id] || (ids[id] = mk(id)), createElement: mk, addEventListener() {} };
  let stored = [{ id: 'c1', connectionLabel: 'PPT-1', title: 'Main', customVariables: [] }];
  let dataCb;
  const api = {
    getState: async () => ({ ok: true, config: { cards: clone(stored), outputSelection: ['c1'] }, snapshot: null }),
    setCards: async (c) => { stored = clone(c); return { ok: true }; },
    setOutputSelection: async () => ({ ok: true }),
    onData: (cb) => { dataCb = cb; }, onConnectionStatus() {}, onOutputTarget() {},
    getDisplayCount: async () => ({ ok: true, count: 1 }), listDisplays: async () => ({ ok: true, displays: [] })
  };
  const sb = { window: { dashboardAPI: api, Format, crypto: {} }, document: doc, setTimeout, clearTimeout, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/renderer/dashboard/dashboard.js'), 'utf8'), sb);
  await new Promise((r) => setTimeout(r, 20));
  ids.setupBtn.listeners.click.forEach((f) => f());
  let rename;
  walk(ids.cardList, (n) => { if (n.textContent === 'Rename') rename = n; });
  rename.fire('click');
  let input;
  walk(ids.cardList, (n) => { if (n.tag === 'input') input = n; });
  input.value = '  NEW NAME ';
  dataCb({ snapshot: null, cards: clone(stored) }); // poll push while typing
  if (key === 'Enter') input.fire('keydown', { key: 'Enter', preventDefault() {} });
  else input.fire('blur');
  await new Promise((r) => setTimeout(r, 20));
  const listText = [];
  walk(ids.cardList, (n) => { if (n.className === 'grow' && n.tag === 'span') listText.push(n.textContent); });
  return { stored, listText };
}
for (const key of ['Enter', 'Tab']) {
  test(`rename via ${key} after a data push persists and shows the new title`, async () => {
    const { stored, listText } = await scenario(key);
    assert.equal(stored[0].title, 'NEW NAME');
    assert.equal(listText[0], 'NEW NAME (PPT-1)');
  });
}
