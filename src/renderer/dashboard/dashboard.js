/*
 * Dashboard renderer (v0.4.0). The main window is a control console, not a
 * data display: it shows Time-of-Day, a compact Timer, a Monitored-Instances
 * status panel (online dot + show-on-output toggle per card), and the output
 * mode / open controls. The full per-card readout lives in the output window.
 *
 * Passive view: paints snapshots pushed from main and sends intents through
 * window.dashboardAPI. All Companion strings rendered via textContent (never
 * innerHTML). No polling here (main owns the single poller).
 */
'use strict';

(function () {
  const api = window.dashboardAPI;
  const Format = window.Format;

  // ---- in-memory UI state (persisted copy lives in main/store) -------------
  let cards = []; // [{id, connectionLabel, title, customVariables}]
  let outputSelection = []; // [cardId]
  let connections = []; // last known /api/connections list
  let lastSnapshot = null; // last data snapshot (sources keyed by label)
  let outputMode = 'windowed'; // last known output mode ('fullscreen'|'windowed')
  let savedDisplayId = null; // persisted output display id (selector default)
  let displayCount = 0; // UX hint only — never the gate for fullscreen

  // ---- element refs --------------------------------------------------------
  const el = {
    tod: document.getElementById('tod'),
    timerBlock: document.getElementById('timerBlock'),
    timerValue: document.getElementById('timerValue'),
    status: document.getElementById('connectionStatus'),
    setupBtn: document.getElementById('setupBtn'),
    setupModal: document.getElementById('setupModal'),
    closeSetupBtn: document.getElementById('closeSetupBtn'),
    instancesPanel: document.getElementById('instancesPanel'),
    host: document.getElementById('cfgCompanionHost'),
    connectBtn: document.getElementById('connectBtn'),
    connectNote: document.getElementById('connectNote'),
    addConnectionSelect: document.getElementById('addConnectionSelect'),
    addCardTitle: document.getElementById('addCardTitle'),
    addCardBtn: document.getElementById('addCardBtn'),
    cardList: document.getElementById('cardList'),
    displaySelect: document.getElementById('displaySelect'),
    refreshDisplaysBtn: document.getElementById('refreshDisplaysBtn'),
    modeFullscreenBtn: document.getElementById('modeFullscreenBtn'),
    modeWindowedBtn: document.getElementById('modeWindowedBtn'),
    modeNote: document.getElementById('modeNote'),
    openOutputBtn: document.getElementById('openOutputBtn'),
    closeOutputBtn: document.getElementById('closeOutputBtn'),
    outputNote: document.getElementById('outputNote'),
    outputTarget: document.getElementById('outputTarget'),
    persistNote: document.getElementById('persistNote'),
    setupPersistNote: document.getElementById('setupPersistNote')
  };

  // ---- helpers -------------------------------------------------------------
  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'card-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  function showNote(node, text) {
    node.textContent = text;
    node.classList.remove('hidden');
  }
  function hideNote(node) {
    node.classList.add('hidden');
  }

  // Module guard mirrors fieldsForModule: never a bare c.moduleId.includes(...).
  function connectionKind(conn) {
    const descriptor = Format.fieldsForModule(conn && conn.moduleId);
    return descriptor.kind; // 'oscpoint' | 'stagetimer' | 'fallback'
  }

  function connByLabel(label) {
    return connections.find((c) => c && c.label === label) || null;
  }

  // ---- connection status ---------------------------------------------------
  function renderStatus(connected, host) {
    const hostStr = host || el.host.value || '';
    if (connected) {
      el.status.textContent = `● Connected\n(${hostStr})`;
      el.status.classList.add('status-good');
      el.status.classList.remove('status-bad');
    } else {
      el.status.textContent = `● Disconnected\n(${hostStr})`;
      el.status.classList.add('status-bad');
      el.status.classList.remove('status-good');
    }
  }

  // ---- compact Timer (first monitored StageTimer card) ---------------------
  // Presence rule (FR-42/NIT-3): hide the block only when NO monitored card
  // resolves to StageTimer (and before the first tick resolves modules). When
  // one resolves but timer1_time is absent/stale/failed, stay visible and show
  // '—' (never a stale value, never silently blank).
  function renderTimer() {
    const sources = (lastSnapshot && lastSnapshot.sources) || {};
    let resolved = null; // first monitored card routing to StageTimer
    for (const card of cards) {
      const conn = connByLabel(card.connectionLabel);
      // Module resolution uses the live-resolved moduleId via the guard.
      if (conn && Format.fieldsForModule(conn.moduleId).kind === 'stagetimer') {
        resolved = card;
        break;
      }
    }
    if (!resolved) {
      el.timerBlock.classList.add('hidden');
      return;
    }
    el.timerBlock.classList.remove('hidden');
    const source = sources[resolved.connectionLabel];
    const values = source ? source.values : {};
    el.timerValue.textContent = Format.val(values, 'timer1_time');
  }

  // ---- Monitored Instances panel (status only — no per-field readout) ------
  function renderInstances() {
    el.instancesPanel.textContent = '';
    if (cards.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty';
      empty.textContent = 'No monitored instances yet. Open ⚙ Setup to add one.';
      el.instancesPanel.appendChild(empty);
      return;
    }
    for (const card of cards) {
      const row = document.createElement('div');
      row.className = 'instance-row';

      const dot = document.createElement('span');
      dot.className = 'dot ' + Format.instanceOnline(lastSnapshot, card.connectionLabel);
      row.appendChild(dot);

      const title = document.createElement('span');
      title.className = 'instance-title';
      title.textContent = card.title || card.connectionLabel;
      row.appendChild(title);

      const label = document.createElement('span');
      label.className = 'instance-label';
      label.textContent = card.connectionLabel;
      row.appendChild(label);

      const toggle = document.createElement('label');
      toggle.className = 'show-toggle';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = outputSelection.includes(card.id);
      cb.addEventListener('change', () => toggleOutputCard(card.id, cb.checked));
      toggle.appendChild(cb);
      const txt = document.createElement('span');
      txt.textContent = ' show on output';
      toggle.appendChild(txt);
      row.appendChild(toggle);

      el.instancesPanel.appendChild(row);
    }
  }

  function renderConsole() {
    renderTimer();
    renderInstances();
  }

  // ---- setup modal: connection picker + card list --------------------------
  function populateConnectionPicker() {
    el.addConnectionSelect.textContent = '';
    const enabled = connections.filter((c) => c && c.enabled && typeof c.label === 'string');
    if (enabled.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(connect to list connections)';
      el.addConnectionSelect.appendChild(opt);
      return;
    }
    for (const c of enabled) {
      const opt = document.createElement('option');
      opt.value = c.label;
      opt.textContent = `${c.label}  [${Format.kindLabel(connectionKind(c))}]`;
      el.addConnectionSelect.appendChild(opt);
    }
  }

  function renderCardList() {
    el.cardList.textContent = '';
    if (cards.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'label';
      empty.textContent = 'No cards yet. Pick a connection and Add Card.';
      el.cardList.appendChild(empty);
      return;
    }
    cards.forEach((card, index) => {
      const item = document.createElement('div');
      item.className = 'list-item';

      const name = document.createElement('span');
      name.className = 'grow';
      name.textContent = `${card.title || card.connectionLabel} (${card.connectionLabel})`;
      item.appendChild(name);

      const rename = document.createElement('button');
      rename.type = 'button';
      rename.textContent = 'Rename';
      rename.addEventListener('click', () => beginRename(card, name));
      item.appendChild(rename);

      const up = document.createElement('button');
      up.type = 'button';
      up.textContent = '↑';
      up.disabled = index === 0;
      up.addEventListener('click', () => moveCard(index, -1));
      item.appendChild(up);

      const down = document.createElement('button');
      down.type = 'button';
      down.textContent = '↓';
      down.disabled = index === cards.length - 1;
      down.addEventListener('click', () => moveCard(index, 1));
      item.appendChild(down);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'card-remove';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => removeCard(card.id));
      item.appendChild(remove);

      el.cardList.appendChild(item);
    });
  }

  // CSP-safe inline rename: swap the name span for a text input pre-filled with
  // the current title; commit on Enter/blur (trim + <=60 chars), Escape cancels
  // (re-render without writing). No window.prompt(), no innerHTML, no inline
  // handlers. Blank commits as empty string (display still falls back to the
  // connection label via renderCardList()).
  function beginRename(card, nameSpan) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'grow';
    input.maxLength = 60;
    input.value = card.title;
    let done = false;

    function commit() {
      if (done) return;
      done = true;
      // Resolve by id: `cards` is replaced on every data push, so the `card`
      // captured at Rename-click time may be stale by now.
      if (Format.renameCardTitle(cards, card.id, input.value)) persistCards();
      renderCardList();
      renderConsole();
    }
    function cancel() {
      if (done) return;
      done = true;
      renderCardList();
    }

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    });
    input.addEventListener('blur', commit);

    nameSpan.replaceWith(input);
    input.focus();
    input.select();
  }

  // ---- intents -------------------------------------------------------------
  async function persistCards() {
    const res = await api.setCards(cards);
    if (!res || !res.ok) {
      showNote(el.persistNote, 'Settings could not be saved to disk; kept for this session only.');
    } else {
      hideNote(el.persistNote);
    }
  }

  async function persistOutputSelection() {
    const res = await api.setOutputSelection(outputSelection);
    if (!res || !res.ok) {
      showNote(el.persistNote, 'Settings could not be saved to disk; kept for this session only.');
    } else {
      hideNote(el.persistNote);
    }
  }

  function addCard() {
    const label = el.addConnectionSelect.value;
    if (!label) return;
    // Optional operator descriptor. Blank persists as EMPTY STRING — the
    // blank->connectionLabel substitution happens ONLY at render time, never
    // here. No predefined/positional default labels (change 3).
    const title = (el.addCardTitle.value || '').trim().slice(0, 60);
    cards.push({
      id: uuid(),
      connectionLabel: label,
      title,
      customVariables: []
    });
    el.addCardTitle.value = '';
    persistCards();
    renderCardList();
    renderConsole();
  }

  function removeCard(id) {
    cards = cards.filter((c) => c.id !== id);
    outputSelection = outputSelection.filter((cid) => cid !== id);
    persistCards();
    persistOutputSelection();
    renderCardList();
    renderConsole();
  }

  function moveCard(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= cards.length) return;
    const tmp = cards[index];
    cards[index] = cards[target];
    cards[target] = tmp;
    persistCards();
    renderCardList();
    renderConsole();
  }

  function toggleOutputCard(id, on) {
    if (on) {
      if (!outputSelection.includes(id)) outputSelection.push(id);
    } else {
      outputSelection = outputSelection.filter((cid) => cid !== id);
    }
    persistOutputSelection();
  }

  async function doConnect() {
    hideNote(el.connectNote);
    const res = await api.connect(el.host.value);
    if (res && res.ok) {
      connections = res.connections || [];
      renderStatus(true, el.host.value);
      populateConnectionPicker();
      renderConsole();
    } else {
      const code = res ? res.error : 'ipc-error';
      const msgs = {
        'bad-host': 'Invalid host. Use IP:port (port defaults to 8000).',
        unreachable: 'Could not reach Companion at that host.',
        'bad-response': 'Companion responded with an error.',
        'ipc-error': 'Internal error contacting the main process.'
      };
      showNote(el.connectNote, msgs[code] || 'Connection failed.');
      renderStatus(false, el.host.value);
    }
  }

  async function refreshDisplays() {
    const res = await api.listDisplays();
    const previous = Number(el.displaySelect.value);
    el.displaySelect.textContent = '';
    if (!res || !res.ok) {
      const opt = document.createElement('option');
      opt.textContent = '(unable to list displays)';
      el.displaySelect.appendChild(opt);
      return;
    }
    for (const d of res.displays) {
      const opt = document.createElement('option');
      opt.value = String(d.id);
      opt.textContent = `${d.label}${d.isPrimary ? ' (primary)' : ''} ${d.bounds.width}x${d.bounds.height}`;
      el.displaySelect.appendChild(opt);
    }
    // Keep the operator's pick across a rebuild (else saved, else first external).
    const keep = Format.pickDisplaySelection(res.displays, previous, savedDisplayId);
    if (keep != null) el.displaySelect.value = String(keep);
    // The list and the count must never disagree: update both together.
    displayCount = res.displays.length;
    reflectModeControls();
  }

  // ---- output-mode controls ------------------------------------------------
  // getDisplayCount() is only a UX hint: annotate/disable the Fullscreen option
  // when the count is < 2. It is NEVER the gate — the main-process
  // effectiveOutputMode owns the real single-display safety decision.
  async function refreshDisplayCount() {
    const res = await api.getDisplayCount();
    displayCount = res && res.ok && Number.isFinite(res.count) ? res.count : 0;
    reflectModeControls();
  }

  function reflectModeControls() {
    const single = displayCount < 2;
    el.modeFullscreenBtn.disabled = single;
    el.modeFullscreenBtn.classList.toggle('active', outputMode === 'fullscreen' && !single);
    el.modeWindowedBtn.classList.toggle('active', outputMode === 'windowed' || single);
    if (single) {
      showNote(el.modeNote, 'Only one display detected — output stays windowed. If a second monitor is connected, set Windows to Extend (Win+P), not Duplicate.');
    } else {
      hideNote(el.modeNote);
    }
  }

  async function setMode(mode) {
    hideNote(el.outputNote);
    const res = await api.setOutputMode(mode);
    if (!res) {
      showNote(el.modeNote, 'Could not set the output mode.');
      return;
    }
    if (res.error === 'bad-mode') {
      showNote(el.modeNote, 'Unknown output mode.');
      return;
    }
    // Reflect the EFFECTIVE mode the main process actually applied.
    outputMode = res.effectiveMode || mode;
    if (res.reason === 'single-display') {
      showNote(el.modeNote, 'Second display not detected — output stays windowed.');
    } else if (res.reason === 'display-unresolved') {
      showNote(el.modeNote, 'Output display needs re-picking — opened windowed for now.');
    } else {
      hideNote(el.modeNote);
    }
    if (res.error === 'persist-failed') {
      showNote(el.persistNote, 'Settings could not be saved to disk; kept for this session only.');
    }
    reflectModeControls();
  }

  async function openOutput() {
    hideNote(el.outputNote);
    let id = Number(el.displaySelect.value);
    // The numeric-display gate applies to FULLSCREEN only; windowed ignores it.
    if (outputMode === 'fullscreen' && !Number.isFinite(id)) {
      showNote(el.outputNote, 'Pick a display first.');
      return;
    }
    if (!Number.isFinite(id)) id = undefined;
    const res = await api.openOutput(id, outputMode);
    if (res && res.error !== 'display-unavailable' && Number.isFinite(id)) savedDisplayId = id;
    if (res && res.ok) {
      if (res.effectiveMode) outputMode = res.effectiveMode;
      setOutputTargetLabel(res.display ? res.display.label : null);
      if (res.reason === 'single-display') {
        showNote(el.modeNote, 'Second display not detected — output opened windowed.');
      }
      reflectModeControls();
    } else if (res && res.error === 'display-unavailable') {
      showNote(el.outputNote, 'That display is gone. Refreshed the list — pick again.');
      refreshDisplays();
    } else if (res && res.error === 'persist-failed') {
      if (res.effectiveMode) outputMode = res.effectiveMode;
      setOutputTargetLabel(res.display ? res.display.label : null);
      showNote(el.persistNote, 'Settings could not be saved to disk; kept for this session only.');
      reflectModeControls();
    } else {
      showNote(el.outputNote, 'Could not open the output window.');
    }
  }

  async function closeOutput() {
    await api.closeOutput();
    setOutputTargetLabel(null);
  }

  function setOutputTargetLabel(label) {
    el.outputTarget.textContent = 'Output → ' + (label || '(none)');
  }

  // ---- modal wiring --------------------------------------------------------
  function openSetup() {
    el.setupModal.classList.add('is-open');
    el.host.value = (lastConfigHost || el.host.value || '');
    populateConnectionPicker();
    renderCardList();
    refreshDisplays();
  }
  function closeSetup() {
    el.setupModal.classList.remove('is-open');
  }

  let lastConfigHost = '';

  // ---- data subscriptions --------------------------------------------------
  function applySnapshot(snapshot) {
    lastSnapshot = snapshot;
    if (snapshot) {
      if (Array.isArray(snapshot.connections)) connections = snapshot.connections;
      if (el.tod) el.tod.textContent = snapshot.timeOfDay || '--:--:--';
      renderStatus(snapshot.connected, snapshot.host);
    }
  }

  function wireEvents() {
    el.setupBtn.addEventListener('click', openSetup);
    el.closeSetupBtn.addEventListener('click', closeSetup);
    el.connectBtn.addEventListener('click', doConnect);
    el.addCardBtn.addEventListener('click', addCard);
    el.refreshDisplaysBtn.addEventListener('click', refreshDisplays);
    el.modeFullscreenBtn.addEventListener('click', () => setMode('fullscreen'));
    el.modeWindowedBtn.addEventListener('click', () => setMode('windowed'));
    el.openOutputBtn.addEventListener('click', openOutput);
    el.closeOutputBtn.addEventListener('click', closeOutput);
  }

  async function init() {
    wireEvents();

    const state = await api.getState();
    if (state && state.ok) {
      const cfg = state.config || {};
      cards = Array.isArray(cfg.cards) ? cfg.cards : [];
      outputSelection = Array.isArray(cfg.outputSelection) ? cfg.outputSelection : [];
      lastConfigHost = cfg.host || '';
      el.host.value = lastConfigHost;
      if (cfg.outputMode === 'fullscreen' || cfg.outputMode === 'windowed') {
        outputMode = cfg.outputMode;
      }
      if (cfg.outputDisplay && typeof cfg.outputDisplay.id === 'number') {
        savedDisplayId = cfg.outputDisplay.id;
      }
      if (cfg.outputDisplay && cfg.outputDisplay.label) {
        setOutputTargetLabel(cfg.outputDisplay.label);
      }
      applySnapshot(state.snapshot);
    }
    renderConsole();
    refreshDisplayCount();
    reflectModeControls();

    // push subscriptions
    api.onData((payload) => {
      if (!payload) return;
      if (Array.isArray(payload.cards)) cards = payload.cards;
      applySnapshot(payload.snapshot);
      renderConsole();
    });
    api.onConnectionStatus((status) => {
      if (status) renderStatus(status.connected, status.host);
    });
    api.onOutputTarget((info) => {
      if (!info) return;
      if (info.displaysChanged) {
        // Display connected/removed: re-query the list and count (no restart).
        refreshDisplays();
        refreshDisplayCount();
        return;
      }
      if (info.repick) {
        // A saved output display changed/absent on launch: never guess a
        // monitor — open Setup and prompt the operator to re-pick (§2.12).
        el.outputTarget.textContent = 'Output → re-pick needed';
        openSetup();
        const why =
          info.reason === 'display-absent'
            ? 'The saved output display is gone.'
            : 'The saved output display changed.';
        showNote(el.outputNote, why + ' Pick a display and open output again.');
        return;
      }
      if (info.hint) showNote(el.outputNote, info.hint);
      if (info.windowed) outputMode = 'windowed';
      setOutputTargetLabel(info.open ? info.label : null);
      if (info.movedToPrimary) {
        setOutputTargetLabel(info.label);
      }
      if (info.note) {
        showNote(el.modeNote, info.note);
      }
      reflectModeControls();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
