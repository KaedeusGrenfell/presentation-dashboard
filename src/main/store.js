/*
 * Persistence layer. The ONLY module that touches electron-store.
 *
 * Exposes typed getters/setters and normalises/repairs a partial or corrupt
 * config on read. A constructor-injection seam (`createStore({ backend })`)
 * lets tests drive the repair/defaults logic with an in-memory backend without
 * Electron's userData directory.
 *
 * electron-store 8.2.0 is CommonJS (the last CJS release); required here.
 */
'use strict';

const DEFAULTS = Object.freeze({
  host: 'localhost:8000',
  cards: [],
  outputSelection: [],
  outputDisplay: null,
  windowBounds: {},
  outputMode: 'windowed',
  windowedBounds: null
});

// JSON-Schema used by electron-store (design 2.6). Every top-level key has a
// default; nullable fields use type arrays; arrays declare items.
const schema = {
  host: { type: 'string', default: 'localhost:8000' },
  cards: {
    type: 'array',
    default: [],
    items: {
      type: 'object',
      required: ['id', 'connectionLabel'],
      properties: {
        id: { type: 'string' },
        connectionLabel: { type: 'string' },
        title: { type: 'string', default: '' },
        customVariables: { type: 'array', items: { type: 'string' }, default: [] }
      },
      additionalProperties: false
    }
  },
  outputSelection: { type: 'array', items: { type: 'string' }, default: [] },
  outputDisplay: {
    type: ['object', 'null'],
    default: null,
    properties: {
      id: { type: 'number' },
      bounds: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          width: { type: 'number' },
          height: { type: 'number' }
        }
      },
      label: { type: 'string' }
    },
    additionalProperties: false
  },
  windowBounds: { type: 'object', default: {} },
  outputMode: { type: 'string', enum: ['fullscreen', 'windowed'], default: 'windowed' },
  windowedBounds: {
    type: ['object', 'null'],
    default: null,
    properties: {
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number' },
      height: { type: 'number' }
    },
    additionalProperties: false
  }
};

/** Drop card items that cannot form a stable binding (design 2.6 / 2.15). */
function sanitiseCards(cards) {
  if (!Array.isArray(cards)) return [];
  const out = [];
  for (const c of cards) {
    if (!c || typeof c !== 'object') continue;
    if (typeof c.id !== 'string' || c.id === '') continue;
    if (typeof c.connectionLabel !== 'string' || c.connectionLabel === '') continue;
    out.push({
      id: c.id,
      connectionLabel: c.connectionLabel,
      title: typeof c.title === 'string' ? c.title : '',
      customVariables: Array.isArray(c.customVariables)
        ? c.customVariables.filter((v) => typeof v === 'string')
        : []
    });
  }
  return out;
}

/** Coerce an arbitrary value to one of the two valid output modes. */
function normaliseOutputMode(mode) {
  return mode === 'fullscreen' || mode === 'windowed' ? mode : DEFAULTS.outputMode;
}

/**
 * Accept a windowedBounds value only when it is an object with finite numeric
 * x/y/width/height; otherwise null (design 4.4.1).
 */
function normaliseWindowedBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  if (
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height)
  ) {
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  }
  return null;
}

/** Repair/normalise an arbitrary parsed object into a valid config. */
function normaliseConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const outputDisplay =
    cfg.outputDisplay && typeof cfg.outputDisplay === 'object'
      ? cfg.outputDisplay
      : null;
  return {
    host: typeof cfg.host === 'string' && cfg.host !== '' ? cfg.host : DEFAULTS.host,
    cards: sanitiseCards(cfg.cards),
    outputSelection: Array.isArray(cfg.outputSelection)
      ? cfg.outputSelection.filter((v) => typeof v === 'string')
      : [],
    outputDisplay,
    windowBounds:
      cfg.windowBounds && typeof cfg.windowBounds === 'object'
        ? cfg.windowBounds
        : {},
    outputMode: normaliseOutputMode(cfg.outputMode),
    windowedBounds: normaliseWindowedBounds(cfg.windowedBounds)
  };
}

/**
 * A minimal in-memory backend matching the subset of the electron-store API we
 * use (get/set/store). Used for tests and as a graceful fallback when disk is
 * not writable. `throwOnWrite` simulates a read-only disk.
 */
