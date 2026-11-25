/*
 * The SINGLE polling loop + shared in-memory dataStore (design 2.5).
 *
 * Exactly one setInterval(…, 1000) exists while running. Both windows are
 * passive subscribers fed snapshots; there is no renderer-side polling.
 *
 * Dependencies are injected so the poller can be driven headlessly in tests:
 *   - companion: { fetchConnections, fetchVariable } (defaults to ./companion)
 *   - getCards:  () => Card[]  (persisted monitored cards)
 *   - logger:    console-like
 *
 * Subscribers register via subscribe(fn); a new subscriber is IMMEDIATELY
 * replayed the latest cached snapshot (first-paint ordering, design 2.5 NIT-2).
 */
'use strict';

const defaultCompanion = require('./companion.js');
const { fieldsForModule } = require('../renderer/shared/format.js');

const TICK_MS = 1000;
const EMPTY_TOD = '--:--:--';

function emptySnapshot() {
  return {
    host: null,
    connected: false,
    lastError: null,
    timeOfDay: EMPTY_TOD,
    connections: [],
    sources: {},
    updatedAt: Date.now()
  };
}

function createPoller(options = {}) {
  const companion = options.companion || defaultCompanion;
  const getCards = typeof options.getCards === 'function' ? options.getCards : () => [];
  const log = options.logger || console;

  let host = null;
  let timer = null;
  let ticking = false; // overlap guard
  let lastConnected = null; // for connection-status transition detection

  const dataStore = {
    host: null,
    connected: false,
    lastError: null,
    timeOfDay: EMPTY_TOD,
    connections: [],
    sources: {},
    updatedAt: Date.now()
  };
  // Latest snapshot cached for replay on subscribe / getLatestSnapshot.
  let latestSnapshot = emptySnapshot();

  const dataSubscribers = new Set();
  const statusSubscribers = new Set();

  function emitData(snapshot) {
    for (const fn of dataSubscribers) {
      try {
        fn(snapshot);
      } catch (err) {
        log.error('[poller] data subscriber threw:', err && err.message);
      }
    }
  }

  function emitStatus(status) {
    for (const fn of statusSubscribers) {
      try {
        fn(status);
      } catch (err) {
        log.error('[poller] status subscriber threw:', err && err.message);
      }
    }
  }

  function snapshotFromStore() {
    return {
      host: dataStore.host,
      connected: dataStore.connected,
      lastError: dataStore.lastError,
      timeOfDay: dataStore.timeOfDay,
      connections: dataStore.connections,
      sources: dataStore.sources,
      updatedAt: dataStore.updatedAt
    };
  }

  async function tick() {
    if (ticking) return; // previous tick still running
    if (!host) return; // idle until connected
    ticking = true;
    try {
      // 1) connections
      let connections = dataStore.connections;
      try {
        connections = await companion.fetchConnections(host);
        dataStore.connected = true;
        dataStore.lastError = null;
        dataStore.connections = connections;
      } catch (err) {
        dataStore.connected = false;
        dataStore.lastError = err && err.message ? err.message : 'connection failed';
        if (err && err.code === 'bad-body') {
          // Reachable host, malformed (non-array) body: empty list, not stale
          // (design 2.15 — non-array → empty list + connected:false).
          dataStore.connections = [];
          connections = [];
        } else {
          // Network/non-200: keep previous connections (stale).
          connections = dataStore.connections;
        }
      }

      // emit a connection-status transition only when it changes
      if (dataStore.connected !== lastConnected) {
        lastConnected = dataStore.connected;
        emitStatus({ connected: dataStore.connected, host, lastError: dataStore.lastError });
        if (!dataStore.connected) {
          log.warn('[poller] Companion unreachable:', dataStore.lastError);
        }
      }

      // 2) time of day (best-effort)
      const tod = await companion.fetchVariable(host, 'internal', 'time_hms');
      dataStore.timeOfDay = tod || dataStore.timeOfDay || EMPTY_TOD;

      // 3) per monitored card, fetch its module's variables
      const cards = getCards() || [];
      const byLabel = new Map();
      for (const c of connections) {
        if (c && typeof c.label === 'string') byLabel.set(c.label, c);
      }
      // Collect the union of (label -> variable names) to fetch, so two cards
      // sharing a connection don't double-fetch.
      const toFetch = new Map(); // label -> { moduleId, vars:Set }
      for (const card of cards) {
        if (!card || typeof card.connectionLabel !== 'string') continue;
        const conn = byLabel.get(card.connectionLabel);
        if (!conn) continue; // unavailable; renderer shows "connection unavailable"
        const descriptor = fieldsForModule(conn.moduleId);
        const vars =
          descriptor.kind === 'fallback'
            ? (Array.isArray(card.customVariables) ? card.customVariables : [])
            : descriptor.variables;
        if (!toFetch.has(card.connectionLabel)) {
          toFetch.set(card.connectionLabel, {
            moduleId: typeof conn.moduleId === 'string' ? conn.moduleId : '',
            vars: new Set()
          });
        }
        const entry = toFetch.get(card.connectionLabel);
        for (const v of vars) entry.vars.add(v);
      }

      const sources = {};
      await Promise.allSettled(
        Array.from(toFetch.entries()).map(async ([label, entry]) => {
          const names = Array.from(entry.vars);
          const results = await Promise.allSettled(
            names.map((name) => companion.fetchVariable(host, label, name))
          );
          const values = {};
          names.forEach((name, i) => {
            values[name] = results[i].status === 'fulfilled' ? results[i].value : '';
          });
          sources[label] = { moduleId: entry.moduleId, values };
        })
      );
      dataStore.sources = sources;

      // 4) assemble + cache + push
      dataStore.host = host;
      dataStore.updatedAt = Date.now();
      latestSnapshot = snapshotFromStore();
      emitData(latestSnapshot);
    } catch (err) {
      log.error('[poller] unexpected tick error:', err && err.message);
    } finally {
      ticking = false;
    }
  }

  return {
    /** Start/retarget the loop against a host. Idempotent per host. */
    start(newHost) {
      host = newHost;
      dataStore.host = newHost;
      lastConnected = null; // force a status emit on the next tick
      if (!timer) {
        timer = setInterval(tick, TICK_MS);
        if (timer.unref) timer.unref();
      }
      // Kick an immediate tick so first paint doesn't wait a full second.
      tick();
    },
    /** Stop the loop (dashboard stays alive, poller idles). */
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      host = null;
      dataStore.host = null;
    },
    isRunning() {
      return timer !== null;
    },
    /** Subscribe to data snapshots; replays the cached latest immediately. */
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      dataSubscribers.add(fn);
      try {
        fn(latestSnapshot); // immediate replay (first-paint)
      } catch (err) {
        log.error('[poller] replay to new subscriber threw:', err && err.message);
      }
      return () => dataSubscribers.delete(fn);
    },
    /** Subscribe to connection-status transitions. */
    subscribeStatus(fn) {
      if (typeof fn !== 'function') return () => {};
      statusSubscribers.add(fn);
      return () => statusSubscribers.delete(fn);
    },
    getLatestSnapshot() {
      return latestSnapshot;
    },
    getConnections() {
      return dataStore.connections;
    },
    /**
     * Main-side join: cardId -> connectionLabel -> sources[label], producing an
     * ordered array of self-describing tiles for the output window (design 2.5).
     */
    buildSnapshotSubset(outputSelection, cards) {
      const selection = Array.isArray(outputSelection) ? outputSelection : [];
      const cardList = Array.isArray(cards) ? cards : [];
      const cardById = new Map();
      for (const c of cardList) {
        if (c && typeof c.id === 'string') cardById.set(c.id, c);
      }
      const connByLabel = new Map();
      for (const conn of dataStore.connections) {
        if (conn && typeof conn.label === 'string') connByLabel.set(conn.label, conn);
      }

      const tiles = [];
      for (const cardId of selection) {
        const card = cardById.get(cardId);
        if (!card) continue; // selection references a removed card; skip
        const connectionLabel = card.connectionLabel;
        const conn = connByLabel.get(connectionLabel);
        const src = dataStore.sources[connectionLabel];
        // Availability is keyed on the connection being present in the live
        // list (design 2.5/2.6: "connection label absent from the live list").
        // A live-but-not-yet-fetched connection is available with empty values,
        // so the very first output paint does not flash "connection unavailable"
        // for a healthy connection.
        const available = Boolean(conn);
        tiles.push({
          cardId,
          title: card.title || connectionLabel,
          connectionLabel,
          moduleId: conn && typeof conn.moduleId === 'string' ? conn.moduleId : '',
          available,
          values: available && src ? src.values : {}
        });
      }
      return tiles;
    },
    // Exposed for tests/inspection.
    _dataStore: dataStore
  };
}

module.exports = { createPoller, emptySnapshot, TICK_MS };
