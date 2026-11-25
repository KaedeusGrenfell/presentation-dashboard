/*
 * Shared, pure helper functions used by BOTH the main process (CommonJS
 * `require`) and the renderer windows (classic `<script>` load).
 *
 * Module-loading decision (design plan steps 2-3): this file is authored as a
 * classic script that attaches its API to a browser global (`window.Format`)
 * and ALSO exports via `module.exports` when `module` exists (Node / require).
 * There is a single source of truth for the variable-name lists and the
 * field-mapping / status-colour / grid-math logic; neither main nor renderer
 * duplicates it.
 *
 * All functions here are pure and never throw on malformed input.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.Format = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // --- Module descriptors ---------------------------------------------------
  // Each descriptor lists the Companion variables to request and how to render
  // them. `variables` is the exact set the poller fetches for that module.
  //
  // Descriptor fields (v0.5.0):
  //   kind          internal kind string (drives the picker label via kindLabel)
  //   variables     exact post-prefix variable names the poller fetches
  //   leadVariable  the large countdown/lead value on an output tile
  //   stateVariable key of the transport-state variable fed to the red rule, or
  //                 null when the module exposes no transport state (red rule is
  //                 then remaining-only). Added in v0.5.0.
  //   noCritical    true -> leadIsCritical always returns false (count-up timer).
  //   leadTransform optional pure (raw)=>string|null applied to the lead value
  //                 before parseRemainingSeconds in leadIsCritical ONLY (§6.1a);
  //                 does NOT change what the row displays. Absent -> identity.
  //   rows          label + key in display order; `compose`/`sep` for composites;
  //                 `status:true` applies statusClass colours; `lead:true` marks
  //                 the emphasised lead row (and the row the .critical red class
  //                 toggles on).

  // --- v0.5.0 module-id routing constants -----------------------------------
  // The Companion moduleId reported by GET /api/connections is the module
  // PACKAGE id and may DIFFER from the variable-namespace prefix used in
  // docs/CompanionModule-variables.md. The ids below were verified against the
  // companion-module manifest `id` fields (companion/manifest.json):
  //   QLab     -> 'figure53-qlab-advance'  (variable prefix: qlabfb)
  //               Verified: manifest id of bitfocus/companion-module-figure53-qlab-advance
  //               ("QLab with feedback", shortname "qlabfb" — the module that emits
  //               the r_* feedback variables this descriptor reads). Its legacyIds
  //               include 'figure53-qlab' and 'qlab'; if your Companion install
  //               reports one of those instead, change QLAB_MODULE_ID below.
  //   Mitti    -> 'imimot-mitti'           (variable prefix: mitti)
  //               Verified: manifest id of bitfocus/companion-module-imimot-mitti
  //               (legacyId 'mitti').
  //   Millumin -> 'anomes-millumin'        (variable prefix: millumin)
  //               Verified: manifest id of bitfocus/companion-module-anomes-millumin
  //               (legacyId 'millumin').
  // Operator note: if your Companion reports a different module id for any of
  // these, edit the matching constant here (see README "v0.5.0 changes").
  const QLAB_MODULE_ID = 'figure53-qlab-advance';
  const MITTI_MODULE_ID = 'imimot-mitti';
  const MILLUMIN_MODULE_ID = 'anomes-millumin';

  // OSCPoint filename variable (v0.5.2). Confirmed working against a live
  // Companion (v0.5.3 testing). Chosen from the module source/docs (FEEDBACKS.md "Current presentation
  // filename"). Operator: confirm in the connection's Variables tab. The
  // alternative is 'presentationsSelectedFilename' (the entry selected in the
  // module's picker, which can differ from the focused presentation). A wrong
  // name fails silently (the poller stores '' and the line is hidden).
  // One-line change point.
  const OSCPOINT_FILE_VARIABLE = 'presentationName';
  // OSCPoint (zinc-oscpoint). Slide is rendered as "currentSlide / slideCount".
  const OSCPOINT_DESCRIPTOR = {
    kind: 'oscpoint',
    variables: [
      OSCPOINT_FILE_VARIABLE,
      'currentSlide',
      'slideCount',
      'mediaDurationTrimmedFormatted',
      'mediaRemainingFormatted',
      'mediaState',
      'state'
    ],
    // The variable used as the large "lead" value on an output tile.
    leadVariable: 'mediaRemainingFormatted',
    // Filename line variable (not a data row). '(none)' is the module's
    // pre-feedback default; matched exactly (case-sensitive) after trim.
    fileVariable: OSCPOINT_FILE_VARIABLE,
    fileEmpty: ['(none)'],
    // Transport state fed to the (unchanged) v0.4.1 remainingIsCritical path.
    stateVariable: 'mediaState',
    // Dashboard rows, in display order. `status:true` applies status colours.
    rows: [
      { key: 'slide', label: 'Slide', compose: ['currentSlide', 'slideCount'], sep: ' / ' },
      { key: 'mediaDurationTrimmedFormatted', label: 'Media Duration' },
      { key: 'mediaRemainingFormatted', label: 'Time Remaining', lead: true },
      { key: 'mediaState', label: 'Media State', status: true },
      { key: 'state', label: 'Presentation', status: true }
    ]
  };

  // StageTimer (moduleId contains 'stagetimer'). The timer is a count-up value
  // that is NOT part of the red rule: `lead:true` gives it visual emphasis only
  // and `noCritical:true` guarantees leadIsCritical never reddens it.
  const STAGETIMER_DESCRIPTOR = {
    kind: 'stagetimer',
    variables: ['timer1_time'],
    leadVariable: 'timer1_time',
    noCritical: true,
    rows: [{ key: 'timer1_time', label: 'Timer', lead: true }]
  };

  // QLab (variable prefix qlabfb; moduleId QLAB_MODULE_ID). Leads with the full
  // HH:MM:SS remaining form r_hhmmss and HAS a running-cue status r_stat that
  // drives the stay-red-until-stopped rule (§6.3).
  const QLAB_DESCRIPTOR = {
    kind: 'qlab',
    variables: ['r_hhmmss', 'r_name', 'r_num', 'r_stat', 'e_time'],
    leadVariable: 'r_hhmmss',
    stateVariable: 'r_stat', // running-cue status -> stay-red-until-stopped
    rows: [
      { key: 'r_hhmmss', label: 'Time Remaining', lead: true },
      { key: 'r_name', label: 'Running Cue' },
      { key: 'r_num', label: 'Cue Number' },
      { key: 'r_stat', label: 'Status', status: true },
      { key: 'e_time', label: 'Elapsed' } // raw passthrough, never parsed
    ]
  };

  // Mitti (variable prefix mitti; moduleId MITTI_MODULE_ID). Leads with the
  // always-full HH:MM:SS form cueTimeLeft_hhmmss, which carries Mitti's standard
  // leading '-' timecode prefix (e.g. '-00:00:20'); the widened
  // parseRemainingSeconds strips it before the <=30s test. Mitti exposes NO
  // transport state, so stateVariable is null and the red rule is remaining-only.
  const MITTI_DESCRIPTOR = {
    kind: 'mitti',
    variables: ['cueTimeLeft_hhmmss', 'cueTimeElapsed', 'currentCueID'],
    leadVariable: 'cueTimeLeft_hhmmss',
    stateVariable: null, // no transport state -> remaining-only red rule
    rows: [
      { key: 'cueTimeLeft_hhmmss', label: 'Time Remaining', lead: true },
      { key: 'cueTimeElapsed', label: 'Elapsed' }, // raw passthrough, never parsed
      { key: 'currentCueID', label: 'Current Cue' }
    ]
  };

  // Millumin (variable prefix millumin; moduleId MILLUMIN_MODULE_ID). First media
  // layer (firstByIndex). Leads with media_firstByIndex_remainingTime; NO
  // transport state, so the red rule is remaining-only. currentColumnIndex is
  // intentionally omitted (the column NAME is the operator-facing readout);
  // media_firstByIndex_progress is a raw passthrough (no numeric/unit formatting).
  // leadTransform is left unset: the widened parseRemainingSeconds covers colon /
  // bare / leading-dash / trailing-fraction forms. If a live install reveals a
  // shape outside that grammar, set MILLUMIN_DESCRIPTOR.leadTransform (§6.1a).
  const MILLUMIN_DESCRIPTOR = {
    kind: 'millumin',
    variables: [
      'media_firstByIndex_remainingTime',
      'media_firstByIndex_duration',
      'media_firstByIndex_elapsedTime',
      'media_firstByIndex_progress',
      'currentColumnName'
    ],
    leadVariable: 'media_firstByIndex_remainingTime',
    stateVariable: null, // no transport state -> remaining-only red rule
    rows: [
      { key: 'media_firstByIndex_remainingTime', label: 'Time Remaining', lead: true },
      { key: 'media_firstByIndex_duration', label: 'Duration' },
      { key: 'media_firstByIndex_elapsedTime', label: 'Elapsed' },
      { key: 'media_firstByIndex_progress', label: 'Progress' }, // raw passthrough
      { key: 'currentColumnName', label: 'Current Column' }
    ]
  };

  // Any other / missing / non-string moduleId. The card still renders its
  // label + moduleId and any operator-chosen customVariables.
  const FALLBACK_DESCRIPTOR = {
    kind: 'fallback',
    variables: [], // filled from the card's customVariables at poll time
    leadVariable: null,
    rows: [] // built dynamically from customVariables
  };

  /**
   * Verbatim status-colour rule ported from the original dashboard.
   * Lowercased value: includes 'running'/'playing' -> good; 'pause' -> warning;
   * 'stop' -> bad; otherwise no class.
   * @returns {'status-good'|'status-warning'|'status-bad'|''}
   */
  function statusClass(value) {
    const v = (typeof value === 'string' ? value : String(value == null ? '' : value)).toLowerCase();
    if (v.includes('running') || v.includes('playing')) return 'status-good';
    if (v.includes('pause')) return 'status-warning';
    if (v.includes('stop')) return 'status-bad';
    return '';
  }

  /**
   * Map a moduleId to its field descriptor. NEVER throws: a null/undefined/
   * number/non-string moduleId coerces to '' and routes to the fallback.
   */
  function fieldsForModule(moduleId) {
    const id = typeof moduleId === 'string' ? moduleId : '';
    if (id === 'zinc-oscpoint') return OSCPOINT_DESCRIPTOR;
    if (id.includes('stagetimer')) return STAGETIMER_DESCRIPTOR;
    if (id === QLAB_MODULE_ID) return QLAB_DESCRIPTOR;
    if (id === MITTI_MODULE_ID) return MITTI_DESCRIPTOR;
    if (id === MILLUMIN_MODULE_ID) return MILLUMIN_DESCRIPTOR;
    return FALLBACK_DESCRIPTOR;
  }

  /**
   * A failed/absent individual variable renders as an em-dash. Pure; ported
   * verbatim from the v0.3.0 dashboard so both the console and output windows
   * share one em-dash rule.
   */
  function val(values, key) {
    const v = values ? values[key] : undefined;
    return v === undefined || v === null || v === '' ? '—' : v;
  }

  /**
   * Single generic rule for every descriptor row (design §4.5.2).
   * - Composite row (`row.compose` is an array): join each part through val()
   *   with `row.sep` (default ' '); if every part is empty the whole row
   *   collapses to a single em dash.
   * - Plain row: single values[row.key], em dash when absent.
   */
  function renderRowValue(values, row) {
    if (Array.isArray(row.compose)) {
      const parts = row.compose.map((k) => val(values, k));
      const allEmpty = parts.every((p) => p === '—');
      return allEmpty ? '—' : parts.join(row.sep || ' ');
    }
    return val(values, row.key);
  }

  /**
   * Instance online state for the console's per-instance dot (design §4.2).
   * Returns 'online' iff the app is connected AND a live, enabled connection
   * with a matching label exists; otherwise 'offline'. Pure and non-throwing:
   * guards every connection item before property access, so a malformed item
   * ({ moduleId: null }, missing props) or a non-array `connections` is safe.
   */
  function instanceOnline(snapshot, label) {
    if (!snapshot || snapshot.connected !== true) return 'offline';
    const connections = snapshot.connections;
    if (!Array.isArray(connections)) return 'offline';
    const live = connections.some(
      (c) => c && c.label === label && c.enabled
    );
    return live ? 'online' : 'offline';
  }

  /**
   * Multiview grid geometry for n tiles.
   * cols = ceil(sqrt(n)), rows = ceil(n / cols). n<=0 -> 1x1 (no divide-by-0).
   */
  function multiviewGrid(n) {
    const count = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    if (count <= 0) return { cols: 1, rows: 1 };
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    return { cols, rows };
  }

  // --- v0.4.1 output-tile sizing (both-axis, §9.1) --------------------------
  // Each output tile renders a FULL multi-row readout, so the base font must be
  // bounded by BOTH the tile height (divided by the weighted value-row count,
  // plus the name header) AND the tile width (so the longest row's label+value
  // fits). The result is a single --tile-font px value the CSS scales rows from
  // via em. All constants are exported so tests track any change to them.
  const MIN_TILE_FONT = 9; // never shrink below this (px)
  const MAX_TILE_FONT = 48; // never grow beyond this (px)
  const ROW_LINE_EM = 1.3; // a value row's line-height (matches output.css .row)
  const LEAD_ROW_EM = 1.6; // the lead/countdown row is bigger (matches .lead-row)
  const NAME_ROW_EM = 0.9; // the tile-name header font (matches .tile-name)
  const NAME_BOX_EM = 0.7; // name margin + border + padding budget
  const CHAR_WIDTH_EM = 0.58; // approx average glyph advance per em
  // v0.5.2 filename line under the tile name (mirrored in output.css .tile-file).
  const FILE_FONT_EM = 0.7; // smaller than the 0.9em label
  const FILE_LINE_HEIGHT = 1.25;
  const FILE_FONT_MIN_PX = 9; // legibility floor (CSS max(0.7em, 9px))
  const FILE_NAME_MAX_CHARS = 200;

  /**
   * Compute the per-tile base font (px) from the tile's CONTENT-box dimensions.
   * `rowCount` is the weighted VALUE-row count (the name header is added once
   * inside this fn — do NOT include it in `rowCount`). `longestRowLen` is the
   * longest rendered row's character length (label + separator + value),
   * optionally pre-weighted for a lead row by the caller.
   *
   * Height budget: tileHeight / ((name) + rowCount * line-height).
   * Width budget:  tileWidth / (longestRowLen * per-char advance).
   * Result is min(height,width) clamped to [MIN_TILE_FONT, MAX_TILE_FONT].
   * Optional `fileLines` (only the value 1 counts) adds the filename line under
   * the name: its height is max(FILE_FONT_EM*f, FILE_FONT_MIN_PX)*FILE_LINE_HEIGHT
   * px, solved in closed form. Anything else is 0 (v0.4.1 result exactly).
   * Pure; never throws; degenerate inputs clamp to MIN_TILE_FONT (never 0/NaN).
   */
  function computeTileFont(tileWidth, tileHeight, rowCount, longestRowLen, fileLines) {
    const w = Number.isFinite(tileWidth) && tileWidth > 0 ? tileWidth : 0;
    const h = Number.isFinite(tileHeight) && tileHeight > 0 ? tileHeight : 0;
    const rows = Number.isFinite(rowCount) && rowCount >= 1 ? rowCount : NaN;
    const cols =
      Number.isFinite(longestRowLen) && longestRowLen >= 1 ? longestRowLen : 16;
    if (w <= 0 || h <= 0 || !Number.isFinite(rows)) {
      return MIN_TILE_FONT;
    }
    const verticalEm = NAME_ROW_EM + NAME_BOX_EM + rows * ROW_LINE_EM;
    let heightBound;
    if (fileLines === 1) {
      const a = h / (verticalEm + FILE_FONT_EM * FILE_LINE_HEIGHT);
      heightBound =
        a * FILE_FONT_EM >= FILE_FONT_MIN_PX
          ? a
          : (h - FILE_FONT_MIN_PX * FILE_LINE_HEIGHT) / verticalEm;
    } else {
      heightBound = h / verticalEm;
    }
    const widthBound = w / (cols * CHAR_WIDTH_EM);
    const raw = Math.min(heightBound, widthBound);
    if (!Number.isFinite(raw) || raw <= 0) return MIN_TILE_FONT;
    return Math.max(MIN_TILE_FONT, Math.min(raw, MAX_TILE_FONT));
  }

  /**
   * Parse a formatted remaining-time string to non-negative integer seconds.
   *
   * v0.5.0 widened grammar (strict superset of the v0.4.1 unsigned M:SS /
   * H:MM:SS form): an OPTIONAL single leading '-' (stripped before the digit
   * check — this is a timecode prefix, e.g. Mitti's '-00:00:20', NOT a negative
   * sign), then 1-3 colon-separated parts where every part is all-digits EXCEPT
   * the last part may carry a trailing '.<digits>' fraction, which is floored
   * (truncated toward zero) to whole seconds. A bare all-digits seconds count
   * ('20', '95') is therefore valid (1 part).
   *
   * Examples: '20'->20, '95'->95, '-20'->20, '-00:00:20'->20, '-0:20'->20,
   * '0:20.5'->20, '20.0'->20, '20.9'->20, '1:02:03.7'->3723, '0:20'->20,
   * '1:02:03'->3723.
   *
   * Returns null for null/undefined/non-string, empty, em-dash, '--:--',
   * >3 parts ('1:2:3:4'), a sign that is not a single leading '-' ('--0:10',
   * '1-:20'), a trailing dot with no digits ('0:20.'), a non-numeric fraction
   * ('0:20.x'), or any other stray character. Pure; never throws.
   *
   * NOTE: this intentionally CHANGES the v0.4.1 contract for a single leading-'-'
   * input ('-0:10'/'-00:10' now parse to 10, not null) to fix the Mitti
   * silent-inert-red bug. OSCPoint/StageTimer leads never carry a leading '-',
   * so their results are unaffected. remainingIsCritical is not modified.
   */
  function parseRemainingSeconds(formatted) {
    if (typeof formatted !== 'string') return null;
    let s = formatted.trim();
    if (s === '') return null;
    // Strip a single optional leading '-' (timecode prefix, not a negation).
    if (s[0] === '-') s = s.slice(1);
    if (s === '') return null;
    const parts = s.split(':');
    if (parts.length < 1 || parts.length > 3) return null;
    const nums = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const isLast = i === parts.length - 1;
      if (isLast) {
        // Last part may carry a trailing .<digits> fraction (floored).
        const m = /^(\d+)(?:\.(\d+))?$/.exec(p);
        if (!m) return null;
        nums.push(Number(m[1])); // floor: drop the fractional digits
      } else {
        if (!/^\d+$/.test(p)) return null;
        nums.push(Number(p));
      }
    }
    if (parts.length === 1) return nums[0];
    if (parts.length === 2) return nums[0] * 60 + nums[1];
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }

  /**
   * Media state is "stopped" when its lowercased string includes 'stop'
   * (reuses statusClass's bad-state semantics). Non-string -> false.
   */
  function isStopped(mediaState) {
    if (typeof mediaState !== 'string') return false;
    return mediaState.toLowerCase().includes('stop');
  }

  /**
   * The Time-Remaining value is critical (render red) when it parses to <=30s
   * AND the media is not stopped — so <=30 running -> red, <=30 PAUSED -> stays
   * red, stopped -> not red, >30 or unparseable -> not red. Pure; never throws.
   */
  function remainingIsCritical(remainingFormatted, mediaState) {
    const s = parseRemainingSeconds(remainingFormatted);
    return s != null && s <= 30 && !isStopped(mediaState);
  }

  // --- v0.5.0 QLab stopped-check (explicit set-membership) ------------------
  // The red-clear-on-stop behaviour depends on QLab's real r_stat strings,
  // which docs/CompanionModule-variables.md does not enumerate (only "Running
  // Cue Status"). An explicit set is used instead of the substring isStopped so
  // correctness does not hinge on the stopped string containing 'stop'.
  // [TODO verify on target install] the real r_stat strings; the placeholder set
  // below treats stopped/broken/loaded/none/'' as stopped (so a broken or
  // stopped cue clears red). 'paused' is deliberately NOT a member (a paused cue
  // stays red — requirement 4a). An unknown/unverified status is treated as NOT
  // stopped (fail-safe: a live cue at <=30s stays red).
  const QLAB_STOPPED_STATES = new Set(['stopped', 'broken', 'loaded', 'none', '']);

  /**
   * Pure; non-throwing. True iff `stat` names a stopped QLab cue state.
   * A non-string (null/undefined/number) is treated as NOT stopped (fail-safe:
   * an absent status leaves a live cue red) rather than coerced to the empty
   * string — the empty string is itself a reported stopped member, but the
   * absence of any status is not. So isQlabStopped('') === true but
   * isQlabStopped(null) === false.
   */
  function isQlabStopped(stat) {
    if (typeof stat !== 'string') return false;
    return QLAB_STOPPED_STATES.has(stat.trim().toLowerCase());
  }

  /**
   * Module-aware critical/red decision (§6.3). `descriptor` is a
   * fieldsForModule(...) result; `values` is the tile's raw values object.
   * - missing descriptor / non-string leadVariable -> false.
   * - descriptor.noCritical === true -> false (StageTimer count-up timer).
   * - descriptor.leadTransform (optional pure (raw)=>string|null) normalises the
   *   lead value before parsing (§6.1a); absent -> identity. Critical-only.
   * - descriptor.stateVariable == null -> remaining-only: red iff
   *   parseRemainingSeconds(lead) != null && <= 30 (empty/non-numeric -> false).
   * - descriptor.kind === 'qlab' -> red iff <=30s AND NOT isQlabStopped(r_stat).
   * - otherwise (OSCPoint) -> delegate to the UNCHANGED
   *   remainingIsCritical(lead, state) so OSCPoint stays byte-identical.
   * Pure; never throws.
   */
  function leadIsCritical(descriptor, values) {
    if (!descriptor || typeof descriptor.leadVariable !== 'string') return false;
    if (descriptor.noCritical === true) return false;
    const v = values || {};
    const raw = v[descriptor.leadVariable];
    const lead =
      typeof descriptor.leadTransform === 'function' ? descriptor.leadTransform(raw) : raw;
    if (descriptor.stateVariable == null) {
      const s = parseRemainingSeconds(lead);
      return s != null && s <= 30;
    }
    if (descriptor.kind === 'qlab') {
      const s = parseRemainingSeconds(lead);
      return s != null && s <= 30 && !isQlabStopped(v[descriptor.stateVariable]);
    }
    // OSCPoint and any future substring-state module: unchanged v0.4.1 path.
    return remainingIsCritical(lead, v[descriptor.stateVariable]);
  }

  // --- v0.5.0 add-card picker labels ----------------------------------------
  // Vendor-facing picker labels. 'fallback' is intentionally NOT listed here:
  // the `|| 'Other'` default is the single source of the "Other" string.
  const KIND_LABELS = {
    oscpoint: 'OSCPoint',
    stagetimer: 'StageTimer',
    qlab: 'QLab (Figure 53)',
    mitti: 'Mitti (Imimot)',
    millumin: 'Millumin (Anomes)'
  };

  /**
   * Filename line text for a tile, or '' when none should be shown. Single
   * presence/absence authority shared by painting and sizing. Pure; never throws.
   */
  function fileNameForTile(descriptor, values, available) {
    try {
      if (available === false || !descriptor) return '';
      const key = descriptor.fileVariable;
      if (typeof key !== 'string' || key === '') return '';
      if (!values || typeof values !== 'object') return '';
      const raw = values[key];
      if (typeof raw !== 'string' && !(typeof raw === 'number' && Number.isFinite(raw))) {
        return '';
      }
      const s = String(raw).trim();
      if (s === '') return '';
      if (Array.isArray(descriptor.fileEmpty) && descriptor.fileEmpty.includes(s)) return '';
      return Array.from(s).slice(0, FILE_NAME_MAX_CHARS).join('');
    } catch (_) {
      return '';
    }
  }
  /** Pure; non-throwing vendor label for a descriptor kind. */
  function kindLabel(kind) {
    return (typeof kind === 'string' && KIND_LABELS[kind]) || 'Other';
  }

  /** True iff a descriptor row is the emphasised lead row. Pure; non-throwing. */
  function isLeadRow(row) {
    return !!row && row.lead === true;
  }

  /**
   * Set the title of the card with the given id in `cards` (trimmed, max 60
   * chars; blank allowed). Looks the card up by id so a stale object reference
   * (the array is replaced on every data push) cannot swallow the edit.
   * Returns true iff a card matched. Pure apart from that one mutation.
   */
  function renameCardTitle(cards, id, raw) {
    const live = Array.isArray(cards) ? cards.find((c) => c && c.id === id) : undefined;
    if (!live) return false;
    live.title = String(raw == null ? '' : raw).trim().slice(0, 60);
    return true;
  }
  /**
   * Which display the Setup selector should show after the list is rebuilt:
   * the operator's current pick if still present, else the saved output display,
   * else the first non-primary (the v0.5.1 auto default), else the first entry.
   * Returns the display id or null. Pure; never decides fullscreen eligibility.
   */
  function pickDisplaySelection(displays, currentId, savedId) {
    if (!Array.isArray(displays) || displays.length === 0) return null;
    const has = (id) => id != null && displays.some((d) => d.id === id);
    if (has(currentId)) return currentId;
    if (has(savedId)) return savedId;
    const ext = displays.find((d) => !d.isPrimary);
    return (ext || displays[0]).id;
  }
  return {
    pickDisplaySelection,
    renameCardTitle,
    MIN_TILE_FONT,
    MAX_TILE_FONT,
    ROW_LINE_EM,
    LEAD_ROW_EM,
    NAME_ROW_EM,
    NAME_BOX_EM,
    CHAR_WIDTH_EM,
    FILE_FONT_EM,
    FILE_LINE_HEIGHT,
    FILE_FONT_MIN_PX,
    FILE_NAME_MAX_CHARS,
    OSCPOINT_FILE_VARIABLE,
    fileNameForTile,
    computeTileFont,
    parseRemainingSeconds,
    isStopped,
    remainingIsCritical,
    QLAB_STOPPED_STATES,
    isQlabStopped,
    leadIsCritical,
    KIND_LABELS,
    kindLabel,
    isLeadRow,
    QLAB_MODULE_ID,
    MITTI_MODULE_ID,
    MILLUMIN_MODULE_ID,
    OSCPOINT_DESCRIPTOR,
    STAGETIMER_DESCRIPTOR,
    QLAB_DESCRIPTOR,
    MITTI_DESCRIPTOR,
    MILLUMIN_DESCRIPTOR,
    FALLBACK_DESCRIPTOR,
    statusClass,
    fieldsForModule,
    multiviewGrid,
    val,
    renderRowValue,
    instanceOnline
  };
});