function createMemoryBackend(initial, opts = {}) {
  let data = normaliseConfig(initial);
  return {
    get store() {
      return data;
    },
    set store(v) {
      if (opts.throwOnWrite) throw new Error('disk not writable');
      data = v;
    },
    get(key) {
      return data[key];
    },
    set(key, value) {
      if (opts.throwOnWrite) throw new Error('disk not writable');
      data = Object.assign({}, data, { [key]: value });
    }
  };
}

/**
 * Create the store facade.
 * @param {object} [options]
 * @param {object} [options.backend] - an electron-store-like instance (get/set/store).
 *   When omitted, a real electron-store is constructed lazily (Electron runtime).
 * @param {function} [options.logger] - console-like logger (default: console).
 */
function createStore(options = {}) {
  const log = options.logger || console;
  let backend = options.backend || null;

  if (!backend) {
    // Lazy require so unit tests never load electron-store / Electron.
    // eslint-disable-next-line global-require
    const Store = require('electron-store');
    try {
      backend = new Store({ schema, defaults: DEFAULTS });
    } catch (err) {
      // Corrupt config file: electron-store throws on an unparseable JSON.
      // Back it up and start from defaults.
      log.error('[store] config unreadable, backing up and using defaults:', err && err.message);
      backend = backupAndReset(Store, log);
    }
  }

  // In-session cache so a failed disk write still serves the current value.
  let cache = normaliseConfig(safeReadStore(backend, log));

  function persist(key, value) {
    cache = Object.assign({}, cache, { [key]: value });
    try {
      backend.set(key, value);
      return true;
    } catch (err) {
      log.error(`[store] write failed for "${key}" (kept in memory):`, err && err.message);
      return false;
    }
  }

  return {
    schema,
    DEFAULTS,
    getConfig() {
      return Object.assign({}, cache);
    },
    getHost() {
      return cache.host;
    },
    setHost(host) {
      return persist('host', host);
    },
    getCards() {
      return cache.cards.slice();
    },
    setCards(cards) {
      return persist('cards', sanitiseCards(cards));
    },
    getOutputSelection() {
      return cache.outputSelection.slice();
    },
    setOutputSelection(ids) {
      const clean = Array.isArray(ids) ? ids.filter((v) => typeof v === 'string') : [];
      return persist('outputSelection', clean);
    },
    getOutputDisplay() {
      return cache.outputDisplay;
    },
    setOutputDisplay(descriptor) {
      return persist('outputDisplay', descriptor || null);
    },
    getWindowBounds() {
      return Object.assign({}, cache.windowBounds);
    },
    setWindowBounds(bounds) {
      return persist('windowBounds', bounds && typeof bounds === 'object' ? bounds : {});
    },
    getOutputMode() {
      return cache.outputMode;
    },
    setOutputMode(mode) {
      return persist('outputMode', normaliseOutputMode(mode));
    },
    getWindowedBounds() {
      return cache.windowedBounds;
    },
    setWindowedBounds(bounds) {
      return persist('windowedBounds', normaliseWindowedBounds(bounds));
    }
  };
}

/** Read backend.store defensively and repair it. */
function safeReadStore(backend, log) {
  try {
    return normaliseConfig(backend.store);
  } catch (err) {
    log.error('[store] read failed, using defaults:', err && err.message);
    return Object.assign({}, DEFAULTS);
  }
}

/** Back up a corrupt config file to config.bak and return a fresh store. */
function backupAndReset(Store, log) {
  try {
    const path = require('node:path');
    const fs = require('node:fs');
    const { app } = require('electron');
    const userData = app.getPath('userData');
    const cfgPath = path.join(userData, 'config.json');
    if (fs.existsSync(cfgPath)) {
      fs.copyFileSync(cfgPath, path.join(userData, 'config.bak'));
      fs.unlinkSync(cfgPath);
    }
  } catch (err) {
    log.error('[store] backup of corrupt config failed:', err && err.message);
  }
  return new Store({ schema, defaults: DEFAULTS });
}

module.exports = {
  createStore,
  createMemoryBackend,
  normaliseConfig,
  sanitiseCards,
  schema,
  DEFAULTS
};
