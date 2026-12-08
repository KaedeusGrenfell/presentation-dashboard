'use strict';

// electron-builder afterPack hook. Lives in scripts/, which is not matched by
// build.files (src/**/*, build/**/*, package.json), so it is not packaged.
//
// Without a signing identity, electron-builder leaves the arm64 .app with only
// the main executable's signature, and `codesign --verify --deep --strict`
// fails ("code has no resources but signature indicates they must be
// present"). This hook ad-hoc signs the whole bundle so that check passes.
//
// It does nothing when:
//  - the target is not macOS, or the build host is not macOS (codesign only
//    exists on macOS, so a Mac zip cross-built on Linux is skipped);
//  - a real signing identity is configured (CSC_LINK, CSC_NAME or a non-'-'
//    mac.identity). electron-builder signs after afterPack in that case, and
//    an ad-hoc signature here must not get in the way of a Developer ID one.

const path = require('path');
const nodeFs = require('fs');
const childProcess = require('child_process');

function hasRealIdentity(context, env) {
  if (env.CSC_LINK || env.CSC_NAME) return true;
  const options = (context.packager && context.packager.platformSpecificBuildOptions) || {};
  const identity = options.identity;
  return identity != null && identity !== '-';
}

function adHocSign(context, deps = {}) {
  const platform = deps.platform || process.platform;
  const execFileSync = deps.execFileSync || childProcess.execFileSync;
  const fs = deps.fs || nodeFs;
  const log = deps.log || console.log;
  const env = deps.env || process.env;

  if (context.electronPlatformName !== 'darwin' || platform !== 'darwin') {
    log(`ad-hoc signing skipped (target ${context.electronPlatformName}, host ${platform})`);
    return false;
  }
  if (hasRealIdentity(context, env)) {
    log('ad-hoc signing skipped (a signing identity is configured)');
    return false;
  }

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  if (!fs.existsSync(appPath)) {
    throw new Error(`ad-hoc signing: app bundle not found at ${appPath}`);
  }

  log(`ad-hoc signing ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '-s', '-', appPath], { stdio: 'inherit' });
  try {
    execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  } catch (err) {
    throw new Error(`ad-hoc signing: codesign verification failed for ${appPath}: ${err.message}`);
  }
  return true;
}

exports.default = async function afterPack(context) {
  adHocSign(context);
};
exports.adHocSign = adHocSign;
