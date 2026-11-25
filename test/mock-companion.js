/*
 * Mock Bitfocus Companion HTTP server for headless tests.
 *
 * Serves:
 *   GET /api/connections                    -> canned connection array
 *   GET /api/variable/<label>/<name>/value  -> canned plain-text value
 *
 * Exposes a per-request counter and a per-second bucket counter so the
 * single-poller integration test can prove the request rate is independent of
 * subscriber count.
 */
'use strict';

const http = require('node:http');

// Canned connections: an OSCPoint, a StageTimer, a plain fallback module, and
// one item with a malformed (non-string) moduleId to exercise the guard.
const CONNECTIONS = [
  { label: 'LOQ4', enabled: true, moduleId: 'zinc-oscpoint' },
  { label: 'MBP1_stagetimer', enabled: true, moduleId: 'neodarque-stagetimer2' },
  { label: 'GenericBox', enabled: true, moduleId: 'some-other-module' },
  { label: 'BadModule', enabled: true, moduleId: null }
];

// Canned variable values keyed by `${label}/${name}`.
const VARIABLES = {
  'internal/time_hms': '10:20:30',
  'LOQ4/currentSlide': '3',
  'LOQ4/slideCount': '42',
  'LOQ4/mediaDurationTrimmedFormatted': '00:05:00',
  'LOQ4/mediaRemainingFormatted': '00:03:21',
  'LOQ4/mediaState': 'Playing',
  'LOQ4/state': 'Running',
  'MBP1_stagetimer/timer1_time': '00:12:00',
  'GenericBox/someVar': 'hello'
};

function createMockCompanion() {
  let totalRequests = 0;
  // Per-second bucket: { [secondIndex]: count } relative to server start.
  const startedAt = Date.now();
  const perSecond = Object.create(null);

  const server = http.createServer((req, res) => {
    totalRequests += 1;
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    perSecond[sec] = (perSecond[sec] || 0) + 1;

    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

    if (parts[0] === 'api' && parts[1] === 'connections') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(CONNECTIONS));
      return;
    }

    // /api/variable/<label>/<name>/value
    if (
      parts[0] === 'api' &&
      parts[1] === 'variable' &&
      parts[4] === 'value'
    ) {
      const label = decodeURIComponent(parts[2]);
      const name = decodeURIComponent(parts[3]);
      const key = `${label}/${name}`;
      if (Object.prototype.hasOwnProperty.call(VARIABLES, key)) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(VARIABLES[key]);
      } else {
        // Unknown variable: empty body (Companion returns empty text).
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('');
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  return {
    server,
    listen() {
      return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const { port } = server.address();
          resolve(`127.0.0.1:${port}`);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
    get totalRequests() {
      return totalRequests;
    },
    perSecondCounts() {
      return Object.assign(Object.create(null), perSecond);
    },
    resetCounts() {
      totalRequests = 0;
      for (const k of Object.keys(perSecond)) delete perSecond[k];
    },
    CONNECTIONS,
    VARIABLES
  };
}

module.exports = { createMockCompanion, CONNECTIONS, VARIABLES };
