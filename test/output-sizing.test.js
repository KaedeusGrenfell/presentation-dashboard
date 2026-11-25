'use strict';
// Headless tests for the pure --tile-font sizing function. Imports the shared
// format.js factory (NOT output.js, which is a DOM-coupled IIFE that throws at
// load under Node). Expected values derive from the EXPORTED constants so the
// cases track any constant change (§9.8).
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeTileFont,
  multiviewGrid,
  MIN_TILE_FONT,
  MAX_TILE_FONT,
  ROW_LINE_EM,
  LEAD_ROW_EM,
  NAME_ROW_EM,
  NAME_BOX_EM,
  CHAR_WIDTH_EM
} = require('../src/renderer/shared/format.js');

// Reference implementation mirroring the fn, built from the exported constants.
function expected(w, h, rows, cols) {
  const verticalEm = NAME_ROW_EM + NAME_BOX_EM + rows * ROW_LINE_EM;
  const heightBound = h / verticalEm;
  const widthBound = w / (cols * CHAR_WIDTH_EM);
  return Math.max(MIN_TILE_FONT, Math.min(Math.min(heightBound, widthBound), MAX_TILE_FONT));
}

test('within [MIN,MAX] and finite for sensible inputs', () => {
  const f = computeTileFont(400, 300, 5.6, 16);
  assert.ok(Number.isFinite(f));
  assert.ok(f >= MIN_TILE_FONT && f <= MAX_TILE_FONT);
});

test('narrow-tall tile returns a SMALLER font than 16:9 of the same height (width binds)', () => {
  const narrow = computeTileFont(300, 800, 5.6, 16); // tall, narrow
  const wide = computeTileFont(1422, 800, 5.6, 16); // 16:9 of same height
  assert.ok(narrow < wide, `narrow ${narrow} should be < wide ${wide}`);
});

test('clamp: tiny tile -> MIN_TILE_FONT, huge tile -> MAX_TILE_FONT', () => {
  assert.equal(computeTileFont(5, 5, 5.6, 16), MIN_TILE_FONT);
  assert.equal(computeTileFont(100000, 100000, 5.6, 16), MAX_TILE_FONT);
});

test('locked rowCount convention (exact px, name counted once)', () => {
  assert.equal(computeTileFont(1000, 1000, 5.6, 16), expected(1000, 1000, 5.6, 16));
});

test('more value rows -> smaller font at identical dims (height binds)', () => {
  // Short, wide tile so the height bound binds (below MAX) and width does not.
  const osc = computeTileFont(2000, 200, 5.6, 16); // OSCPoint-ish weighted rows
  const timer = computeTileFont(2000, 200, 1.6, 16); // StageTimer single lead row
  assert.ok(osc < timer, `5.6-row ${osc} should be < 1.6-row ${timer}`);
});

test('lead-weighting: a lead-weighted longest row returns a smaller font', () => {
  const rows = 3;
  const len = 20;
  const asLead = computeTileFont(600, 2000, rows, len * LEAD_ROW_EM);
  const asPlain = computeTileFont(600, 2000, rows, len);
  assert.ok(asLead < asPlain, `lead ${asLead} should be < plain ${asPlain}`);
});

test('longer longest-row -> smaller font at identical dims (width binds)', () => {
  const longRow = computeTileFont(600, 2000, 3, 40);
  const shortRow = computeTileFont(600, 2000, 3, 10);
  assert.ok(longRow < shortRow, `long ${longRow} should be < short ${shortRow}`);
});

test('degenerate inputs -> MIN_TILE_FONT, never NaN/0/negative/throw', () => {
  for (const f of [
    computeTileFont(0, 300, 5.6, 16),
    computeTileFont(300, 0, 5.6, 16),
    computeTileFont(-10, 300, 5.6, 16),
    computeTileFont(300, -10, 5.6, 16),
    computeTileFont(NaN, 300, 5.6, 16),
    computeTileFont(300, NaN, 5.6, 16),
    computeTileFont(300, 300, 0, 16),
    computeTileFont(300, 300, -1, 16),
    computeTileFont(300, 300, NaN, 16)
  ]) {
    assert.equal(f, MIN_TILE_FONT);
    assert.ok(Number.isFinite(f) && f > 0);
  }
});

