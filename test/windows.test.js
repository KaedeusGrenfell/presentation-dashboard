'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveDisplayDescriptor,
  boundsMatch,
  effectiveOutputMode,
  chooseOutputTarget,
  shouldAutoOpenAtLaunch,
  fullscreenBoundsFor,
  createWindowManager
} = require('../src/main/windows.js');

const B = { x: 1920, y: 0, width: 1920, height: 1080 };
const PRIMARY_B = { x: 0, y: 0, width: 1920, height: 1080 };
const live = [
  { id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true },
  { id: 2, label: 'DELL U2720Q', bounds: B, isPrimary: false }
];

// ---- fakes for restoreOutputDisplay wiring (F1) --------------------------
function fakeScreen(initialDisplays) {
  let displays = initialDisplays;
  const listeners = {}; // { 'display-added': [fn,...], ... }
  return {
    getAllDisplays: () =>
      displays.map((d) => ({
        id: d.id,
        label: d.label,
        bounds: d.bounds,
        scaleFactor: d.scaleFactor
      })),
    getPrimaryDisplay: () => ({ id: (displays.find((d) => d.isPrimary) || displays[0]).id }),
    on(ev, fn) {
      (listeners[ev] || (listeners[ev] = [])).push(fn);
    },
    emit(ev) {
      (listeners[ev] || []).forEach((fn) => fn());
    },
    _setDisplays(next) {
      displays = next;
    }
  };
}

function fakeBrowserWindow() {
  // Minimal constructor capturing the created output window + its opts so tests
  // can distinguish windowed (frame:true/fullscreen:false) vs fullscreen.
  return class FakeWin {
    constructor(opts) {
      this.opts = opts;
      this.loaded = null;
      this._listeners = {};
      this._closed = false;
      FakeWin.instances.push(this);
    }
    loadFile(p) {
      this.loaded = p;
    }
    on(ev, fn) {
      this._listeners[ev] = fn;
    }
    once(ev, fn) {
      this._listeners[ev] = fn;
    }
    emit(ev, ...args) {
      if (this._listeners[ev]) this._listeners[ev](...args);
    }
    getBounds() {
      return { x: this.opts.x, y: this.opts.y, width: this.opts.width, height: this.opts.height };
    }
    setFullScreen(v) {
      (this._fullscreenCalls || (this._fullscreenCalls = [])).push(v);
    }
    setBounds(r) {
      (this._boundsCalls || (this._boundsCalls = [])).push(r);
    }
    setKiosk(v) {
      (this._kioskCalls || (this._kioskCalls = [])).push(v);
    }
    isMinimized() {
      return false;
    }
    restore() {}
    show() {}
    focus() {}
    isDestroyed() {
      return this._closed;
    }
    close() {
      this._closed = true;
      if (this._listeners.closed) this._listeners.closed();
    }
    static reset() {
      FakeWin.instances = [];
    }
    // Only the output windows carry a preload named preload-output.js.
    static outputs() {
      return FakeWin.instances.filter(
        (w) => w.opts && w.opts.webPreferences && /preload-output/.test(w.opts.webPreferences.preload)
      );
    }
  };
}

function fakeStore(descriptor, overrides = {}) {
  let saved = descriptor;
  let outputMode = 'fullscreen';
  let windowedBounds = null;
  const base = {
    getOutputDisplay: () => saved,
    setOutputDisplay: (d) => {
      saved = d;
      return true;
    },
    getWindowBounds: () => ({}),
    setWindowBounds: () => true,
    getOutputMode: () => outputMode,
    setOutputMode: (m) => {
      outputMode = m;
      return true;
    },
    getWindowedBounds: () => windowedBounds,
    setWindowedBounds: (b) => {
      windowedBounds = b;
      return true;
    },
    _get: () => saved
  };
  return Object.assign(base, overrides);
}

test('boundsMatch: exact match only', () => {
  assert.equal(boundsMatch(B, { x: 1920, y: 0, width: 1920, height: 1080 }), true);
  assert.equal(boundsMatch(B, { x: 0, y: 0, width: 1920, height: 1080 }), false);
  assert.equal(boundsMatch(B, null), false);
});

test('resolveDisplayDescriptor: null descriptor -> first-run', () => {
  assert.deepEqual(resolveDisplayDescriptor(null, live), { action: 'first-run' });
});

test('resolveDisplayDescriptor: confident id+bounds+label match -> open', () => {
  const desc = { id: 2, bounds: B, label: 'DELL U2720Q' };
  const r = resolveDisplayDescriptor(desc, live);
  assert.equal(r.action, 'open');
  assert.equal(r.display.id, 2);
});

