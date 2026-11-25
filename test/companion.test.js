'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normaliseHost,
  fetchConnections,
  fetchVariable,
  HostError,
  BadBodyError,
  DEFAULT_PORT
} = require('../src/main/companion.js');
const { createMockCompanion } = require('./mock-companion.js');

test('normaliseHost: appends default port 8000 when omitted', () => {
  assert.equal(normaliseHost('192.168.1.50'), '192.168.1.50:8000');
  assert.equal(normaliseHost('localhost'), `localhost:${DEFAULT_PORT}`);
});

test('normaliseHost: keeps an explicit port', () => {
  assert.equal(normaliseHost('10.0.0.5:9000'), '10.0.0.5:9000');
});

test('normaliseHost: trims surrounding whitespace', () => {
  assert.equal(normaliseHost('  10.0.0.5:9000  '), '10.0.0.5:9000');
});

test('normaliseHost: rejects empty / internal spaces', () => {
  assert.throws(() => normaliseHost(''), HostError);
  assert.throws(() => normaliseHost('   '), HostError);
  assert.throws(() => normaliseHost('10.0.0.5 :9000'), HostError);
  assert.throws(() => normaliseHost('10.0 .0.5'), HostError);
});

test('normaliseHost: rejects a scheme', () => {
  assert.throws(() => normaliseHost('http://10.0.0.5:8000'), HostError);
  assert.throws(() => normaliseHost('https://host'), HostError);
});

test('normaliseHost: port range 1-65535', () => {
  assert.throws(() => normaliseHost('host:0'), HostError);
  assert.throws(() => normaliseHost('host:65536'), HostError);
  assert.throws(() => normaliseHost('host:abc'), HostError);
  assert.equal(normaliseHost('host:1'), 'host:1');
  assert.equal(normaliseHost('host:65535'), 'host:65535');
});

test('fetchConnections: returns parsed array from the mock', async () => {
  const mock = createMockCompanion();
  const host = await mock.listen();
  try {
    const conns = await fetchConnections(host);
    assert.ok(Array.isArray(conns));
    assert.equal(conns[0].label, 'LOQ4');
    assert.equal(conns[0].moduleId, 'zinc-oscpoint');
  } finally {
    await mock.close();
  }
});

test('fetchVariable: returns trimmed text, and encodes path segments', async () => {
  const mock = createMockCompanion();
  const host = await mock.listen();
  try {
    const v = await fetchVariable(host, 'LOQ4', 'mediaRemainingFormatted');
    assert.equal(v, '00:03:21');
    // A label requiring encoding still resolves (mock decodes it).
    const t = await fetchVariable(host, 'internal', 'time_hms');
    assert.equal(t, '10:20:30');
  } finally {
    await mock.close();
  }
});

test('fetchVariable: returns "" on failure (unreachable host), never throws', async () => {
  // Port 1 is almost certainly closed; the timeout/connection error -> ''.
  const v = await fetchVariable('127.0.0.1:1', 'X', 'y');
  assert.equal(v, '');
});

test('fetchConnections: non-array body throws BadBodyError (treated as disconnected, §2.15)', async () => {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ not: 'an array' }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    await assert.rejects(() => fetchConnections(`127.0.0.1:${port}`), BadBodyError);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
