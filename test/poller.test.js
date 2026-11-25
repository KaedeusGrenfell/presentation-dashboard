'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPoller } = require('../src/main/poller.js');
const companion = require('../src/main/companion.js');
const { createMockCompanion } = require('./mock-companion.js');

function silentLogger() {
  return { error() {}, warn() {}, info() {}, log() {} };
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

test('single poller: request rate is identical with 1 vs 2 subscribers (Acceptance #14)', async () => {
  const mock = createMockCompanion();
  const host = await mock.listen();

  // A couple of monitored cards so each tick fetches connections + time + vars.
  const cards = [
    { id: 'c1', connectionLabel: 'LOQ4', title: 'Main', customVariables: [] },
    { id: 'c2', connectionLabel: 'MBP1_stagetimer', title: 'Timer', customVariables: [] }
  ];

  const poller = createPoller({
    companion,
    getCards: () => cards,
    logger: silentLogger()
  });

  try {
    // One subscriber, let it settle, then measure a clean window.
    const unsub1 = poller.subscribe(() => {});
    poller.start(host);
    await delay(500); // settle the kick-off tick
    mock.resetCounts();
    await delay(2100); // ~2 full ticks
    const oneSub = mock.totalRequests;
    assert.ok(oneSub > 0, 'expected requests to have been made with one subscriber');

    // Add a SECOND subscriber; measure the same length of time.
    const unsub2 = poller.subscribe(() => {});
    mock.resetCounts();
    await delay(2100);
    const twoSub = mock.totalRequests;

    // The request volume must not scale with subscriber count: identical within
    // a +/-1 tolerance for tick-boundary jitter. The key property is "equal
    // across subscriber counts", proving no second poller spawned.
    const perTick = oneSub / 2; // rough requests-per-tick
    assert.ok(
      Math.abs(twoSub - oneSub) <= Math.ceil(perTick) + 1,
      `request counts should match regardless of subscriber count: 1-sub=${oneSub} 2-sub=${twoSub}`
    );

    // And there is exactly one interval running.
    assert.equal(poller.isRunning(), true);

    unsub1();
    unsub2();
  } finally {
    poller.stop();
    await mock.close();
  }
});

test('subscribe immediately replays the cached latest snapshot (first-paint)', async () => {
  const mock = createMockCompanion();
  const host = await mock.listen();
  const cards = [{ id: 'c1', connectionLabel: 'LOQ4', title: 'Main', customVariables: [] }];
  const poller = createPoller({ companion, getCards: () => cards, logger: silentLogger() });
  try {
    poller.start(host);
    await delay(400); // let a tick land
    let received = null;
    poller.subscribe((snap) => {
      received = received || snap; // first call = immediate replay
    });
    assert.ok(received, 'new subscriber should receive an immediate snapshot');
    assert.equal(typeof received.timeOfDay, 'string');
  } finally {
    poller.stop();
    await mock.close();
  }
});

test('buildSnapshotSubset: ordered tiles with title||label, live moduleId, availability', async () => {
  const mock = createMockCompanion();
  const host = await mock.listen();
  const cards = [
    { id: 'c1', connectionLabel: 'LOQ4', title: 'MAIN PPT', customVariables: [] },
    { id: 'c2', connectionLabel: 'MBP1_stagetimer', title: '', customVariables: [] },
    { id: 'c3', connectionLabel: 'GHOST', title: 'Dead', customVariables: [] } // not in live list
  ];
  const poller = createPoller({ companion, getCards: () => cards, logger: silentLogger() });
  try {
    poller.start(host);
    await delay(600); // let at least one tick populate sources

    const subset = poller.buildSnapshotSubset(['c1', 'c2', 'c3'], cards);
    assert.equal(subset.length, 3);

    // order preserved
    assert.equal(subset[0].cardId, 'c1');
    assert.equal(subset[1].cardId, 'c2');
    assert.equal(subset[2].cardId, 'c3');

    // title || connectionLabel
    assert.equal(subset[0].title, 'MAIN PPT');
    assert.equal(subset[1].title, 'MBP1_stagetimer'); // empty title -> label

    // live moduleId resolved from connections
    assert.equal(subset[0].moduleId, 'zinc-oscpoint');
    assert.ok(subset[1].moduleId.includes('stagetimer'));

    // available tiles have values
    assert.equal(subset[0].available, true);
    assert.equal(subset[0].values.mediaRemainingFormatted, '00:03:21');

    // unavailable tile: cleared values
    assert.equal(subset[2].available, false);
    assert.deepEqual(subset[2].values, {});
  } finally {
    poller.stop();
    await mock.close();
  }
});

test('buildSnapshotSubset: full readout — all six OSCPoint keys + timer1_time present, absent -> {} (§4.5.1)', async () => {
  const mock = createMockCompanion();
  const host = await mock.listen();
  const cards = [
    { id: 'c1', connectionLabel: 'LOQ4', title: 'MAIN PPT', customVariables: [] },
    { id: 'c2', connectionLabel: 'MBP1_stagetimer', title: 'Timer', customVariables: [] },
    { id: 'c3', connectionLabel: 'GHOST', title: 'Dead', customVariables: [] }
  ];
  const poller = createPoller({ companion, getCards: () => cards, logger: silentLogger() });
  try {
    poller.start(host);
    await delay(600); // let a tick populate sources

    const subset = poller.buildSnapshotSubset(['c1', 'c2', 'c3'], cards);
    const [osc, timer, ghost] = subset;

    // OSCPoint tile carries the complete six-key readout for the output window.
    const SIX = [
      'currentSlide',
      'slideCount',
      'mediaDurationTrimmedFormatted',
      'mediaRemainingFormatted',
      'mediaState',
      'state'
    ];
    for (const key of SIX) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(osc.values, key),
        `OSCPoint tile values must carry ${key}`
      );
    }
    assert.equal(osc.values.currentSlide, '3');
    assert.equal(osc.values.slideCount, '42');
    assert.equal(osc.values.state, 'Running');

    // StageTimer tile carries timer1_time.
    assert.ok(Object.prototype.hasOwnProperty.call(timer.values, 'timer1_time'));
    assert.equal(timer.values.timer1_time, '00:12:00');

    // Absent connection: unavailable with an empty values object.
    assert.equal(ghost.available, false);
    assert.deepEqual(ghost.values, {});
  } finally {
    poller.stop();
    await mock.close();
  }
});

test('buildSnapshotSubset: skips selection ids that reference removed cards', () => {
  const poller = createPoller({ companion, getCards: () => [], logger: silentLogger() });
  const subset = poller.buildSnapshotSubset(['missing'], []);
  assert.deepEqual(subset, []);
});

test('non-array /api/connections body -> connected:false + empty list (§2.15)', async () => {
  const { BadBodyError } = companion;
  // Stub companion: fetchConnections throws BadBodyError like a malformed body.
  const stub = {
    fetchConnections: async () => {
      throw new BadBodyError('connections body is not an array');
    },
    fetchVariable: async () => ''
  };
  const poller = createPoller({
    companion: stub,
    getCards: () => [{ id: 'c1', connectionLabel: 'X', title: 'X', customVariables: [] }],
    logger: silentLogger()
  });
  try {
    let last = null;
    poller.subscribe((snap) => {
      last = snap;
    });
    poller.start('127.0.0.1:8000');
    await delay(200);
    const snap = poller.getLatestSnapshot();
    assert.equal(snap.connected, false, 'malformed body must mark the tick disconnected');
    assert.deepEqual(snap.connections, [], 'connections must be an empty list, not stale');
    assert.ok(last, 'subscriber received a snapshot');
  } finally {
    poller.stop();
  }
});
