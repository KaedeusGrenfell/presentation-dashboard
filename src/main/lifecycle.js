/*
 * App lifecycle policy: the Console (dashboard) window is the app.
 *
 * Closing the Console ends the session on every platform (including macOS):
 * the poller stops, the Output and Help windows are closed, and the app quits.
 * Closing only the Output or Help window never reaches this module, and neither
 * does the internal close-and-recreate of the Output window (mode switch, Esc,
 * display relocation), because only the dashboard 'closed' event and
 * 'window-all-closed' call into it. Electron-free so it is unit-testable.
 */
'use strict';
function createLifecycle({ app, stopPoller, closeOutput, closeHelp, logger }) {
  const log = logger || console;
  let ending = false;
  function attempt(label, fn) {
    if (typeof fn !== 'function') return;
    try {
      fn();
    } catch (err) {
      log.error('[lifecycle] ' + label + ' failed:', err && err.message);
    }
  }
  function endSession() {
    if (ending) return;
    ending = true;
    attempt('stop poller', stopPoller);
    attempt('close output', closeOutput);
    attempt('close help', closeHelp);
    app.quit();
  }
  return {
    onDashboardClosed: endSession,
    onWindowAllClosed: endSession
  };
}
module.exports = { createLifecycle };
