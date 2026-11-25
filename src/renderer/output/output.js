/*
 * Output (multiview) renderer (v0.4.0). Renders the FULL per-card readout
 * PURELY from the main-built tile array (snapshotSubset) — never requests or
 * filters a card list. Grid geometry from multiviewGrid(n); per-tile typography
 * from a single --tile-font custom property recomputed on resize via a
 * ResizeObserver. All strings via textContent.
 *
 * The row set and order come from the shared fieldsForModule(moduleId).rows
 * descriptor (single source of truth). Composite rows (e.g. Slide) are resolved
 * generically by Format.renderRowValue — there is NO per-key special-case here.
 */
'use strict';

(function () {
  const api = window.outputAPI;
  const Format = window.Format;
  const root = document.getElementById('multiview');

  let tiles = []; // last tile array
  let currentCount = -1;

  const VAR_NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

  function appendRow(cell, labelText, valueText, statusText, isLead, critical) {
    const row = document.createElement('div');
    row.className = 'row' + (isLead ? ' lead-row' : '');

    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = labelText;
    row.appendChild(label);

    const value = document.createElement('span');
    value.className = 'value';
    value.textContent = valueText;
    if (statusText !== undefined) {
      const cls = Format.statusClass(statusText);
      if (cls) value.classList.add(cls);
    }
    // Change 4: red at <=30s through pause until stop (CSP-safe classList).
    if (critical) value.classList.add('critical');
    row.appendChild(value);

    cell.appendChild(row);
  }

  function renderTile(tile) {
    const cell = document.createElement('div');
    cell.className = 'tile';

    const head = document.createElement('div');
    head.className = 'tile-head';
    const name = document.createElement('div');
    name.className = 'tile-name';
    name.textContent = tile.title || tile.connectionLabel;
    head.appendChild(name);
    cell.appendChild(head);

    // Unavailable tile: a single muted "connection unavailable" row, values
    // cleared — unchanged rule from v0.3.0 §2.6.
    if (tile.available === false) {
      cell.classList.add('unavailable');
      appendRow(cell, '', 'connection unavailable');
      return cell;
    }

    const descriptor = Format.fieldsForModule(tile.moduleId);
    const values = tile.values || {};

    // v0.5.2: filename line under the label; absent (no element) when empty.
    const fileName = Format.fileNameForTile(descriptor, values, tile.available);
    if (fileName !== '') {
      const file = document.createElement('div');
      file.className = 'tile-file';
      file.textContent = fileName;
      file.setAttribute('title', fileName);
      head.appendChild(file);
    }
    if (descriptor.kind === 'fallback') {
      // Fallback: moduleId (or 'unknown') + each custom variable row.
      appendRow(cell, 'Module', tile.moduleId || 'unknown');
      const customVars = Object.keys(values);
      for (const name of customVars) {
        if (!VAR_NAME_RE.test(name)) {
          appendRow(cell, name, 'invalid name');
          continue;
        }
        const raw = values[name];
        appendRow(cell, name, raw === undefined || raw === '' ? 'unavailable' : raw);
      }
      return cell;
    }

    // OSCPoint / StageTimer / QLab / Mitti / Millumin: loop the descriptor rows
    // generically. The one composite (Slide) is expressed in the descriptor
    // (compose/sep) and resolved by renderRowValue — no per-key branch here.
    // The module-aware red decision is computed once per tile from the
    // descriptor and applied to the single lead row.
    const critical = Format.leadIsCritical(descriptor, values);
    for (const row of descriptor.rows) {
      const statusArg = row.status ? values[row.key] : undefined;
      const isLead = Format.isLeadRow(row);
      appendRow(cell, row.label, Format.renderRowValue(values, row), statusArg, isLead, isLead && critical);
    }
    return cell;
  }

  function renderTiles() {
    root.textContent = '';
    if (!tiles || tiles.length === 0) {
      setGrid(1);
      const note = document.createElement('div');
      note.className = 'empty-note';
      note.textContent = 'No output sources selected';
      root.appendChild(note);
      currentCount = 0;
      updateTileFont();
      return;
    }

    setGrid(tiles.length);
    for (const tile of tiles) {
      root.appendChild(renderTile(tile));
    }
    updateTileFont();
  }

  function setGrid(n) {
    if (n === currentCount) return;
    currentCount = n;
    const { cols, rows } = Format.multiviewGrid(n);
    root.style.setProperty('--cols', String(cols));
    root.style.setProperty('--rows', String(rows));
  }

  // Compute, for one tile, the weighted VALUE-row count (name excluded — the
  // sizing fn adds the name once) and the longest rendered row length (label +
  // ' ' + value), with the lead row weighted by LEAD_ROW_EM on both axes. This
  // mirrors renderTile()'s row set so the sizing matches what is painted.
  function tileDemand(tile) {
    const LEAD = Format.LEAD_ROW_EM;
    let rowCountWeighted = 0;
    let longestRowLen = 1;
    const consider = (labelText, valueText, isLead) => {
      const weight = isLead ? LEAD : 1;
      rowCountWeighted += weight;
      const len = (String(labelText).length + 1 + String(valueText).length) * weight;
      if (len > longestRowLen) longestRowLen = len;
    };

    if (tile.available === false) {
      consider('', 'connection unavailable', false);
      return { rowCountWeighted, longestRowLen };
    }

    const descriptor = Format.fieldsForModule(tile.moduleId);
    const values = tile.values || {};

    if (descriptor.kind === 'fallback') {
      consider('Module', tile.moduleId || 'unknown', false);
      for (const name of Object.keys(values)) {
        const raw = values[name];
        consider(name, raw === undefined || raw === '' ? 'unavailable' : raw, false);
      }
      if (rowCountWeighted < 1) rowCountWeighted = 1;
      return { rowCountWeighted, longestRowLen };
    }

    for (const row of descriptor.rows) {
      const isLead = Format.isLeadRow(row);
      consider(row.label, Format.renderRowValue(values, row), isLead);
    }
    if (rowCountWeighted < 1) rowCountWeighted = 1;
    const hasFile = Format.fileNameForTile(descriptor, values, tile.available) !== '';
    return { rowCountWeighted, longestRowLen, hasFile };
  }

  // Compute a single tile-level base font from the tile dimensions so the whole
  // row set scales together (height- AND width-bounded). The grid is sized to
  // the most-demanding tile. Rows are sized in output.css relative to this via
  // em (§4.5.3 / §9.1).
  function updateTileFont() {
    const count = tiles && tiles.length ? tiles.length : 1;
    const { cols, rows } = Format.multiviewGrid(count);
    let tileW = root.clientWidth / cols;
    let tileH = root.clientHeight / rows;

    // Subtract border + padding so sizing is against the CONTENT box
    // (box-sizing:border-box). Border is 1px each side (change 2) => 2px/axis.
    const tileEl = root.querySelector('.tile');
    if (!tileEl) {
      // Empty-grid (.empty-note) path: no tile to measure.
      root.style.setProperty('--tile-font', Format.MIN_TILE_FONT + 'px');
      return;
    }
    const cs = getComputedStyle(tileEl);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const borderPerAxis = 2; // 1px each side
    tileW = Math.max(1, tileW - padX - borderPerAxis);
    tileH = Math.max(1, tileH - padY - borderPerAxis);

    // Size the grid to the most-demanding tile.
    let rowCountWeighted = 1;
    let longestRowLen = 1;
    let anyFile = false;
    for (const tile of tiles || []) {
      const d = tileDemand(tile);
      if (d.hasFile) anyFile = true;
      if (d.rowCountWeighted > rowCountWeighted) rowCountWeighted = d.rowCountWeighted;
      if (d.longestRowLen > longestRowLen) longestRowLen = d.longestRowLen;
    }

    const sizePx = Format.computeTileFont(
      tileW,
      tileH,
      rowCountWeighted,
      longestRowLen,
      anyFile ? 1 : 0
    );
    root.style.setProperty('--tile-font', sizePx + 'px');
  }

  function applyPayload(payload) {
    if (!payload) return;
    if (Array.isArray(payload.snapshotSubset)) {
      tiles = payload.snapshotSubset;
      renderTiles();
    }
  }

  async function init() {
    const state = await api.getOutputState();
    if (state && state.ok) {
      tiles = Array.isArray(state.snapshotSubset) ? state.snapshotSubset : [];
    }
    renderTiles();

    api.onData(applyPayload);
    api.onConnectionStatus(() => {
      /* state colouring comes through the tile values; nothing extra needed */
    });

    // Esc leaves fullscreen (defense in depth alongside the main-process global
    // shortcut). CSP-safe: wired via addEventListener, never an inline handler.
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        window.outputAPI.leaveFullscreen();
      }
    });

    // Recompute on every geometry change: the ResizeObserver on #multiview
    // fires in BOTH fullscreen and windowed mode (including when the operator
    // drags the window narrower to a 4:3 aspect), and the window.resize
    // listener is a belt-and-braces fallback for environments where the
    // observer's initial/async delivery lags. renderTiles() already recomputes
    // on every tile-count / content change.
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => updateTileFont());
      ro.observe(root);
    }
    window.addEventListener('resize', updateTileFont);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