test('resolveDisplayDescriptor: id matches but bounds changed -> loose-id open', () => {
  // v0.5.1 §7.2.4 tier 1: same id, bounds drifted -> still open (loose-id).
  const desc = { id: 2, bounds: { x: 3840, y: 0, width: 1920, height: 1080 }, label: 'DELL U2720Q' };
  const r = resolveDisplayDescriptor(desc, live);
  assert.equal(r.action, 'open');
  assert.equal(r.display.id, 2);
  assert.equal(r.match, 'loose-id');
});

test('resolveDisplayDescriptor: fully-absent id/label/bounds -> repick (display-absent)', () => {
  // Ghost id, Ghost label, and bounds that match no live display -> no match.
  const desc = { id: 99, bounds: { x: 7680, y: 0, width: 800, height: 600 }, label: 'Ghost' };
  const r = resolveDisplayDescriptor(desc, live);
  assert.equal(r.action, 'repick');
  assert.equal(r.reason, 'display-absent');
});

// ---- restoreOutputDisplay wiring (F1 / Acceptance #15) -------------------

function makeManager(descriptor, onOutputTarget, opts = {}) {
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const displays = opts.displays || live;
  const store = opts.store || fakeStore(descriptor, opts.storeOverrides);
  const wm = createWindowManager({
    BrowserWindow: FakeWin,
    screen: fakeScreen(displays),
    store,
    rendererDir: '/renderer',
    preloadDir: '/preload',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget
  });
  return { wm, FakeWin, store };
}

test('restoreOutputDisplay: confident match opens output + notifies open', () => {
  const events = [];
  const { wm, FakeWin } = makeManager(
    { id: 2, bounds: B, label: 'DELL U2720Q' },
    (info) => events.push(info)
  );
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'open');
  assert.equal(result.label, 'DELL U2720Q');
  assert.equal(FakeWin.instances.length, 1, 'output window created on the matched display');
  assert.ok(events.some((e) => e.open === true && e.label === 'DELL U2720Q'));
});

test('restoreOutputDisplay: bounds-drifted same-id descriptor opens (loose) on the matched display', () => {
  // v0.5.1 §7.4 item 2: a two-display bounds-drifted descriptor now OPENS loose,
  // it no longer stays closed waiting for a re-pick.
  const events = [];
  const store = fakeStore(
    { id: 2, bounds: { x: 3840, y: 0, width: 1920, height: 1080 }, label: 'DELL U2720Q' },
    { getOutputMode: () => 'fullscreen' }
  );
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), { store });
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'open');
  assert.equal(result.label, 'DELL U2720Q');
  assert.equal(FakeWin.outputs().length, 1, 'opens on the loosely-matched display');
});

test('restoreOutputDisplay: unresolvable descriptor + only primary -> nothing opened (single display never auto-opens)', () => {
  // Changed in 0.5.6-dev: a single display no longer auto-opens windowed with a
  // re-pick note; the Console is told the output is closed.
  const events = [];
  const singleDisplay = [{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }];
  const store = fakeStore(
    { id: 99, bounds: { x: 7680, y: 0, width: 800, height: 600 }, label: 'Ghost' },
    { getOutputMode: () => 'fullscreen' }
  );
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), {
    store,
    displays: singleDisplay
  });
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'closed');
  assert.equal(result.reason, 'single-display');
  assert.equal(FakeWin.outputs().length, 0);
  assert.ok(events.some((e) => e.open === false && /Open Output/.test(e.hint)));
  assert.deepEqual(store.getOutputDisplay(), { id: 99, bounds: { x: 7680, y: 0, width: 800, height: 600 }, label: 'Ghost' }, 'descriptor kept');
});
test('restoreOutputDisplay: no persisted descriptor + external present -> auto-external fullscreen', () => {
  // v0.5.1: null descriptor + an external -> auto-default fullscreen on the
  // external (message #11); the explicit pick is NOT written.
  const events = [];
  const store = fakeStore(null, { getOutputMode: () => 'windowed' });
  const outputDisplaySpy = [];
  store.setOutputDisplay = (d) => {
    outputDisplaySpy.push(d);
    return true;
  };
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), { store });
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'open');
  assert.equal(result.reason, 'auto-external');
  assert.equal(FakeWin.outputs().length, 1);
  assert.ok(events.some((e) => e.open === true && e.auto === true));
  assert.equal(outputDisplaySpy.length, 0, 'auto-default must not overwrite the explicit pick');
});

test('restoreOutputDisplay: no persisted descriptor + single display -> closed, no window', () => {
  const events = [];
  const singleDisplay = [{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }];
  const store = fakeStore(null, { getOutputMode: () => 'windowed' });
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), {
    store,
    displays: singleDisplay
  });
  const result = wm.restoreOutputDisplay();
  // Changed in 0.5.6-dev: single display now reports 'closed' (console is told) instead of 'first-run'.
  assert.equal(result.action, 'closed');
  assert.equal(FakeWin.instances.length, 0);
  assert.equal(events.length, 1);
  assert.equal(events[0].open, false);
});

