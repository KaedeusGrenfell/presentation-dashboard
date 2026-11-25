'use strict';
// Smoke test of the output renderer's filename line using a minimal fake DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Format = require('../src/renderer/shared/format.js');

function el() {
  const e = {
    children: [], attrs: {}, className: '', textContent: '', style: { setProperty() {} },
    classList: { add() {} },
    clientWidth: 1000, clientHeight: 600,
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector() { return null; }
  };
  return e;
}
function run(tilesIn) {
  const root = el();
  const win = {
    Format,
    outputAPI: { getOutputState: async () => ({ ok: true, snapshotSubset: tilesIn }), onData() {}, onConnectionStatus() {}, leaveFullscreen() {} },
    addEventListener() {}
  };
  const doc = { readyState: 'complete', getElementById: () => root, createElement: el, addEventListener() {} };
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/output/output.js'), 'utf8');
  vm.runInNewContext(src, { window: win, document: doc, getComputedStyle: () => ({}), ResizeObserver: undefined });
  return new Promise((r) => setTimeout(() => r(root), 20));
}
const find = (n, cls) => (n.className.split(' ').includes(cls) ? [n] : []).concat(...n.children.map((c) => find(c, cls)));

test('filename line rendered in tile head with textContent and title (OSCPoint)', async () => {
  const root = await run([{ moduleId: 'zinc-oscpoint', title: 'A', values: { presentationName: 'deck.pptx' } }]);
  const f = find(root, 'tile-file');
  assert.equal(f.length, 1);
  assert.equal(f[0].textContent, 'deck.pptx');
  assert.equal(f[0].attrs.title, 'deck.pptx');
  assert.equal(find(root, 'tile-head')[0].children.length, 2);
});
test('no filename element when empty, unavailable, or non-OSCPoint module', async () => {
  const root = await run([
    { moduleId: 'zinc-oscpoint', title: 'A', values: { presentationName: '' } },
    { moduleId: 'zinc-oscpoint', title: 'B', available: false, values: { presentationName: 'x' } },
    { moduleId: Format.QLAB_MODULE_ID, title: 'C', values: { r_name: 'Intro.mov' } },
    { moduleId: Format.MITTI_MODULE_ID, title: 'D', values: { currentCueID: 'Cue' } },
    { moduleId: Format.MILLUMIN_MODULE_ID, title: 'E', values: { currentColumnName: 'Col' } },
    { moduleId: 'some-stagetimer', title: 'F', values: { r_name: 'x' } },
    { moduleId: 'other-module', title: 'G', values: { r_name: 'x' } }
  ]);
  assert.equal(find(root, 'tile-file').length, 0);
});
