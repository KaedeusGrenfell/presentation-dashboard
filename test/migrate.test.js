'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { migrateLegacySettings } = require('../src/main/migrate.js');

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-'));
  const appDataDir = path.join(root, 'appData');
  const userDataDir = path.join(appDataDir, 'Presentation Dashboard');
  fs.mkdirSync(appDataDir, { recursive: true });
  const put = (folder, text) => {
    fs.mkdirSync(path.join(appDataDir, folder), { recursive: true });
    fs.writeFileSync(path.join(appDataDir, folder, 'config.json'), text);
  };
  const log = { error() {} };
  return { appDataDir, userDataDir, put, log };
}

test('copies legacy config when new is absent, keeping the old one', () => {
  const s = setup();
  s.put('PPT Dashboard', '{"host":"a:1"}');
  assert.equal(migrateLegacySettings(s), true);
  assert.equal(fs.readFileSync(path.join(s.userDataDir, 'config.json'), 'utf8'), '{"host":"a:1"}');
  assert.ok(fs.existsSync(path.join(s.appDataDir, 'PPT Dashboard', 'config.json')));
});

test('does not overwrite an existing new config', () => {
  const s = setup();
  s.put('PPT Dashboard', 'old');
  s.put('Presentation Dashboard', 'new');
  assert.equal(migrateLegacySettings(s), false);
  assert.equal(fs.readFileSync(path.join(s.userDataDir, 'config.json'), 'utf8'), 'new');
});

test('no-op when neither exists', () => {
  const s = setup();
  assert.equal(migrateLegacySettings(s), false);
  assert.equal(fs.existsSync(s.userDataDir), false);
});

test('survives an fs error without throwing and logs once', () => {
  const s = setup();
  let logged = 0;
  const badFs = { existsSync() { throw new Error('boom'); } };
  assert.doesNotThrow(() => {
    assert.equal(migrateLegacySettings({ ...s, fs: badFs, log: { error() { logged++; } } }), false);
  });
  assert.equal(logged, 1);
});

test('checks PPT Dashboard before ppt-dashboard', () => {
  const s = setup();
  s.put('ppt-dashboard', 'npm');
  s.put('PPT Dashboard', 'product');
  migrateLegacySettings(s);
  assert.equal(fs.readFileSync(path.join(s.userDataDir, 'config.json'), 'utf8'), 'product');
});

test('falls back to ppt-dashboard when PPT Dashboard has no config', () => {
  const s = setup();
  s.put('ppt-dashboard', 'npm');
  migrateLegacySettings(s);
  assert.equal(fs.readFileSync(path.join(s.userDataDir, 'config.json'), 'utf8'), 'npm');
});