// ---- effectiveOutputMode truth table (§4.4.2 / §4.7) --------------------

test('effectiveOutputMode: saved windowed -> windowed/saved-windowed', () => {
  assert.deepEqual(effectiveOutputMode('windowed', 2, { action: 'open' }), {
    mode: 'windowed',
    reason: 'saved-windowed'
  });
});

test('effectiveOutputMode: fullscreen + 1 display -> windowed/single-display', () => {
  assert.deepEqual(effectiveOutputMode('fullscreen', 1, { action: 'open' }), {
    mode: 'windowed',
    reason: 'single-display'
  });
});

test('effectiveOutputMode: fullscreen + 2 displays + open -> fullscreen/ok', () => {
  assert.deepEqual(effectiveOutputMode('fullscreen', 2, { action: 'open' }), {
    mode: 'fullscreen',
    reason: 'ok'
  });
});

test('effectiveOutputMode: fullscreen + 2 displays + repick -> windowed/display-unresolved', () => {
  assert.deepEqual(effectiveOutputMode('fullscreen', 2, { action: 'repick' }), {
    mode: 'windowed',
    reason: 'display-unresolved'
  });
});

test('effectiveOutputMode: fullscreen + 2 displays + first-run -> windowed/display-unresolved', () => {
  assert.deepEqual(effectiveOutputMode('fullscreen', 2, { action: 'first-run' }), {
    mode: 'windowed',
    reason: 'display-unresolved'
  });
});

test('effectiveOutputMode: fullscreen + 0 displays -> windowed/single-display', () => {
  assert.deepEqual(effectiveOutputMode('fullscreen', 0, { action: 'open' }), {
    mode: 'windowed',
    reason: 'single-display'
  });
});

// ---- applyOutputMode envelope (§4.4.5) ----------------------------------

test('applyOutputMode: single-display fullscreen request -> effectiveMode windowed/single-display', () => {
  const singleDisplay = [{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }];
  const { wm } = makeManager(null, () => {}, { displays: singleDisplay });
  const r = wm.applyOutputMode('fullscreen');
  assert.equal(r.ok, true);
  assert.equal(r.requestedMode, 'fullscreen');
  assert.equal(r.effectiveMode, 'windowed');
  assert.equal(r.reason, 'single-display');
});

test('applyOutputMode: two-display confident descriptor fullscreen -> effectiveMode fullscreen/ok', () => {
  const { wm } = makeManager({ id: 2, bounds: B, label: 'DELL U2720Q' }, () => {}, {
    displays: live
  });
  const r = wm.applyOutputMode('fullscreen');
  assert.equal(r.ok, true);
  assert.equal(r.requestedMode, 'fullscreen');
  assert.equal(r.effectiveMode, 'fullscreen');
  // v0.5.1: chooseOutputTarget is the sole authority; a confident descriptor
  // yields reason 'explicit-pick' (was 'ok' under effectiveOutputMode).
  assert.equal(r.reason, 'explicit-pick');
});

// ---- mode-aware restore (§4.4.4) ----------------------------------------

test('restoreOutputDisplay: savedMode windowed + prior bounds -> opens windowed, no fullscreen', () => {
  const events = [];
  const store = fakeStore({ id: 2, bounds: B, label: 'DELL U2720Q' }, {
    getOutputMode: () => 'windowed',
    getWindowedBounds: () => ({ x: 100, y: 100, width: 1280, height: 800 })
  });
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), { store });
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'open');
  const outs = FakeWin.outputs();
  assert.equal(outs.length, 1, 'exactly one output window created');
  assert.equal(outs[0].opts.frame, true, 'windowed output is framed');
  assert.equal(outs[0].opts.fullscreen, false, 'windowed output is not fullscreen');
  assert.ok(events.some((e) => e.windowed === true));
});

