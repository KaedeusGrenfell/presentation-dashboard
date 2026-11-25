/*
 * One-time settings migration (0.5.4 rename). Electron derives the userData
 * folder from the app name, so renaming "PPT Dashboard" to "Presentation
 * Dashboard" moves it. This copies the legacy config.json into the new folder
 * when the new one has none. It only copies a file: it never touches
 * electron-store, never overwrites, never deletes the old folder, never throws.
 * fs and paths are injected so it is unit-testable.
 */
'use strict';
const nodeFs = require('node:fs');
const nodePath = require('node:path');

const CONFIG_FILE = 'config.json';
// Checked in this order: productName at 0.5.3, then the npm package name.
const LEGACY_FOLDERS = Object.freeze(['PPT Dashboard', 'ppt-dashboard']);

function migrateLegacySettings({ userDataDir, appDataDir, fs = nodeFs, path = nodePath, log = console } = {}) {
  try {
    if (!userDataDir || !appDataDir) return false;
    const target = path.join(userDataDir, CONFIG_FILE);
    if (fs.existsSync(target)) return false;
    for (const folder of LEGACY_FOLDERS) {
      const legacyDir = path.join(appDataDir, folder);
      if (path.resolve(legacyDir) === path.resolve(userDataDir)) continue;
      const source = path.join(legacyDir, CONFIG_FILE);
      if (!fs.existsSync(source)) continue;
      fs.mkdirSync(userDataDir, { recursive: true });
      // COPYFILE_EXCL: fail rather than overwrite if a config appeared meanwhile.
      fs.copyFileSync(source, target, nodeFs.constants.COPYFILE_EXCL);
      return true;
    }
    return false;
  } catch (err) {
    try {
      log.error('[migrate] settings migration skipped:', err && err.message);
    } catch (_) {
      /* never throw into startup */
    }
    return false;
  }
}

module.exports = { migrateLegacySettings, LEGACY_FOLDERS, CONFIG_FILE };
