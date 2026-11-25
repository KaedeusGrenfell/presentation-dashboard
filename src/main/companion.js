/*
 * Companion HTTP client. Pure of Electron so it is unit-testable with
 * node --test against test/mock-companion.js.
 *
 * Endpoints (read-only):
 *   GET /api/connections                         -> JSON array of connections
 *   GET /api/variable/<label>/<name>/value       -> plain text value
 */
'use strict';

const DEFAULT_PORT = 8000;
const FETCH_TIMEOUT_MS = 750;

/** Typed error so callers can branch on an invalid host string. */
class HostError extends Error {
  constructor(message) {
    super(message);
    this.name = 'HostError';
    this.code = 'bad-host';
  }
}

/**
 * Typed error for a reachable host returning a malformed /api/connections body
 * (not a JSON array). The poller treats this as a disconnected tick with an
 * empty connections list, per design 2.15.
 */
class BadBodyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BadBodyError';
    this.code = 'bad-body';
  }
}

/**
 * Confirm a usable fetch implementation exists at startup. Electron 31 bundles
 * Node >= 18 so global fetch is present; if a runtime somehow lacks it we try
 * undici, then signal the caller to fall back. Returns the fetch function.
 */
function resolveFetch() {
  if (typeof fetch === 'function') return fetch;
  try {
    // eslint-disable-next-line global-require
    const undici = require('undici');
    if (undici && typeof undici.fetch === 'function') return undici.fetch;
  } catch (_) {
    /* undici not available */
  }
  return null;
}

/**
 * Normalise a user-entered host string into `host:port`.
 * - trims whitespace
 * - rejects empty, internal spaces, and any scheme (http://, etc.)
 * - appends the default port 8000 when no port is supplied
 * - validates the port is an integer in 1..65535
 * Throws HostError on any invalid input.
 */
function normaliseHost(input) {
  if (typeof input !== 'string') throw new HostError('host must be a string');
  const trimmed = input.trim();
  if (trimmed === '') throw new HostError('host is empty');
  if (/\s/.test(trimmed)) throw new HostError('host contains spaces');
  if (/:\/\//.test(trimmed) || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new HostError('host must not include a scheme');
  }

  // Split host and optional port on the LAST colon (host part has no colon for
  // IPv4/hostnames; bare IPv6 is out of scope for this LAN tool).
  let host = trimmed;
  let port = DEFAULT_PORT;
  const idx = trimmed.lastIndexOf(':');
  if (idx !== -1) {
    host = trimmed.slice(0, idx);
    const portStr = trimmed.slice(idx + 1);
    if (portStr === '') throw new HostError('port is empty');
    if (!/^\d+$/.test(portStr)) throw new HostError('port must be numeric');
    port = Number(portStr);
  }

  if (host === '') throw new HostError('host part is empty');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HostError('port out of range (1-65535)');
  }
  return `${host}:${port}`;
}

/** Internal: a single fetch with an AbortController timeout. */
async function timedFetch(url) {
  const f = resolveFetch();
  if (!f) throw new Error('fetch unavailable');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await f(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch and parse /api/connections. Throws on non-200/network error so the
 * poller can flip to disconnected. A non-array JSON body is a BadBodyError so
 * the poller treats the tick as disconnected with an empty connections list,
 * per design 2.15 (non-array → empty list + connected:false).
 */
async function fetchConnections(host) {
  const res = await timedFetch(`http://${host}/api/connections`);
  if (!res.ok) throw new Error(`connections HTTP ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body)) {
    throw new BadBodyError('connections body is not an array');
  }
  return body;
}

/**
 * Fetch a single variable's value as trimmed text. Returns '' on ANY failure
 * (network, timeout, non-200) so it never throws into a poll tick.
 */
async function fetchVariable(host, label, name) {
  try {
    const url =
      `http://${host}/api/variable/` +
      `${encodeURIComponent(label)}/${encodeURIComponent(name)}/value`;
    const res = await timedFetch(url);
    if (!res.ok) return '';
    const text = await res.text();
    return typeof text === 'string' ? text.trim() : '';
  } catch (_) {
    return '';
  }
}

module.exports = {
  DEFAULT_PORT,
  FETCH_TIMEOUT_MS,
  HostError,
  BadBodyError,
  resolveFetch,
  normaliseHost,
  fetchConnections,
  fetchVariable
};