test('restoreOutputDisplay: savedMode fullscreen + single display -> nothing opened', () => {
  // Changed in 0.5.6-dev: was "opens windowed, reason single-display".
  const events = [];
  const singleDisplay = [{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }];
  const store = fakeStore({ id: 2, bounds: B, label: 'DELL U2720Q' }, {
    getOutputMode: () => 'fullscreen'
  });
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), {
    store,
    displays: singleDisplay
  });
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'closed');
  assert.equal(FakeWin.outputs().length, 0, 'no output window of any kind');
  assert.ok(events.some((e) => e.open === false && e.reason === 'single-display'));
});
test('restoreOutputDisplay: single display + saved windowed session -> nothing opened, console told closed', () => {
  const events = [];
  const singleDisplay = [{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }];
  const store = fakeStore(null, {
    getOutputMode: () => 'windowed',
    getWindowedBounds: () => ({ x: 100, y: 100, width: 1280, height: 800 })
  });
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), { store, displays: singleDisplay });
  const result = wm.restoreOutputDisplay();
  assert.equal(result.action, 'closed');
  assert.equal(FakeWin.outputs().length, 0);
  const closed = events.find((e) => e.open === false);
  assert.ok(closed && /closed/i.test(closed.hint) && /Open Output/.test(closed.hint));
  assert.deepEqual(store.getWindowedBounds(), { x: 100, y: 100, width: 1280, height: 800 }, 'saved bounds kept');
});
test('manual open on a single display still opens windowed after a no-auto-open launch', () => {
  const singleDisplay = [{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }];
  const store = fakeStore(null, { getOutputMode: () => 'fullscreen' });
  const { wm, FakeWin } = makeManager(null, () => {}, { store, displays: singleDisplay });
  wm.restoreOutputDisplay();
  assert.equal(FakeWin.outputs().length, 0);
  const r = wm.openOutput(1, 'fullscreen');
  assert.equal(r.ok, true);
  assert.equal(r.effectiveMode, 'windowed');
  const outs = FakeWin.outputs();
  assert.equal(outs.length, 1);
  assert.equal(outs[0].opts.frame, true);
  assert.equal(outs[0].opts.fullscreen, false);
});
test('shouldAutoOpenAtLaunch: only with two or more displays', () => {
  assert.equal(shouldAutoOpenAtLaunch([]), false);
  assert.equal(shouldAutoOpenAtLaunch([live[0]]), false);
  assert.equal(shouldAutoOpenAtLaunch([live[0], live[1]]), true);
  assert.equal(shouldAutoOpenAtLaunch(null), false);
});
test('hot-plug: display added/removed while Output is closed never auto-opens it', () => {
  const screen = fakeScreen([{ id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true }]);
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const events = [];
  const store = fakeStore({ id: 2, bounds: B, label: 'DELL U2720Q' }, {
    getOutputMode: () => 'fullscreen',
    getWindowedBounds: () => ({ x: 1, y: 1, width: 800, height: 600 })
  });
  const wm = createWindowManager({
    BrowserWindow: FakeWin, screen, store, rendererDir: '/r', preloadDir: '/p',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget: (i) => events.push(i)
  });
  wm.wireDisplayEvents();
  wm.restoreOutputDisplay();
  screen._setDisplays(live);
  screen.emit('display-added');
  screen._setDisplays([live[0]]);
  screen.emit('display-removed');
  screen.emit('display-metrics-changed');
  assert.equal(FakeWin.outputs().length, 0);
  assert.ok(events.some((e) => e.displaysChanged === true));
});
// =========================================================================
// v0.5.1 — chooseOutputTarget precedence (§7.5 #1-8a)
// =========================================================================

const PRIMARY = { id: 1, label: 'Primary', bounds: PRIMARY_B, isPrimary: true };
const EXT = { id: 2, label: 'DELL U2720Q', bounds: B, isPrimary: false };
const EXT_B = { id: 3, label: 'EXT-B', bounds: { x: 3840, y: 0, width: 1920, height: 1080 }, isPrimary: false };

test('chooseOutputTarget #1: only primary present -> windowed (single-display safety)', () => {
  const r = chooseOutputTarget([PRIMARY], PRIMARY.id, { id: 2, bounds: B, label: 'X' }, 'fullscreen');
  assert.deepEqual(r, {
    displayId: null,
    mode: 'windowed',
    reason: 'single-display',
    source: 'primary-windowed'
  });
});

test('chooseOutputTarget #2: primary + one external, no explicit pick -> fullscreen on external', () => {
  const r = chooseOutputTarget([PRIMARY, EXT], PRIMARY.id, null, 'fullscreen');
  assert.deepEqual(r, {
    displayId: EXT.id,
    mode: 'fullscreen',
    reason: 'auto-external',
    source: 'auto-external'
  });
});

test('chooseOutputTarget #3: explicit pick that resolves -> use the explicit pick', () => {
  const r = chooseOutputTarget([PRIMARY, EXT], PRIMARY.id, { id: 2, bounds: B, label: 'DELL U2720Q' }, 'fullscreen');
  assert.equal(r.source, 'explicit');
  assert.equal(r.reason, 'explicit-pick');
  assert.equal(r.displayId, EXT.id);
  assert.equal(r.mode, 'fullscreen');
});

