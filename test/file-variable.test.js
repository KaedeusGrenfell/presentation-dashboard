'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/renderer/shared/format.js');
const mods = {
  osc: F.fieldsForModule('zinc-oscpoint'),
  qlab: F.fieldsForModule(F.QLAB_MODULE_ID),
  mitti: F.fieldsForModule(F.MITTI_MODULE_ID),
  millumin: F.fieldsForModule(F.MILLUMIN_MODULE_ID)
};
test('only OSCPoint has a fileVariable', () => {
  assert.equal(F.OSCPOINT_FILE_VARIABLE, 'presentationName');
  assert.equal(mods.osc.fileVariable, F.OSCPOINT_FILE_VARIABLE);
  assert.equal(mods.qlab.fileVariable, undefined);
  assert.equal(mods.mitti.fileVariable, undefined);
  assert.equal(mods.millumin.fileVariable, undefined);
});
test('StageTimer and fallback have no fileVariable', () => {
  assert.equal(F.fieldsForModule('some-stagetimer').fileVariable, undefined);
  assert.equal(F.fieldsForModule('other-module').fileVariable, undefined);
});
test('OSCPoint fileVariable is fetched exactly once and is not a data row', () => {
  const d = mods.osc;
  assert.equal(d.variables.filter((v) => v === d.fileVariable).length, 1);
  assert.equal(new Set(d.variables).size, d.variables.length);
  assert.equal(d.rows.some((r) => r.key === d.fileVariable), false);
});
test('fileNameForTile: OSCPoint has a line; every other module has none', () => {
  const f = F.fileNameForTile;
  assert.equal(f(mods.osc, { presentationName: '  deck.pptx ' }, true), 'deck.pptx');
  assert.equal(f(mods.osc, { presentationName: 42 }, true), '42');
  for (const v of ['', '   ', undefined, null, {}, NaN, '(none)']) {
    assert.equal(f(mods.osc, { presentationName: v }, true), '');
  }
  assert.equal(f(mods.osc, { presentationName: 'a' }, false), '');
  assert.equal(f(mods.qlab, { r_name: 'Intro' }, true), '');
  assert.equal(f(mods.mitti, { currentCueID: 'Cue 1' }, true), '');
  assert.equal(f(mods.millumin, { currentColumnName: 'Col 1' }, true), '');
  assert.equal(f(F.fieldsForModule('x-stagetimer'), { timer1_time: '1', r_name: 'a' }, true), '');
  assert.equal(f(F.fieldsForModule('other-module'), { r_name: 'a' }, true), '');
  assert.equal(f(mods.osc, null, true), '');
  assert.equal(f(null, null, null), '');
  assert.equal(f(undefined, undefined, undefined), '');
});
test('fileNameForTile caps at 200 code points without splitting pairs', () => {
  const long = 'x'.repeat(500);
  assert.equal(F.fileNameForTile(mods.osc, { presentationName: long }, true).length, 200);
  const emoji = '😀'.repeat(300);
  const out = F.fileNameForTile(mods.osc, { presentationName: emoji }, true);
  assert.equal(Array.from(out).length, 200);
  assert.equal(out, '😀'.repeat(200));
});
