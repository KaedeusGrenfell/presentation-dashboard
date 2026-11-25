'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerIpc, validateCards, CHANNELS, TITLE_MAX, VAR_NAME_RE } = require('../src/main/ipc.js');

test('validateCards: drops items missing id or connectionLabel', () => {
  const out = validateCards([
    { id: 'a', connectionLabel: 'L1' },
    { id: '', connectionLabel: 'L2' },
    { connectionLabel: 'L3' },
    { id: 'd' },
    null,
    'x'
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
});

test('validateCards: trims and caps title at 60 chars', () => {
  const long = 'x'.repeat(100);
  const out = validateCards([{ id: 'a', connectionLabel: 'L', title: '  ' + long + '  ' }]);
  assert.equal(out[0].title.length, TITLE_MAX);
});

test('validateCards: filters non-string customVariables', () => {
  const out = validateCards([
    { id: 'a', connectionLabel: 'L', customVariables: ['v1', 3, null, 'v2'] }
  ]);
  assert.deepEqual(out[0].customVariables, ['v1', 'v2']);
});

test('VAR_NAME_RE: accepts Companion-style names, rejects bad chars', () => {
  assert.ok(VAR_NAME_RE.test('timer1_time'));
  assert.ok(VAR_NAME_RE.test('media.remaining-formatted'));
  assert.ok(!VAR_NAME_RE.test('has space'));
  assert.ok(!VAR_NAME_RE.test('weird$char'));
  assert.ok(!VAR_NAME_RE.test(''));
});

// ---- new v0.4.0 channels on the fixed allow-list (§4.4.5) ---------------

test('CHANNELS: includes the three new output-mode channels with exact strings', () => {
  assert.equal(CHANNELS.SET_OUTPUT_MODE, 'setOutputMode');
  assert.equal(CHANNELS.LEAVE_FULLSCREEN, 'leaveFullscreen');
  assert.equal(CHANNELS.GET_DISPLAY_COUNT, 'getDisplayCount');
});

// A fake ipcMain storing each handle(channel, fn) so tests can invoke them.
function fakeIpcMain() {
  const handlers = new Map();
  return {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
    invoke(channel, ...args) {
      const fn = handlers.get(channel);
      if (!fn) throw new Error('no handler for ' + channel);
      return fn({}, ...args);
    }
  };
}

function makeIpc(applyResult) {
  const ipcMain = fakeIpcMain();
  let outputMode = 'windowed';
  let applyCalls = 0;
  const store = {
    getOutputMode: () => outputMode,
    setOutputMode: (m) => {
      outputMode = m;
      return true;
    },
    getConfig: () => ({}),
    getCards: () => [],
    getOutputSelection: () => []
  };
  const windowManager = {
    applyOutputMode(mode) {
      applyCalls += 1;
      return applyResult || { ok: true, requestedMode: mode, effectiveMode: mode, reason: 'ok' };
    },
    listDisplays: () => [],
    leaveFullscreen: () => ({ ok: true }),
    openOutput: () => ({ ok: true })
  };
  const poller = { getLatestSnapshot: () => ({}), getConnections: () => [], buildSnapshotSubset: () => [] };
  registerIpc({
    ipcMain,
    store,
    poller,
    windowManager,
    logger: { error() {}, warn() {}, info() {}, log() {} }
  });
  return { ipcMain, store, applyCalls: () => applyCalls };
}

test('SET_OUTPUT_MODE: invalid mode -> bad-mode, state untouched, applyOutputMode not called', async () => {
  const { ipcMain, store, applyCalls } = makeIpc();
  const before = store.getOutputMode();
  const res = await ipcMain.invoke(CHANNELS.SET_OUTPUT_MODE, 'kiosk');
  assert.deepEqual(res, { ok: false, error: 'bad-mode' });
  assert.equal(store.getOutputMode(), before, 'persisted mode must be untouched');
  assert.equal(applyCalls(), 0, 'applyOutputMode must not be called for a bad mode');
});

test('SET_OUTPUT_MODE: valid modes delegate to applyOutputMode and pass the envelope through', async () => {
  for (const mode of ['windowed', 'fullscreen']) {
    const { ipcMain, applyCalls } = makeIpc();
    const res = await ipcMain.invoke(CHANNELS.SET_OUTPUT_MODE, mode);
    assert.equal(res.ok, true);
    assert.equal(res.requestedMode, mode);
    assert.equal(applyCalls(), 1, 'applyOutputMode called exactly once for a valid mode');
  }
});