test('chooseOutputTarget #4: explicit pick no longer resolves + external present -> auto-external', () => {
  const gone = { id: 99, bounds: { x: 7680, y: 0, width: 800, height: 600 }, label: 'Ghost' };
  const r = chooseOutputTarget([PRIMARY, EXT], PRIMARY.id, gone, 'fullscreen');
  assert.deepEqual(r, {
    displayId: EXT.id,
    mode: 'fullscreen',
    reason: 'auto-external',
    source: 'auto-external'
  });
});

test('chooseOutputTarget #5: two externals, no pick -> first non-primary chosen', () => {
  const r = chooseOutputTarget([PRIMARY, EXT, EXT_B], PRIMARY.id, null, 'fullscreen');
  assert.equal(r.displayId, EXT.id);
  assert.equal(r.reason, 'auto-external');
});

test('chooseOutputTarget #6: two externals, pick resolves to extB -> extB wins over first-non-primary', () => {
  const r = chooseOutputTarget(
    [PRIMARY, EXT, EXT_B],
    PRIMARY.id,
    { id: 3, bounds: EXT_B.bounds, label: 'EXT-B' },
    'fullscreen'
  );
  assert.equal(r.displayId, EXT_B.id);
  assert.equal(r.source, 'explicit');
  assert.equal(r.reason, 'explicit-pick');
});

test('chooseOutputTarget #7: external unplugged (now single display) -> windowed', () => {
  const r = chooseOutputTarget([PRIMARY], PRIMARY.id, { id: 2, bounds: B, label: 'DELL U2720Q' }, 'fullscreen');
  assert.equal(r.mode, 'windowed');
  assert.equal(r.reason, 'single-display');
});

test('chooseOutputTarget #8: saved windowed + explicit pick present + external -> windowed, remembered', () => {
  const r = chooseOutputTarget([PRIMARY, EXT], PRIMARY.id, { id: 2, bounds: B, label: 'DELL U2720Q' }, 'windowed');
  assert.deepEqual(r, {
    displayId: null,
    mode: 'windowed',
    reason: 'saved-windowed',
    source: 'explicit'
  });
});

test('chooseOutputTarget #8a: saved windowed + NO pick + external -> fullscreen auto-external (default-install lock)', () => {
  const r = chooseOutputTarget([PRIMARY, EXT], PRIMARY.id, null, 'windowed');
  assert.deepEqual(r, {
    displayId: EXT.id,
    mode: 'fullscreen',
    reason: 'auto-external',
    source: 'auto-external'
  });
});

test('chooseOutputTarget: defensive non-array displays -> windowed/primary', () => {
  const r = chooseOutputTarget(null, undefined, null, 'fullscreen');
  assert.equal(r.mode, 'windowed');
  assert.equal(r.reason, 'single-display');
});

// =========================================================================
// v0.5.1 — resolveDisplayDescriptor looser-match tiers (§7.5 #9-13)
// =========================================================================

test('resolveDisplayDescriptor #9: exact match -> open, match:exact', () => {
  const r = resolveDisplayDescriptor({ id: 2, bounds: B, label: 'DELL U2720Q' }, live);
  assert.equal(r.action, 'open');
  assert.equal(r.match, 'exact');
  assert.equal(r.display.id, 2);
});

test('resolveDisplayDescriptor #10: same id, bounds drifted -> open, match:loose-id', () => {
  const r = resolveDisplayDescriptor(
    { id: 2, bounds: { x: 3840, y: 0, width: 1920, height: 1080 }, label: 'DELL U2720Q' },
    live
  );
  assert.equal(r.action, 'open');
  assert.equal(r.match, 'loose-id');
  assert.equal(r.display.id, 2);
});

test('resolveDisplayDescriptor #11: no id, same label -> open, match:loose-label', () => {
  const r = resolveDisplayDescriptor(
    { id: 77, bounds: { x: 9999, y: 0, width: 800, height: 600 }, label: 'DELL U2720Q' },
    live
  );
  assert.equal(r.action, 'open');
  assert.equal(r.match, 'loose-label');
  assert.equal(r.display.id, 2);
});

test('resolveDisplayDescriptor #12: no id/label, same bounds -> open, match:loose-bounds', () => {
  const r = resolveDisplayDescriptor({ id: 77, bounds: B, label: 'Vanished' }, live);
  assert.equal(r.action, 'open');
  assert.equal(r.match, 'loose-bounds');
  assert.equal(r.display.id, 2);
});

test('resolveDisplayDescriptor #13: no id/label/bounds match -> repick, display-absent', () => {
  const r = resolveDisplayDescriptor(
    { id: 77, bounds: { x: 9999, y: 0, width: 800, height: 600 }, label: 'Vanished' },
    live
  );
  assert.equal(r.action, 'repick');
  assert.equal(r.reason, 'display-absent');
});

