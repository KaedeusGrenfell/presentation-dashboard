'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { adHocSign } = require('../scripts/after-pack');

const APP = path.join('/out/mac', 'Presentation Dashboard.app');

function makeContext(overrides = {}) {
  return {
    electronPlatformName: 'darwin',
    appOutDir: '/out/mac',
    packager: {
      appInfo: { productFilename: 'Presentation Dashboard' },
      platformSpecificBuildOptions: {},
    },
    ...overrides,
  };
}

function makeDeps(overrides = {}) {
  const calls = [];
  const logs = [];
  return {
    calls,
    logs,
    deps: {
      platform: 'darwin',
      env: {},
      fs: { existsSync: () => true },
      log: (m) => logs.push(m),
      execFileSync: (cmd, args, opts) => { calls.push({ cmd, args, opts }); },
      ...overrides,
    },
  };
}

test('darwin: signs then verifies with the right arguments', () => {
  const { calls, deps } = makeDeps();
  assert.strictEqual(adHocSign(makeContext(), deps), true);
  assert.strictEqual(calls.length, 2);
  assert.deepStrictEqual([calls[0].cmd, calls[0].args], ['codesign', ['--force', '--deep', '-s', '-', APP]]);
  assert.deepStrictEqual([calls[1].cmd, calls[1].args], ['codesign', ['--verify', '--deep', '--strict', APP]]);
});

test('does not use a shell', () => {
  const { calls, deps } = makeDeps();
  adHocSign(makeContext(), deps);
  for (const c of calls) {
    assert.ok(Array.isArray(c.args));
    assert.ok(!c.opts || !c.opts.shell);
  }
});

for (const platform of ['win32', 'linux']) {
  test(`skips on host ${platform} without throwing`, () => {
    const { calls, logs, deps } = makeDeps({ platform });
    assert.strictEqual(adHocSign(makeContext(), deps), false);
    assert.strictEqual(calls.length, 0);
    assert.strictEqual(logs.length, 1);
  });
}

test('skips a non-darwin target even on a darwin host', () => {
  const { calls, deps } = makeDeps();
  assert.strictEqual(adHocSign(makeContext({ electronPlatformName: 'win32' }), deps), false);
  assert.strictEqual(calls.length, 0);
});

test('skips when an identity is configured', () => {
  const cases = [
    { env: { CSC_LINK: 'x.p12' }, identity: undefined },
    { env: { CSC_NAME: 'Developer ID' }, identity: undefined },
    { env: {}, identity: 'Developer ID Application: Me' },
  ];
  for (const c of cases) {
    const { calls, deps } = makeDeps({ env: c.env });
    const ctx = makeContext();
    ctx.packager.platformSpecificBuildOptions = { identity: c.identity };
    assert.strictEqual(adHocSign(ctx, deps), false);
    assert.strictEqual(calls.length, 0);
  }
});

test('identity null or "-" does not count as a real identity', () => {
  for (const identity of [null, '-']) {
    const { calls, deps } = makeDeps();
    const ctx = makeContext();
    ctx.packager.platformSpecificBuildOptions = { identity };
    assert.strictEqual(adHocSign(ctx, deps), true);
    assert.strictEqual(calls.length, 2);
  }
});

test('throws when verification fails', () => {
  let n = 0;
  const { deps } = makeDeps({
    execFileSync: () => { if (++n === 2) throw new Error('code has no resources'); },
  });
  assert.throws(() => adHocSign(makeContext(), deps), /verification failed/);
});

test('throws when the app bundle is missing', () => {
  const { calls, deps } = makeDeps({ fs: { existsSync: () => false } });
  assert.throws(() => adHocSign(makeContext(), deps), /not found/);
  assert.strictEqual(calls.length, 0);
});

test('package.json build.afterPack points at an existing file outside the packaged globs', () => {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ref = pkg.build.afterPack;
  assert.ok(ref);
  assert.ok(fs.existsSync(path.join(root, ref)));
  assert.strictEqual(typeof require(path.join(root, ref)).default, 'function');
  assert.ok(!pkg.build.files.some((g) => g.startsWith('scripts')));
});
