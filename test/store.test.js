'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createStore,
  createMemoryBackend,
  normaliseConfig,
  DEFAULTS
} = require('../src/main/store.js');

function silentLogger() {
  return { error() {}, warn() {}, info() {}, log() {} };
}

test('fresh/empty config yields all schema defaults', () => {
  const store = createStore({ backend: createMemoryBackend({}), logger: silentLogger() });
  assert.equal(store.getHost(), 'localhost:8000');
  assert.deepEqual(store.getCards(), []);
  assert.deepEqual(store.getOutputSelection(), []);
  assert.equal(store.getOutputDisplay(), null);
  assert.deepEqual(store.getWindowBounds(), {});
});

test('partial config is repaired: missing keys filled, invalid cards dropped', () => {
  const partial = {
    host: '10.0.0.5:9000',
    cards: [
      { id: 'a', connectionLabel: 'LOQ4', title: 'Main' },
      { id: 'b' }, // missing connectionLabel -> dropped
      { connectionLabel: 'X' }, // missing id -> dropped
      { id: 'c', connectionLabel: 'Y', customVariables: ['v1', 7, 'v2'] }
    ]
    // outputSelection, outputDisplay, windowBounds all absent
  };
  const store = createStore({ backend: createMemoryBackend(partial), logger: silentLogger() });
  assert.equal(store.getHost(), '10.0.0.5:9000');
  const cards = store.getCards();
  assert.equal(cards.length, 2);
  assert.equal(cards[0].id, 'a');
  assert.equal(cards[1].id, 'c');
  assert.deepEqual(cards[1].customVariables, ['v1', 'v2']); // non-string filtered
  assert.equal(cards[0].title, 'Main');
  assert.deepEqual(store.getOutputSelection(), []);
  assert.equal(store.getOutputDisplay(), null);
});

test('outputDisplay:null is accepted without throwing (nullable schema)', () => {
  assert.doesNotThrow(() => {
    const store = createStore({
      backend: createMemoryBackend({ outputDisplay: null }),
      logger: silentLogger()
    });
    assert.equal(store.getOutputDisplay(), null);
  });
});

test('outputDisplay descriptor round-trips', () => {
  const store = createStore({ backend: createMemoryBackend({}), logger: silentLogger() });
  const desc = { id: 123, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, label: 'DELL' };
  assert.equal(store.setOutputDisplay(desc), true);
  assert.deepEqual(store.getOutputDisplay(), desc);
});

test('corrupt config (backend read throws) -> defaults, no throw', () => {
  // Simulate electron-store returning a corrupt store getter.
  const corruptBackend = {
    get store() {
      throw new Error('Unexpected token in JSON');
    },
    get() {
      throw new Error('corrupt');
    },
    set() {}
  };
  let store;
  assert.doesNotThrow(() => {
    store = createStore({ backend: corruptBackend, logger: silentLogger() });
  });
  assert.equal(store.getHost(), DEFAULTS.host);
  assert.deepEqual(store.getCards(), []);
});

test('write failure keeps value in memory and signals persist-failed (false)', () => {
  const store = createStore({
    backend: createMemoryBackend({}, { throwOnWrite: true }),
    logger: silentLogger()
  });
  const ok = store.setCards([{ id: 'a', connectionLabel: 'LOQ4' }]);
  assert.equal(ok, false); // persist failed
  // but the value is kept in the session cache
  assert.equal(store.getCards().length, 1);
  assert.equal(store.getCards()[0].id, 'a');
});

test('successful write returns true and persists', () => {
  const backend = createMemoryBackend({});
  const store = createStore({ backend, logger: silentLogger() });
  assert.equal(store.setHost('1.2.3.4:8000'), true);
  assert.equal(store.getHost(), '1.2.3.4:8000');
  assert.equal(backend.get('host'), '1.2.3.4:8000');
});

test('normaliseConfig: garbage input -> defaults', () => {
  assert.deepEqual(normaliseConfig(null), {
    host: DEFAULTS.host,
    cards: [],
    outputSelection: [],
    outputDisplay: null,
    windowBounds: {},
    outputMode: 'windowed',
    windowedBounds: null
  });
  assert.deepEqual(normaliseConfig('nonsense').cards, []);
});

test('v0.3.0-shaped config (no new keys) normalises to windowed defaults, no throw', () => {
  const v030 = {
    host: '10.0.0.5:9000',
    cards: [{ id: 'a', connectionLabel: 'LOQ4' }],
    outputSelection: ['a'],
    outputDisplay: { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, label: 'DELL' },
    windowBounds: { x: 10, y: 10, width: 800, height: 600 }
    // NO outputMode / windowedBounds
  };
  let store;
  assert.doesNotThrow(() => {
    store = createStore({ backend: createMemoryBackend(v030), logger: silentLogger() });
  });
  assert.equal(store.getOutputMode(), 'windowed');
  assert.equal(store.getWindowedBounds(), null);
});

test('empty config yields the two new keys at their defaults', () => {
  const store = createStore({ backend: createMemoryBackend({}), logger: silentLogger() });
  assert.equal(store.getOutputMode(), 'windowed');
  assert.equal(store.getWindowedBounds(), null);
});

test('invalid outputMode repairs to windowed', () => {
  const store = createStore({
    backend: createMemoryBackend({ outputMode: 'kiosk' }),
    logger: silentLogger()
  });
  assert.equal(store.getOutputMode(), 'windowed');
});

test('malformed windowedBounds repairs to null', () => {
  const store = createStore({
    backend: createMemoryBackend({ windowedBounds: { x: 'a' } }),
    logger: silentLogger()
  });
  assert.equal(store.getWindowedBounds(), null);
});

test('valid windowedBounds round-trips via setWindowedBounds/getWindowedBounds', () => {
  const store = createStore({ backend: createMemoryBackend({}), logger: silentLogger() });
  const bounds = { x: 100, y: 200, width: 1280, height: 800 };
  assert.equal(store.setWindowedBounds(bounds), true);
  assert.deepEqual(store.getWindowedBounds(), bounds);
});

test('persist-failed backend: setOutputMode/setWindowedBounds return false but keep session value', () => {
  const store = createStore({
    backend: createMemoryBackend({}, { throwOnWrite: true }),
    logger: silentLogger()
  });
  assert.equal(store.setOutputMode('fullscreen'), false);
  assert.equal(store.getOutputMode(), 'fullscreen');
  const bounds = { x: 1, y: 2, width: 3, height: 4 };
  assert.equal(store.setWindowedBounds(bounds), false);
  assert.deepEqual(store.getWindowedBounds(), bounds);
});

// --- v0.4.1: blank card title persists as EMPTY STRING (change 3) ---------
// The blank->connectionLabel substitution happens ONLY at render/tile-build
// time, never at store time. A blank descriptor must round-trip as ''.
test('blank card title persists as empty string (never auto-filled with the connection label)', () => {
  const store = createStore({ backend: createMemoryBackend({}), logger: silentLogger() });
  store.setCards([{ id: 'c1', connectionLabel: 'LOQ4', title: '' }]);
  const cards = store.getCards();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, '');
  assert.notEqual(cards[0].title, 'LOQ4');
});
test('missing card title defaults to empty string, not the connection label', () => {
  const store = createStore({ backend: createMemoryBackend({}), logger: silentLogger() });
  store.setCards([{ id: 'c2', connectionLabel: 'PPT2' }]);
  assert.equal(store.getCards()[0].title, '');
});