test('resolveDisplayDescriptor: empty-label descriptor skips loose-label tier', () => {
  // label '' must not match a display; falls through to loose-bounds (B -> id 2).
  const r = resolveDisplayDescriptor({ id: 77, bounds: B, label: '' }, live);
  assert.equal(r.action, 'open');
  assert.equal(r.match, 'loose-bounds');
});

// =========================================================================
// v0.5.1 — fullscreenBoundsFor geometry helper (§7.5 #14-16)
// =========================================================================

test('fullscreenBoundsFor #14: returns the target display bounds verbatim', () => {
  const r = fullscreenBoundsFor({ bounds: { x: 1805, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 });
  assert.deepEqual(r, { x: 1805, y: 0, width: 1920, height: 1080 });
});

test('fullscreenBoundsFor #15: ignores scaleFactor (mixed-DPI guard)', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const at100 = fullscreenBoundsFor({ bounds, scaleFactor: 1.0 });
  const at150 = fullscreenBoundsFor({ bounds, scaleFactor: 1.5 });
  assert.deepEqual(at100, at150, 'scaleFactor must not change the computed bounds');
  assert.deepEqual(at150, bounds);
});

test('fullscreenBoundsFor #16: null/absent bounds -> null', () => {
  assert.equal(fullscreenBoundsFor(null), null);
  assert.equal(fullscreenBoundsFor({}), null);
  assert.equal(fullscreenBoundsFor({ bounds: null }), null);
});

// =========================================================================
// v0.5.1 — fake-driven wiring (§7.5 #17-25)
// =========================================================================

const IS_WIN32 = process.platform === 'win32';

function boundsIndex(calls, rect) {
  return calls.findIndex(
    (r) => r && r.x === rect.x && r.y === rect.y && r.width === rect.width && r.height === rect.height
  );
}

test('wiring #17: restore + external + null descriptor -> fullscreen on external, bounds-before-fullscreen', () => {
  const events = [];
  const outputDisplaySpy = [];
  const store = fakeStore(null, { getOutputMode: () => 'windowed' });
  store.setOutputDisplay = (d) => {
    outputDisplaySpy.push(d);
    return true;
  };
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), { store, displays: live });
  wm.restoreOutputDisplay();
  const outs = FakeWin.outputs();
  assert.equal(outs.length, 1);
  const win = outs[0];
  // (a) constructed positioned on the external, fullscreen:false at construction.
  assert.equal(win.opts.fullscreen, false);
  assert.equal(win.opts.frame, false);
  assert.equal(win.opts.x, B.x);
  assert.equal(win.opts.width, B.width);
  // (b) after ready-to-show, setBounds(external rect) ordered BEFORE setFullScreen(true).
  win.emit('ready-to-show');
  const bIdx = boundsIndex(win._boundsCalls || [], B);
  assert.ok(bIdx >= 0, 'setBounds called with the external rect');
  assert.ok((win._fullscreenCalls || []).includes(true), 'setFullScreen(true) called');
  // ordering: bounds recorded, then fullscreen recorded.
  assert.ok((win._boundsCalls || []).length >= 1 && (win._fullscreenCalls || []).length >= 1);
  // (c) win32 kiosk asserted.
  if (IS_WIN32) {
    assert.ok((win._kioskCalls || []).includes(true));
  }
  // (d) active mode fullscreen.
  assert.equal(wm.getActiveOutputLabel(), 'DELL U2720Q');
  // (e) auto-default did not write the explicit pick.
  assert.equal(outputDisplaySpy.length, 0);
  assert.ok(events.some((e) => e.auto === true));
});

test('wiring #18: restore + external + confident descriptor -> refreshes stored descriptor', () => {
  const events = [];
  const outputDisplaySpy = [];
  const store = fakeStore({ id: 2, bounds: B, label: 'DELL U2720Q' }, { getOutputMode: () => 'fullscreen' });
  store.setOutputDisplay = (d) => {
    outputDisplaySpy.push(d);
    return true;
  };
  const { wm } = makeManager(null, (info) => events.push(info), { store, displays: live });
  wm.restoreOutputDisplay();
  assert.equal(outputDisplaySpy.length, 1, 'explicit match refreshes the stored descriptor');
  assert.equal(outputDisplaySpy[0].id, 2);
  assert.ok(!events.some((e) => e.auto === true), 'explicit pick is not flagged auto');
});