test('longestRowLen < 1 falls back to default 16, never NaN', () => {
  const f = computeTileFont(1000, 1000, 3, 0);
  assert.ok(Number.isFinite(f) && f >= MIN_TILE_FONT && f <= MAX_TILE_FONT);
  assert.equal(f, computeTileFont(1000, 1000, 3, 16));
});

test('aspect sweep: 1/2/3/4/6 tiles, 4:3 case <= 16:9 case, all within [MIN,MAX]', () => {
  const rows = 5.6; // most-demanding readout weighting
  const len = 18;
  for (const n of [1, 2, 3, 4, 6]) {
    const { cols, rows: gridRows } = multiviewGrid(n);
    // 16:9 root
    const w169 = 1920;
    const h169 = 1080;
    const f169 = computeTileFont(w169 / cols, h169 / gridRows, rows, len);
    // 4:3 narrow root (same height, narrower width)
    const w43 = 1440;
    const h43 = 1080;
    const f43 = computeTileFont(w43 / cols, h43 / gridRows, rows, len);
    assert.ok(f169 >= MIN_TILE_FONT && f169 <= MAX_TILE_FONT, `16:9 n=${n} in range`);
    assert.ok(f43 >= MIN_TILE_FONT && f43 <= MAX_TILE_FONT, `4:3 n=${n} in range`);
    assert.ok(f43 <= f169, `4:3 n=${n} (${f43}) should be <= 16:9 (${f169})`);
  }
});
// --- v0.5.2 filename line (fileLines) ---
const {
  FILE_FONT_EM,
  FILE_LINE_HEIGHT,
  FILE_FONT_MIN_PX
} = require('../src/renderer/shared/format.js');
const BASE_ROWS = 5.6;
const baseEm = (rows) => NAME_ROW_EM + NAME_BOX_EM + rows * ROW_LINE_EM;
// CSS-matching painted height (px) of the whole tile column for font f.
const paintedHeight = (f, rows, withFile) =>
  f * baseEm(rows) + (withFile ? Math.max(FILE_FONT_EM * f, FILE_FONT_MIN_PX) * FILE_LINE_HEIGHT : 0);
test('fileLines omitted/0/invalid equals the four-argument result', () => {
  const base = computeTileFont(600, 400, BASE_ROWS, 16);
  for (const v of [undefined, 0, NaN, -1, 2, '1', null]) {
    assert.equal(computeTileFont(600, 400, BASE_ROWS, 16, v), base);
  }
});
test('fileLines=1 is <= fileLines=0 and strictly smaller when height binds', () => {
  const without = computeTileFont(2000, 300, BASE_ROWS, 16, 0);
  const withFile = computeTileFont(2000, 300, BASE_ROWS, 16, 1);
  assert.ok(withFile < without, `${withFile} < ${without}`);
  assert.ok(computeTileFont(300, 2000, 3, 40, 1) <= computeTileFont(300, 2000, 3, 40, 0));
});
test('floor-binding case (f ~ 12) fits the height budget', () => {
  const h = 12 * baseEm(BASE_ROWS) + 9 * FILE_LINE_HEIGHT;
  const f = computeTileFont(5000, h, BASE_ROWS, 16, 1);
  assert.ok(f < FILE_FONT_MIN_PX / FILE_FONT_EM);
  assert.ok(paintedHeight(f, BASE_ROWS, true) <= h + 1e-9);
  assert.ok(Math.abs(f - 12) < 1e-9);
});
test('continuous and non-decreasing in height across the floor switch', () => {
  let prev = computeTileFont(5000, 100, BASE_ROWS, 16, 1);
  for (let h = 100; h <= 600; h += 0.5) {
    const f = computeTileFont(5000, h, BASE_ROWS, 16, 1);
    assert.ok(f >= prev - 1e-9, `non-decreasing at h=${h}`);
    assert.ok(f - prev < 0.5, `no jump at h=${h}`);
    prev = f;
  }
});
test('no clip with a filename line for 1/2/3/4/6 cards at 16:9 and 4:3', () => {
  for (const [W, H] of [[1920, 1080], [1024, 768]]) {
    for (const n of [1, 2, 3, 4, 6]) {
      const { cols, rows } = multiviewGrid(n);
      const tw = W / cols - 2;
      const th = H / rows - 2;
      const f = computeTileFont(tw, th, BASE_ROWS, 18, 1);
      if (f > MIN_TILE_FONT) {
        assert.ok(paintedHeight(f, BASE_ROWS, true) <= th + 1e-9, `n=${n} ${W}x${H}`);
      }
    }
  }
});
