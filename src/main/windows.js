/*
 * Window factory + display handling (design 2.12).
 *
 * Dashboard window: standard chrome, restored bounds, min size.
 * Output window: created/moved on demand, fullscreen (kiosk on win32) on a
 * chosen display. Persists a full {id,bounds,label} descriptor and resolves it
 * defensively (resolve-or-re-pick) because display ids are not stable.
 *
 * The pure descriptor-matching helpers are exported for unit testing without
 * Electron.
 */
'use strict';

const path = require('node:path');

const DASHBOARD_MIN = { width: 900, height: 600 };

/** Pure: does a live display confidently match a persisted descriptor? */
function boundsMatch(a, b) {
  if (!a || !b) return false;
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

/**
 * Pure: the DIP bounds a fullscreen output window must take to fill the given
 * target display, independent of the display it was created on. Electron
 * Display.bounds is already in DIP coords (the same space BrowserWindow bounds
 * use), so this is a straight projection — we deliberately do NOT scale by
 * scaleFactor (doing so is the mixed-DPI bug, see design §7.1.2). scaleFactor is
 * accepted only so tests can assert it is ignored and so a future refinement has
 * a seam. Returns null when the display or its bounds is absent (drives the
 * windowed fallback in createFullscreenOutput).
 * @param {{bounds:{x,y,width,height}, scaleFactor?:number}} targetDisplay
 * @returns {{x:number,y:number,width:number,height:number}|null}
 */
function fullscreenBoundsFor(targetDisplay) {
  const b = targetDisplay && targetDisplay.bounds;
  if (!b) return null;
  return { x: b.x, y: b.y, width: b.width, height: b.height };
}

/**
 * Pure: resolve a persisted descriptor against the live display list.
 * Returns { action:'open', display, match } for a confident id+bounds(+label)
 * match (match:'exact') or a looser re-resolve (match:'loose-id'|'loose-label'|
 * 'loose-bounds', design §7.2.4), or { action:'repick', reason } when there is
 * no match at all (never a silent guess), or { action:'first-run' } when the
 * descriptor is null.
 *
 * Looser tiers (tried only when the confident tier fails) defend against Windows
 * display id/bounds instability across reboots/reconnects:
 *   1. same id, bounds drifted      -> open, match:'loose-id'
 *   2. no id, same non-empty label  -> open, match:'loose-label'
 *   3. no id/label, same bounds      -> open, match:'loose-bounds'
 *   4. nothing                       -> repick, reason:'display-absent'
 * The loose tiers only choose which ALREADY-CONNECTED display is the remembered
 * pick; they can never resurrect a disconnected display and are always
 * subordinate to chooseOutputTarget's single-display guard.
 */
function resolveDisplayDescriptor(descriptor, liveDisplays) {
  if (!descriptor) return { action: 'first-run' };
  const live = Array.isArray(liveDisplays) ? liveDisplays : [];
  const byId = live.find((d) => d.id === descriptor.id);
  if (
    byId &&
    boundsMatch(byId.bounds, descriptor.bounds) &&
    (descriptor.label === undefined || byId.label === descriptor.label)
  ) {
    return { action: 'open', display: byId, match: 'exact' };
  }
  // Tier 1: same id, bounds (or label) drifted — id identity is strong evidence
  // it is the same monitor; bounds drift is the Windows instability we defend.
  if (byId) {
    return { action: 'open', display: byId, match: 'loose-id' };
  }
  // Tier 2: no id match, but a connected display carries the same (non-empty) label.
  if (typeof descriptor.label === 'string' && descriptor.label.length > 0) {
    const byLabel = live.find((d) => d.label === descriptor.label);
    if (byLabel) {
      return { action: 'open', display: byLabel, match: 'loose-label' };
    }
  }
  // Tier 3: no id/label match, but a connected display occupies the same rect.
  const byBounds = live.find((d) => boundsMatch(d.bounds, descriptor.bounds));
  if (byBounds) {
    return { action: 'open', display: byBounds, match: 'loose-bounds' };
  }
  // Tier 4: nothing matches.
  return { action: 'repick', reason: 'display-absent' };
}

/**
 * Pure: decide the effective output mode given the saved preference and the
 * real display topology (design 4.4.2). Exported for headless unit testing;
 * has no Electron dependency.
 * @param {'fullscreen'|'windowed'} savedMode
 * @param {number} displayCount  // screen.getAllDisplays().length
 * @param {{action:string}} descriptorResolution // result of resolveDisplayDescriptor(...)
 * @returns {{ mode:'fullscreen'|'windowed', reason:string }}
 *
 * Rules (safety-critical):
 *  - savedMode !== 'fullscreen'             -> windowed  (reason:'saved-windowed')
 *  - displayCount < 2                       -> windowed  (reason:'single-display')
 *  - descriptorResolution.action !== 'open' -> windowed  (reason:'display-unresolved')
 *  - otherwise                              -> fullscreen (reason:'ok')
 */
function effectiveOutputMode(savedMode, displayCount, descriptorResolution) {
  if (savedMode !== 'fullscreen') return { mode: 'windowed', reason: 'saved-windowed' };
  if (!(displayCount >= 2)) return { mode: 'windowed', reason: 'single-display' };
  if (!descriptorResolution || descriptorResolution.action !== 'open') {
    return { mode: 'windowed', reason: 'display-unresolved' };
  }
  return { mode: 'fullscreen', reason: 'ok' };
}

/**
 * Pure launch gate: may the Output window be opened automatically at launch?
 * Only when two or more displays are detected. On a single-display machine the
 * Console is the only window shown until the operator clicks Open Output (saved
 * windowed/fullscreen sessions and the saved display descriptor are kept, just
 * not acted on at launch). Not used by the hot-plug path.
 *
 * @param {Array} displays  // from listDisplays()
 * @returns {boolean}
 */
function shouldAutoOpenAtLaunch(displays) {
  return Array.isArray(displays) && displays.length >= 2;
}
/**
 * Pure precedence authority for v0.5.1 (design §7.2.2; resolves BUG 2 (c)/(e)).
 * Decides WHICH display and WHICH mode the output should take, given the live
 * topology, the remembered descriptor, and the saved mode preference. No
 * Electron dependency; headlessly unit-tested. Never throws (non-array
 * `displays` / missing `primaryId` → windowed/primary, a safe default).
 *
 * @param {Array<{id,label,bounds,isPrimary}>} displays  // from listDisplays()
 * @param {number} primaryId                             // screen.getPrimaryDisplay().id
 * @param {object|null} rememberedDescriptor             // store.getOutputDisplay()
 * @param {'fullscreen'|'windowed'} savedMode            // store.getOutputMode()
 * @returns {{ displayId:number|null, mode:'fullscreen'|'windowed',
 *             reason:'explicit-pick'|'auto-external'|'single-display'|'saved-windowed',
 *             source:'explicit'|'auto-external'|'primary-windowed' }}
 *
 * Complete closed sets:
 *   mode   : 'fullscreen' | 'windowed'
 *   reason : 'explicit-pick' | 'auto-external' | 'single-display' | 'saved-windowed'
 *   source : 'explicit' | 'auto-external' | 'primary-windowed'
 *   reason -> source map:
 *     'explicit-pick'  -> 'explicit'          (fullscreen on the remembered pick)
 *     'auto-external'  -> 'auto-external'     (fullscreen on first non-primary)
 *     'single-display' -> 'primary-windowed'  (only primary present)
 *     'saved-windowed' -> 'explicit'          (a remembered pick exists but
 *                                              savedMode is windowed; pick stays
 *                                              remembered, output is windowed —
 *                                              the ONLY windowed result with an
 *                                              external connected)
 *
 * IMPORTANT — savedMode semantics: auto-external (rule 2) INTENTIONALLY
 * OVERRIDES a windowed savedMode when there is NO usable explicit pick (message
 * #11 "favour the external display Fullscreen … as default"). savedMode is
 * consulted ONLY to decide whether an already-remembered EXPLICIT pick opens
 * fullscreen (rule 1) or stays windowed-but-remembered (rule 1b). It does NOT
 * gate auto-external. This deliberately diverges from effectiveOutputMode's
 * narrower "savedMode !== 'fullscreen' -> windowed" rule, which still governs
 * the operator-toggle path where a display is already chosen.
 *
 * Precedence (highest first):
 *  1. EXPLICIT (fullscreen): remembered resolves (confident OR loose) to a
 *     connected display AND savedMode === 'fullscreen' -> fullscreen on it.
 *  1b. EXPLICIT (windowed): remembered resolves but savedMode !== 'fullscreen'
 *     -> windowed, descriptor kept.
 *  2. AUTO-EXTERNAL: no usable pick, any non-primary connected -> fullscreen on
 *     first non-primary, regardless of savedMode.
 *  3. PRIMARY-WINDOWED: only the primary present -> windowed.
 */
function chooseOutputTarget(displays, primaryId, rememberedDescriptor, savedMode) {
  const list = Array.isArray(displays) ? displays : [];

  // Step 1: single-display safety FIRST — never fullscreen a one-display machine.
  if (list.length < 2) {
    return {
      displayId: null,
      mode: 'windowed',
      reason: 'single-display',
      source: 'primary-windowed'
    };
  }

  // Step 2: an explicit remembered pick that resolves to a connected display.
  const resolution = resolveDisplayDescriptor(rememberedDescriptor, list);
  if (resolution.action === 'open' && resolution.display) {
    if (savedMode === 'fullscreen') {
      return {
        displayId: resolution.display.id,
        mode: 'fullscreen',
        reason: 'explicit-pick',
        source: 'explicit'
      };
    }
    return {
      displayId: null,
      mode: 'windowed',
      reason: 'saved-windowed',
      source: 'explicit'
    };
  }

  // Step 3: no usable explicit pick — favour the first non-primary (external).
  // savedMode is NOT consulted here (deliberate — see IMPORTANT note).
  const firstNonPrimary = list.find((d) => d.id !== primaryId);
  if (firstNonPrimary) {
    return {
      displayId: firstNonPrimary.id,
      mode: 'fullscreen',
      reason: 'auto-external',
      source: 'auto-external'
    };
  }

  // Step 4: defensive (>=2 displays but none non-primary) — windowed/primary.
  return {
    displayId: null,
    mode: 'windowed',
    reason: 'single-display',
    source: 'primary-windowed'
  };
}

// Default windowed output size when no bounds have been remembered yet.
const WINDOWED_DEFAULT = { width: 1280, height: 800 };

function createWindowManager(deps) {
  // deps: { BrowserWindow, screen, store, rendererDir, preloadDir, logger,
  //         globalShortcut, onOutputTarget(descriptorLabelInfo) }
  const { BrowserWindow, screen, store, logger } = deps;
  const log = logger || console;
  const rendererDir = deps.rendererDir;
  const preloadDir = deps.preloadDir;
  const notifyOutputTarget = deps.onOutputTarget || (() => {});
  const onDashboardClosed = deps.onDashboardClosed || (() => {});
  const globalShortcut = deps.globalShortcut || null;

  let dashboardWindow = null;
  let outputWindow = null;
  let activeOutputDisplayId = null;
  let activeOutputMode = null; // 'fullscreen' | 'windowed' | null
  let escShortcutRegistered = false;

  function listDisplays() {
    const all = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay().id;
    return all.map((d) => ({
      id: d.id,
      label: d.label || `Display ${d.id}`,
      bounds: d.bounds,
      isPrimary: d.id === primaryId
    }));
  }

  function createDashboardWindow() {
    const persisted = store.getWindowBounds() || {};
    const saved = persisted.dashboard || {};
    dashboardWindow = new BrowserWindow({
      width: saved.width || 1280,
      height: saved.height || 800,
      x: typeof saved.x === 'number' ? saved.x : undefined,
      y: typeof saved.y === 'number' ? saved.y : undefined,
      minWidth: DASHBOARD_MIN.width,
      minHeight: DASHBOARD_MIN.height,
      backgroundColor: '#f3f3f3',
      title: 'Presentation Dashboard',
      webPreferences: {
        preload: path.join(preloadDir, 'preload-dashboard.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });

    dashboardWindow.loadFile(path.join(rendererDir, 'dashboard', 'index.html'));

    const persistBounds = () => {
      if (!dashboardWindow) return;
      try {
        const b = dashboardWindow.getBounds();
        store.setWindowBounds({ dashboard: b });
      } catch (err) {
        log.warn('[windows] could not persist dashboard bounds:', err && err.message);
      }
    };
    dashboardWindow.on('resize', persistBounds);
    dashboardWindow.on('move', persistBounds);
    dashboardWindow.on('closed', () => {
      dashboardWindow = null;
      // The Console is the app: its closure (and only its closure) ends the
      // session. Output close-and-recreate never reaches this handler.
      onDashboardClosed();
    });
    return dashboardWindow;
  }

  function getDashboardWindow() {
    return dashboardWindow;
  }
  function getOutputWindow() {
    return outputWindow;
  }

  const OUTPUT_WEB_PREFERENCES = {
    preload: path.join(preloadDir, 'preload-output.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: false
  };

  /** Register/unregister the Esc global shortcut, gated on being fullscreen. */
  function registerEscShortcut() {
    if (!globalShortcut || escShortcutRegistered) return;
    try {
      globalShortcut.register('Escape', leaveFullscreen);
      escShortcutRegistered = true;
    } catch (err) {
      log.warn('[windows] could not register Escape shortcut:', err && err.message);
    }
  }
  function unregisterEscShortcut() {
    if (!globalShortcut || !escShortcutRegistered) return;
    try {
      globalShortcut.unregister('Escape');
    } catch (err) {
      log.warn('[windows] could not unregister Escape shortcut:', err && err.message);
    }
    escShortcutRegistered = false;
  }

  /** Destroy the current output window (no notify); resets active tracking. */
  function destroyOutputWindow() {
    if (outputWindow) {
      const win = outputWindow;
      outputWindow = null;
      activeOutputDisplayId = null;
      activeOutputMode = null;
      try {
        win.close();
      } catch (err) {
        log.warn('[windows] could not close output window:', err && err.message);
      }
    }
    unregisterEscShortcut();
  }

  /** Compute a windowed bounds object from the store or a primary-centered default. */
  function computeWindowedBounds() {
    const saved = store.getWindowedBounds();
    if (saved) return saved;
    const primary = listDisplays().find((d) => d.isPrimary) || listDisplays()[0];
    const area = primary ? primary.bounds : { x: 0, y: 0, width: 1920, height: 1080 };
    const width = WINDOWED_DEFAULT.width;
    const height = WINDOWED_DEFAULT.height;
    return {
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      width,
      height
    };
  }

  /**
   * Refresh the persisted explicit-pick descriptor from a live matched display,
   * but ONLY when the match preserved id identity (design §7.2.5). An
   * exact/loose-id match is the same monitor the operator pinned, so healing its
   * bounds/label drift is safe; a loose-label/loose-bounds match may be a
   * DIFFERENT monitor, so refreshing would clobber the remembered pick — never
   * do it there. `match` comes from resolveDisplayDescriptor.
   */
  function refreshStoredDescriptor(display, match) {
    if (match !== 'exact' && match !== 'loose-id') return;
    try {
      store.setOutputDisplay({ id: display.id, bounds: display.bounds, label: display.label });
    } catch (err) {
      log.warn('[windows] could not refresh output descriptor:', err && err.message);
    }
  }

  /** Clamp a bounds object into a work area so the window stays on-screen. */
  function clampBounds(bounds, area) {
    const width = Math.min(bounds.width, area.width);
    const height = Math.min(bounds.height, area.height);
    const x = Math.min(Math.max(bounds.x, area.x), area.x + area.width - width);
    const y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
    return { x, y, width, height };
  }

  /**
   * Create a borderless fullscreen/kiosk output window on the given display.
   *
   * BUG 1 fix (design §7.1.3): construct the window POSITIONED within the target
   * display's own DIP bounds with `fullscreen:false`, then assert
   * setBounds→setFullScreen(→setKiosk) on the FIRST 'ready-to-show' so Chromium
   * recomputes geometry against the TARGET monitor's scale factor rather than
   * the source display's. The bounds-before-fullscreen ordering is the fix.
   *
   * Returns a sentinel so callers do not double-notify:
   *   { opened:'fullscreen' }                               — normal path
   *   { opened:'windowed-fallback', reason:'no-target-bounds' } — display had no
   *     bounds; this function owns the windowed fallback AND its single notify.
   */
  function createFullscreenOutput(display) {
    const rect = fullscreenBoundsFor(display);
    if (!rect) {
      // Defensive: a display with no bounds. Own the fallback + the single notify.
      log.warn('[windows] fullscreen target had no bounds; opened windowed');
      createWindowedOutput(computeWindowedBounds());
      notifyOutputTarget({ open: true, windowed: true, reason: 'no-target-bounds' });
      return { opened: 'windowed-fallback', reason: 'no-target-bounds' };
    }

    destroyOutputWindow();
    outputWindow = new BrowserWindow({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      frame: false,
      resizable: false,
      backgroundColor: '#000000',
      title: 'Presentation Multiview',
      fullscreen: false,
      kiosk: false,
      webPreferences: OUTPUT_WEB_PREFERENCES
    });
    outputWindow.loadFile(path.join(rendererDir, 'output', 'index.html'));

    // Assert fullscreen AFTER the window is live on the target display so
    // Chromium computes it against the target's scale (the mixed-DPI fix).
    let fullscreenAsserted = false;
    const assertFullscreen = () => {
      if (fullscreenAsserted || !outputWindow) return;
      fullscreenAsserted = true;
      try {
        outputWindow.setBounds(rect);
        outputWindow.setFullScreen(true);
        if (process.platform === 'win32') {
          outputWindow.setKiosk(true);
        }
      } catch (err) {
        log.warn('[windows] could not assert fullscreen on target:', err && err.message);
      }
    };
    outputWindow.once('ready-to-show', assertFullscreen);

    outputWindow.on('closed', () => {
      outputWindow = null;
      activeOutputDisplayId = null;
      activeOutputMode = null;
      unregisterEscShortcut();
    });
    activeOutputDisplayId = display.id;
    activeOutputMode = 'fullscreen';
    registerEscShortcut();
    return { opened: 'fullscreen' };
  }

  /** Create a framed/resizable windowed output on the given bounds. */
  function createWindowedOutput(bounds) {
    destroyOutputWindow();
    outputWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: true,
      resizable: true,
      backgroundColor: '#000000',
      title: 'Presentation Multiview',
      fullscreen: false,
      kiosk: false,
      webPreferences: OUTPUT_WEB_PREFERENCES
    });
    outputWindow.loadFile(path.join(rendererDir, 'output', 'index.html'));

    const persistBounds = () => {
      if (!outputWindow) return;
      try {
        store.setWindowedBounds(outputWindow.getBounds());
      } catch (err) {
        log.warn('[windows] could not persist windowed bounds:', err && err.message);
      }
    };
    outputWindow.on('resize', persistBounds);
    outputWindow.on('move', persistBounds);
    outputWindow.on('closed', () => {
      outputWindow = null;
      activeOutputDisplayId = null;
      activeOutputMode = null;
      unregisterEscShortcut();
    });

    // Track the display the windowed output currently occupies (or primary) so
    // wireDisplayEvents fires for windowed mode too.
    const displays = listDisplays();
    const host =
      displays.find(
        (d) =>
          bounds.x >= d.bounds.x &&
          bounds.x < d.bounds.x + d.bounds.width &&
          bounds.y >= d.bounds.y &&
          bounds.y < d.bounds.y + d.bounds.height
      ) ||
      displays.find((d) => d.isPrimary) ||
      displays[0];
    activeOutputDisplayId = host ? host.id : null;
    activeOutputMode = 'windowed';
    // Leaving fullscreen is irrelevant while windowed; ensure Esc is not armed.
    unregisterEscShortcut();
  }

  /**
   * Open the output window. Signature carries the mode (design 4.4.3):
   *   openOutput(displayId, mode) — mode absent -> store.getOutputMode().
   * Windowed: displayId optional/ignored for sizing; opens on windowedBounds/
   *   default. Still records the fullscreen display descriptor when supplied.
   * Fullscreen: displayId required and matched to a live display; routed through
   *   the safety gate so a single-display machine is never forced fullscreen.
   * Returns { ok, error?, ... } matching the IPC envelope.
   */
  function openOutput(displayId, mode) {
    const requestedMode = mode || store.getOutputMode();

    if (requestedMode === 'fullscreen') {
      const displays = listDisplays();
      const display = displays.find((d) => d.id === displayId);
      if (!display) {
        return { ok: false, error: 'display-unavailable' };
      }
      // Record the chosen display descriptor regardless of the gate outcome.
      const descriptor = { id: display.id, bounds: display.bounds, label: display.label };
      const resolution = Object.assign(
        resolveDisplayDescriptor(descriptor, displays),
        { displays }
      );
      const { mode: effectiveMode, reason } = effectiveOutputMode(
        'fullscreen',
        displays.length,
        resolution
      );
      const persisted = store.setOutputDisplay(descriptor);
      if (effectiveMode === 'fullscreen') {
        const sentinel = createFullscreenOutput(display);
        if (!sentinel || sentinel.opened !== 'windowed-fallback') {
          notifyOutputTarget({ open: true, label: display.label, id: display.id });
        }
      } else {
        // Single-display / unresolved: open windowed instead, never bury console.
        createWindowedOutput(computeWindowedBounds());
        notifyOutputTarget({
          open: true,
          label: null,
          id: null,
          windowed: true,
          reason,
          note: 'second display not detected — output opened windowed'
        });
      }
      if (!persisted) {
        return {
          ok: false,
          error: 'persist-failed',
          display: { id: display.id, label: display.label }
        };
      }
      return { ok: true, display: { id: display.id, label: display.label }, effectiveMode, reason };
    }

    // Windowed open: displayId optional/ignored for sizing.
    let recordedDisplay = null;
    if (typeof displayId === 'number') {
      const display = listDisplays().find((d) => d.id === displayId);
      if (display) {
        store.setOutputDisplay({ id: display.id, bounds: display.bounds, label: display.label });
        recordedDisplay = { id: display.id, label: display.label };
      }
    }
    createWindowedOutput(computeWindowedBounds());
    notifyOutputTarget({ open: true, label: null, id: null, windowed: true });
    return { ok: true, display: recordedDisplay, effectiveMode: 'windowed', reason: 'saved-windowed' };
  }

  /**
   * Apply an operator-requested output mode (design 4.4.5). Owns the safety gate
   * (needs screen + resolveOutputDisplay). Persists the REQUESTED mode but
   * applies the gated EFFECTIVE mode. If the output window is open it is
   * recreated in the effective mode; if closed, only the preference persists.
   * Returns { ok:true, requestedMode, effectiveMode, reason } (or ok:false with
   * error:'persist-failed' when the write failed but the mode applied).
   */
  function applyOutputMode(requestedMode) {
    const persisted = store.setOutputMode(requestedMode);

    // Windowed toggle: an explicit windowed request is never routed through
    // chooseOutputTarget (which would favour fullscreen-on-external and
    // contradict the operator). Preserve the v0.5.0 recreate behaviour.
    if (requestedMode === 'windowed') {
      if (outputWindow) {
        createWindowedOutput(computeWindowedBounds());
        notifyOutputTarget({ open: true, label: null, id: null, windowed: true });
      }
      if (!persisted) {
        return {
          ok: false,
          error: 'persist-failed',
          requestedMode,
          effectiveMode: 'windowed',
          reason: 'saved-windowed'
        };
      }
      return { ok: true, requestedMode, effectiveMode: 'windowed', reason: 'saved-windowed' };
    }

    // Fullscreen toggle: chooseOutputTarget is the SOLE authority (no
    // effectiveOutputMode call here — one answer only). savedMode is hard-coded
    // 'fullscreen' because the operator is explicitly asking for fullscreen; the
    // single-display guard inside chooseOutputTarget still downgrades a
    // one-display machine to windowed.
    const displays = listDisplays();
    const primaryId = (displays.find((d) => d.isPrimary) || displays[0] || {}).id;
    const target = chooseOutputTarget(displays, primaryId, store.getOutputDisplay(), 'fullscreen');
    const effectiveMode = target.mode;
    const reason = target.reason;

    if (outputWindow) {
      if (effectiveMode === 'fullscreen') {
        const d = displays.find((x) => x.id === target.displayId);
        const sentinel = createFullscreenOutput(d);
        if (!sentinel || sentinel.opened !== 'windowed-fallback') {
          if (target.source === 'explicit') {
            const res = resolveDisplayDescriptor(store.getOutputDisplay(), displays);
            refreshStoredDescriptor(d, res.match);
          }
          notifyOutputTarget({
            open: true,
            label: d.label,
            id: d.id,
            auto: target.source === 'auto-external'
          });
        }
      } else {
        // reason === 'single-display'
        createWindowedOutput(computeWindowedBounds());
        notifyOutputTarget({
          open: true,
          label: null,
          id: null,
          windowed: true,
          reason,
          note: 'second display not detected — output opened windowed'
        });
      }
    }

    if (!persisted) {
      return { ok: false, error: 'persist-failed', requestedMode, effectiveMode, reason };
    }
    return { ok: true, requestedMode, effectiveMode, reason };
  }

  /**
   * Leave fullscreen (design 4.6). Step 2 (console focus) ALWAYS runs; steps 1
   * and 3 are conditional on the output being fullscreen. No in-place
   * setFullScreen(false) — the fullscreen window is closed and recreated
   * windowed.
   */
  function leaveFullscreen() {
    // Step 1 (conditional): recreate the output windowed + persist mode.
    if (outputWindow && activeOutputMode === 'fullscreen') {
      createWindowedOutput(computeWindowedBounds());
      store.setOutputMode('windowed');
      // Step 4: notify the console that output is now windowed.
      notifyOutputTarget({ open: true, label: null, id: null, windowed: true });
    }

    // Step 3 (conditional): unregister the Esc shortcut if it was registered.
    unregisterEscShortcut();

    // Step 2 (always): bring the console to the front.
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      try {
        if (dashboardWindow.isMinimized && dashboardWindow.isMinimized()) {
          dashboardWindow.restore();
        }
        dashboardWindow.show();
        dashboardWindow.focus();
      } catch (err) {
        log.warn('[windows] could not focus dashboard:', err && err.message);
      }
    }
    return { ok: true };
  }

  function closeOutput() {
    destroyOutputWindow();
    notifyOutputTarget({ open: false, label: null, id: null });
    return { ok: true };
  }

  /**
   * On launch / re-open without a fresh pick: resolve the persisted descriptor.
   * Returns the same shape as resolveDisplayDescriptor plus live info; callers
   * (dashboard) decide whether to auto-open or prompt a re-pick.
   */
  function resolveOutputDisplay() {
    const descriptor = store.getOutputDisplay();
    const displays = listDisplays();
    return Object.assign(resolveDisplayDescriptor(descriptor, displays), { displays });
  }

  /**
   * Launch-time restore of the output window from the persisted descriptor
   * (design 2.12). Returns a small result the dashboard reacts to:
   *   { action:'open', label }      → output re-opened on the remembered display
   *   { action:'repick', reason }   → saved display changed/absent; prompt a re-pick
   *   { action:'first-run' }        → nothing persisted; no action
   *   { action:'closed', reason }   → single display: output NOT auto-opened
   * This NEVER silently opens on a guessed monitor: it only opens on a
   * confident id+bounds+label match.
   */
  function restoreOutputDisplay() {
    const displays = listDisplays();
    if (!shouldAutoOpenAtLaunch(displays)) {
      // Single display: never auto-open. Tell the console the output is closed.
      notifyOutputTarget({
        open: false,
        label: null,
        id: null,
        reason: 'single-display',
        hint: 'Output is closed. Click Open Output to open it.'
      });
      return { action: 'closed', reason: 'single-display' };
    }
    const primaryId = (displays.find((d) => d.isPrimary) || displays[0] || {}).id;
    const rememberedDescriptor = store.getOutputDisplay();
    const target = chooseOutputTarget(
      displays,
      primaryId,
      rememberedDescriptor,
      store.getOutputMode()
    );

    // Switch on mode first, then reason. `source` is read only on the fullscreen
    // branch (for the descriptor refresh and the auto flag) — NOT on windowed.
    if (target.mode === 'fullscreen') {
      const d = displays.find((x) => x.id === target.displayId);
      const sentinel = createFullscreenOutput(d);
      if (sentinel && sentinel.opened === 'windowed-fallback') {
        // createFullscreenOutput already notified; surface as an open windowed.
        return { action: 'open', label: null, reason: sentinel.reason };
      }
      if (target.source === 'explicit') {
        const res = resolveDisplayDescriptor(rememberedDescriptor, displays);
        refreshStoredDescriptor(d, res.match);
      }
      notifyOutputTarget({
        open: true,
        label: d.label,
        id: d.id,
        auto: target.source === 'auto-external'
      });
      return { action: 'open', label: d.label, reason: target.reason };
    }

    // target.mode === 'windowed' with reason 'single-display' is only reachable
    // with >=2 displays and none non-primary (defensive): treat as first-run.
    if (target.reason === 'single-display') {
      return { action: 'first-run' };
    }
    // target.reason === 'saved-windowed' (a remembered explicit pick exists but
    // the operator's saved mode is windowed). Preserve v0.4.0 behaviour exactly:
    // open windowed only when a windowed session existed before (bounds set),
    // else first-run. `source` is deliberately ignored on this branch.
    if (target.reason === 'saved-windowed') {
      if (store.getWindowedBounds() !== null) {
        createWindowedOutput(computeWindowedBounds());
        notifyOutputTarget({ open: true, label: null, id: null, windowed: true });
        return { action: 'open', label: null };
      }
      return { action: 'first-run' };
    }

    // Defensive: any other windowed reason. A null descriptor is a genuine
    // first-run; a present-but-unresolvable descriptor keeps the re-pick prompt.
    if (!rememberedDescriptor) {
      return { action: 'first-run' };
    }
    notifyOutputTarget({ open: false, label: null, id: null, repick: true, reason: target.reason });
    return { action: 'repick', reason: target.reason };
  }

  /**
   * Wire screen topology changes: keep the output window visible (mode-aware)
   * and honour the v0.5.1 precedence (design §7.2.6). The old
   * `if (stillThere) return` early-out is removed so a `display-added` while
   * windowed-but-saved-fullscreen can PROMOTE to fullscreen on the new external.
   */
  function wireDisplayEvents() {
    const onChange = () => {
      // Tell the console the topology changed (count, list, Fullscreen button)
      // whether or not an output window is open. Rides the existing
      // output-target push; the console re-queries listDisplays/getDisplayCount.
      try {
        notifyOutputTarget({ displaysChanged: true, count: listDisplays().length });
      } catch (err) {
        log.error('[windows] displays-changed notify failed:', err && err.message);
      }
      if (!outputWindow || activeOutputDisplayId == null) return;
      const displays = listDisplays();
      const primary = displays.find((d) => d.isPrimary) || displays[0];
      const primaryId = (primary || {}).id;
      const primaryBounds = (primary || {}).bounds;
      if (!primary) return;
      const stillThere = displays.some((d) => d.id === activeOutputDisplayId);

      // CASE A: the ACTIVE display was removed.
      if (!stillThere) {
        if (activeOutputMode === 'windowed') {
          // Never force-fullscreen a window the operator is using: relocate
          // windowed to primary, clamped into the primary work area.
          createWindowedOutput(clampBounds(computeWindowedBounds(), primaryBounds));
          log.info('[windows] active output display removed; relocated windowed to primary');
          notifyOutputTarget({ open: true, label: null, id: null, windowed: true, movedToPrimary: true });
          return;
        }
        // Active was fullscreen and its display vanished: re-decide via precedence.
        const target = chooseOutputTarget(displays, primaryId, store.getOutputDisplay(), 'fullscreen');
        if (target.mode === 'fullscreen') {
          const d = displays.find((x) => x.id === target.displayId);
          const sentinel = createFullscreenOutput(d);
          if (!sentinel || sentinel.opened !== 'windowed-fallback') {
            if (target.source === 'explicit') {
              const res = resolveDisplayDescriptor(store.getOutputDisplay(), displays);
              refreshStoredDescriptor(d, res.match);
            }
            log.info('[windows] active output display removed; moved fullscreen to another display');
            notifyOutputTarget({
              open: true,
              label: d.label,
              id: d.id,
              movedToPrimary: true,
              auto: target.source === 'auto-external'
            });
          }
        } else {
          // Now single display -> drop to windowed (safety).
          createWindowedOutput(clampBounds(computeWindowedBounds(), primaryBounds));
          log.info('[windows] active output display removed; single display -> dropped to windowed');
          notifyOutputTarget({
            open: true,
            label: null,
            id: null,
            windowed: true,
            movedToPrimary: true,
            reason: 'single-display',
            note: 'second display not detected — output opened windowed'
          });
        }
        return;
      }

      // CASE B: active display still present (the path the old early-return
      // skipped). Only act for a reconnect PROMOTION: the operator's standing
      // preference is fullscreen but output is currently windowed (it fell back
      // when no external was present) and an external is now connected.
      if (activeOutputMode === 'windowed' && store.getOutputMode() === 'fullscreen') {
        const target = chooseOutputTarget(displays, primaryId, store.getOutputDisplay(), 'fullscreen');
        if (target.mode === 'fullscreen') {
          const d = displays.find((x) => x.id === target.displayId);
          const sentinel = createFullscreenOutput(d);
          if (!sentinel || sentinel.opened !== 'windowed-fallback') {
            if (target.source === 'explicit') {
              const res = resolveDisplayDescriptor(store.getOutputDisplay(), displays);
              refreshStoredDescriptor(d, res.match);
            }
            log.info('[windows] external connected; promoted windowed output to fullscreen');
            notifyOutputTarget({
              open: true,
              label: d.label,
              id: d.id,
              auto: target.source === 'auto-external'
            });
          }
        }
        // else (still no external): leave windowed, no-op.
        return;
      }

      // Otherwise (active fullscreen and still present, OR active windowed with
      // saved mode windowed): leave the running window untouched.
    };
    screen.on('display-removed', onChange);
    screen.on('display-added', onChange);
    screen.on('display-metrics-changed', onChange);
  }

  function getActiveOutputLabel() {
    if (activeOutputDisplayId == null) return null;
    const d = listDisplays().find((x) => x.id === activeOutputDisplayId);
    return d ? d.label : null;
  }

  return {
    createDashboardWindow,
    getDashboardWindow,
    getOutputWindow,
    listDisplays,
    openOutput,
    applyOutputMode,
    leaveFullscreen,
    closeOutput,
    resolveOutputDisplay,
    restoreOutputDisplay,
    wireDisplayEvents,
    getActiveOutputLabel
  };
}

module.exports = {
  createWindowManager,
  resolveDisplayDescriptor,
  boundsMatch,
  effectiveOutputMode,
  chooseOutputTarget,
  shouldAutoOpenAtLaunch,
  fullscreenBoundsFor,
  DASHBOARD_MIN
};