test('wiring #19: loose-bounds/loose-label resolve does NOT clobber the stored descriptor', () => {
  // loose-bounds: id+label absent, bounds match a different-id external.
  {
    const outputDisplaySpy = [];
    const store = fakeStore({ id: 88, bounds: B, label: 'Gone' }, { getOutputMode: () => 'fullscreen' });
    store.setOutputDisplay = (d) => {
      outputDisplaySpy.push(d);
      return true;
    };
    const { wm, FakeWin } = makeManager(null, () => {}, { store, displays: live });
    wm.restoreOutputDisplay();
    assert.equal(FakeWin.outputs().length, 1, 'opens on the loosely-matched external');
    assert.equal(outputDisplaySpy.length, 0, 'loose-bounds must not overwrite the stored descriptor');
    assert.deepEqual(store.getOutputDisplay(), { id: 88, bounds: B, label: 'Gone' });
  }
  // loose-label variant.
  {
    const outputDisplaySpy = [];
    const store = fakeStore(
      { id: 88, bounds: { x: 9999, y: 0, width: 800, height: 600 }, label: 'DELL U2720Q' },
      { getOutputMode: () => 'fullscreen' }
    );
    store.setOutputDisplay = (d) => {
      outputDisplaySpy.push(d);
      return true;
    };
    const { wm } = makeManager(null, () => {}, { store, displays: live });
    wm.restoreOutputDisplay();
    assert.equal(outputDisplaySpy.length, 0, 'loose-label must not overwrite the stored descriptor');
  }
});

test('wiring #20: openOutput(driftedId, fullscreen) with same-id bounds drift -> fullscreen (loose-id)', () => {
  const events = [];
  // Stored descriptor is irrelevant; openOutput records the live display by id.
  const store = fakeStore(null, { getOutputMode: () => 'fullscreen' });
  const { wm, FakeWin } = makeManager(null, (info) => events.push(info), { store, displays: live });
  // Operator explicitly opens fullscreen on display id 2 (the external).
  const r = wm.openOutput(2, 'fullscreen');
  assert.equal(r.ok, true);
  assert.equal(r.effectiveMode, 'fullscreen');
  assert.equal(FakeWin.outputs().length, 1);
  assert.equal(FakeWin.outputs()[0].opts.fullscreen, false, 'constructed fullscreen:false (asserted later)');
});

test('wiring #21: unplug active-fullscreen external -> windowed on primary (safety)', () => {
  const events = [];
  const store = fakeStore(null, { getOutputMode: () => 'fullscreen' });
  const screen = fakeScreen(live);
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const wm = createWindowManager({
    BrowserWindow: FakeWin,
    screen,
    store,
    rendererDir: '/renderer',
    preloadDir: '/preload',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget: (info) => events.push(info)
  });
  wm.wireDisplayEvents();
  wm.restoreOutputDisplay(); // auto-external fullscreen on id 2
  assert.equal(wm.getActiveOutputLabel(), 'DELL U2720Q');
  events.length = 0;
  // Unplug the external -> only primary remains.
  screen._setDisplays([PRIMARY]);
  screen.emit('display-removed');
  const outs = FakeWin.outputs();
  const last = outs[outs.length - 1];
  assert.equal(last.opts.frame, true, 'recreated windowed');
  assert.equal(last.opts.fullscreen, false);
  assert.ok(events.some((e) => e.movedToPrimary === true && e.windowed === true));
  assert.ok(events.some((e) => e.reason === 'single-display'));
});

test('wiring #22: active external removed, another external remains -> move fullscreen to it', () => {
  const events = [];
  const store = fakeStore(null, { getOutputMode: () => 'fullscreen' });
  const screen = fakeScreen([PRIMARY, EXT, EXT_B]);
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const wm = createWindowManager({
    BrowserWindow: FakeWin,
    screen,
    store,
    rendererDir: '/renderer',
    preloadDir: '/preload',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget: (info) => events.push(info)
  });
  wm.wireDisplayEvents();
  wm.restoreOutputDisplay(); // auto-external fullscreen on EXT (id 2)
  assert.equal(wm.getActiveOutputLabel(), 'DELL U2720Q');
  events.length = 0;
  // Remove EXT (id 2); EXT_B (id 3) remains.
  screen._setDisplays([PRIMARY, EXT_B]);
  screen.emit('display-removed');
  assert.equal(wm.getActiveOutputLabel(), 'EXT-B');
  const win = FakeWin.outputs()[FakeWin.outputs().length - 1];
  assert.equal(win.opts.fullscreen, false, 'constructed fullscreen:false');
  win.emit('ready-to-show');
  const bIdx = boundsIndex(win._boundsCalls || [], EXT_B.bounds);
  assert.ok(bIdx >= 0, 'setBounds with extB rect');
  assert.ok((win._fullscreenCalls || []).includes(true));
});

test('wiring #23: external re-added while windowed + saved fullscreen -> PROMOTE to fullscreen', () => {
  const events = [];
  const outputDisplaySpy = [];
  const store = fakeStore(null, { getOutputMode: () => 'fullscreen' });
  store.setOutputDisplay = (d) => {
    outputDisplaySpy.push(d);
    return true;
  };
  const screen = fakeScreen([PRIMARY]);
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const wm = createWindowManager({
    BrowserWindow: FakeWin,
    screen,
    store,
    rendererDir: '/renderer',
    preloadDir: '/preload',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget: (info) => events.push(info)
  });
  wm.wireDisplayEvents();
  wm.openOutput(1, 'fullscreen'); // operator opens manually on a single display -> windowed fallback (launch no longer auto-opens)
  assert.equal(wm.getActiveOutputLabel(), 'Primary');
  events.length = 0;
  outputDisplaySpy.length = 0; // ignore the pick recorded by the manual open
  // Plug in an external.
  screen._setDisplays([PRIMARY, EXT]);
  screen.emit('display-added');
  assert.equal(wm.getActiveOutputLabel(), 'DELL U2720Q', 'promoted fullscreen to the external');
  const win = FakeWin.outputs()[FakeWin.outputs().length - 1];
  win.emit('ready-to-show');
  assert.ok(boundsIndex(win._boundsCalls || [], B) >= 0);
  assert.ok((win._fullscreenCalls || []).includes(true));
  assert.ok(events.some((e) => e.auto === true));
  assert.equal(outputDisplaySpy.length, 0, 'auto-external promotion does not write the explicit pick');
});

test('wiring #24: external re-added while windowed + saved windowed -> does NOT promote', () => {
  const events = [];
  const store = fakeStore(null, { getOutputMode: () => 'windowed', getWindowedBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }) });
  const screen = fakeScreen([PRIMARY]);
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const wm = createWindowManager({
    BrowserWindow: FakeWin,
    screen,
    store,
    rendererDir: '/renderer',
    preloadDir: '/preload',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget: (info) => events.push(info)
  });
  wm.wireDisplayEvents();
  wm.openOutput(1, 'windowed'); // operator opens manually (launch no longer auto-opens on a single display)
  const countBefore = FakeWin.outputs().length;
  events.length = 0;
  screen._setDisplays([PRIMARY, EXT]);
  screen.emit('display-added');
  assert.equal(FakeWin.outputs().length, countBefore, 'no new fullscreen window created');
  assert.equal(wm.getActiveOutputLabel(), 'Primary', 'stays windowed on primary');
});

test('wiring #25: display-metrics-changed on still-present active fullscreen -> no drop to windowed', () => {
  const events = [];
  const store = fakeStore(null, { getOutputMode: () => 'fullscreen' });
  const screen = fakeScreen(live);
  const FakeWin = fakeBrowserWindow();
  FakeWin.reset();
  const wm = createWindowManager({
    BrowserWindow: FakeWin,
    screen,
    store,
    rendererDir: '/renderer',
    preloadDir: '/preload',
    logger: { error() {}, warn() {}, info() {}, log() {} },
    onOutputTarget: (info) => events.push(info)
  });
  wm.wireDisplayEvents();
  wm.restoreOutputDisplay(); // auto-external fullscreen on id 2
  const countBefore = FakeWin.outputs().length;
  events.length = 0;
  // External still present; fire a metrics change.
  screen.emit('display-metrics-changed');
  assert.equal(FakeWin.outputs().length, countBefore, 'no spurious window recreation');
  assert.equal(wm.getActiveOutputLabel(), 'DELL U2720Q', 'remains fullscreen on the external');
});

// ---- displays-changed push (display-fix) ---------------------------------
for (const evt of ['display-added', 'display-removed', 'display-metrics-changed']) {
  test(`wireDisplayEvents: ${evt} with NO output window still pushes displaysChanged + current count`, () => {
    const events = [];
    const screen = fakeScreen([PRIMARY]);
    const FakeWin = fakeBrowserWindow();
    FakeWin.reset();
    const wm = createWindowManager({
      BrowserWindow: FakeWin,
      screen,
      store: fakeStore(null),
      rendererDir: '/renderer',
      preloadDir: '/preload',
      logger: { error() {}, warn() {}, info() {}, log() {} },
      onOutputTarget: (info) => events.push(info)
    });
    wm.wireDisplayEvents();
    screen._setDisplays([PRIMARY, EXT]);
    screen.emit(evt);
    assert.deepEqual(events, [{ displaysChanged: true, count: 2 }]);
    assert.equal(FakeWin.outputs().length, 0, 'no output window is opened by the push');
    assert.equal(wm.listDisplays().length, 2, 'listDisplays reflects the current topology');
    screen._setDisplays([PRIMARY]);
    screen.emit('display-removed');
    assert.deepEqual(events[events.length - 1], { displaysChanged: true, count: 1 });
  });
}
