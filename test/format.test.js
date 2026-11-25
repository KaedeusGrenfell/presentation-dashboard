'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  statusClass,
  fieldsForModule,
  multiviewGrid,
  val,
  renderRowValue,
  instanceOnline,
  parseRemainingSeconds,
  isStopped,
  remainingIsCritical,
  QLAB_STOPPED_STATES,
  isQlabStopped,
  leadIsCritical,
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
  FALLBACK_DESCRIPTOR
} = require('../src/renderer/shared/format.js');

test('statusClass: running/playing -> good', () => {
  assert.equal(statusClass('Running'), 'status-good');
  assert.equal(statusClass('is playing now'), 'status-good');
  assert.equal(statusClass('PLAYING'), 'status-good');
});

test('statusClass: pause -> warning', () => {
  assert.equal(statusClass('Paused'), 'status-warning');
  assert.equal(statusClass('PAUSE'), 'status-warning');
});

test('statusClass: stop -> bad', () => {
  assert.equal(statusClass('Stopped'), 'status-bad');
  assert.equal(statusClass('stop'), 'status-bad');
});

test('statusClass: unrecognised / empty -> no class', () => {
  assert.equal(statusClass('idle'), '');
  assert.equal(statusClass(''), '');
  assert.equal(statusClass(null), '');
  assert.equal(statusClass(undefined), '');
  assert.equal(statusClass(123), '');
});

test('fieldsForModule: zinc-oscpoint -> OSCPoint descriptor', () => {
  assert.equal(fieldsForModule('zinc-oscpoint'), OSCPOINT_DESCRIPTOR);
});

test('fieldsForModule: contains stagetimer -> StageTimer descriptor', () => {
  assert.equal(fieldsForModule('neodarque-stagetimer2'), STAGETIMER_DESCRIPTOR);
  assert.equal(fieldsForModule('x-stagetimer-y'), STAGETIMER_DESCRIPTOR);
});

test('fieldsForModule: unknown moduleId -> fallback descriptor', () => {
  assert.equal(fieldsForModule('some-other-module'), FALLBACK_DESCRIPTOR);
});

test('fieldsForModule: null/undefined/number/non-string -> fallback, never throws', () => {
  assert.doesNotThrow(() => fieldsForModule(null));
  assert.doesNotThrow(() => fieldsForModule(undefined));
  assert.doesNotThrow(() => fieldsForModule(42));
  assert.doesNotThrow(() => fieldsForModule({}));
  assert.equal(fieldsForModule(null), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule(undefined), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule(42), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule({}), FALLBACK_DESCRIPTOR);
});

test('multiviewGrid: n = 1,2,3,4,6 geometry', () => {
  assert.deepEqual(multiviewGrid(1), { cols: 1, rows: 1 });
  assert.deepEqual(multiviewGrid(2), { cols: 2, rows: 1 });
  assert.deepEqual(multiviewGrid(3), { cols: 2, rows: 2 });
  assert.deepEqual(multiviewGrid(4), { cols: 2, rows: 2 });
  assert.deepEqual(multiviewGrid(6), { cols: 3, rows: 2 });
});

test('multiviewGrid: non-positive / invalid -> 1x1 (no divide-by-zero)', () => {
  assert.deepEqual(multiviewGrid(0), { cols: 1, rows: 1 });
  assert.deepEqual(multiviewGrid(-5), { cols: 1, rows: 1 });
  assert.deepEqual(multiviewGrid(NaN), { cols: 1, rows: 1 });
});

test('OSCPOINT_DESCRIPTOR Slide row carries the compose spec', () => {
  const slideRow = OSCPOINT_DESCRIPTOR.rows[0];
  assert.equal(slideRow.key, 'slide');
  assert.equal(slideRow.label, 'Slide');
  assert.deepEqual(slideRow.compose, ['currentSlide', 'slideCount']);
  assert.equal(slideRow.sep, ' / ');
});

test('val: missing/empty/null -> em dash, else the value', () => {
  assert.equal(val({ a: '3' }, 'a'), '3');
  assert.equal(val({ a: '' }, 'a'), '—');
  assert.equal(val({ a: null }, 'a'), '—');
  assert.equal(val({}, 'a'), '—');
  assert.equal(val(undefined, 'a'), '—');
  assert.equal(val(null, 'a'), '—');
});

test('renderRowValue: OSCPoint Slide composite row', () => {
  const slideRow = OSCPOINT_DESCRIPTOR.rows[0];
  assert.equal(renderRowValue({ currentSlide: '3', slideCount: '40' }, slideRow), '3 / 40');
  assert.equal(renderRowValue({ currentSlide: '3' }, slideRow), '3 / —');
  assert.equal(renderRowValue({ slideCount: '40' }, slideRow), '— / 40');
  assert.equal(renderRowValue({}, slideRow), '—'); // both empty -> single em dash
});

test('renderRowValue: plain row resolves via val()', () => {
  const row = { key: 'mediaRemainingFormatted', label: 'Time Remaining' };
  assert.equal(renderRowValue({ mediaRemainingFormatted: '00:30' }, row), '00:30');
  assert.equal(renderRowValue({}, row), '—');
  assert.equal(renderRowValue({ mediaRemainingFormatted: '' }, row), '—');
});

test('instanceOnline: online only when connected && live enabled matching connection', () => {
  const snapshot = {
    connected: true,
    connections: [
      { label: 'LOQ4', enabled: true },
      { label: 'OFF', enabled: false }
    ]
  };
  assert.equal(instanceOnline(snapshot, 'LOQ4'), 'online');
});

test('instanceOnline: offline when disconnected', () => {
  const snapshot = { connected: false, connections: [{ label: 'LOQ4', enabled: true }] };
  assert.equal(instanceOnline(snapshot, 'LOQ4'), 'offline');
});

test('instanceOnline: offline when label absent', () => {
  const snapshot = { connected: true, connections: [{ label: 'OTHER', enabled: true }] };
  assert.equal(instanceOnline(snapshot, 'LOQ4'), 'offline');
});

test('instanceOnline: offline when present-but-disabled', () => {
  const snapshot = { connected: true, connections: [{ label: 'LOQ4', enabled: false }] };
  assert.equal(instanceOnline(snapshot, 'LOQ4'), 'offline');
});

test('instanceOnline: never throws on malformed connection items or non-array connections', () => {
  assert.doesNotThrow(() => instanceOnline({ connected: true, connections: [{ moduleId: null }] }, 'LOQ4'));
  assert.doesNotThrow(() => instanceOnline({ connected: true, connections: [null, undefined, {}] }, 'LOQ4'));
  assert.doesNotThrow(() => instanceOnline({ connected: true, connections: 'not-an-array' }, 'LOQ4'));
  assert.doesNotThrow(() => instanceOnline(null, 'LOQ4'));
  assert.doesNotThrow(() => instanceOnline(undefined, 'LOQ4'));
  assert.equal(instanceOnline({ connected: true, connections: [{ moduleId: null }] }, 'LOQ4'), 'offline');
  assert.equal(instanceOnline({ connected: true, connections: 'not-an-array' }, 'LOQ4'), 'offline');
});

// --- v0.4.1: remaining-time critical colour -------------------------------
test('parseRemainingSeconds: valid M:SS and H:MM:SS', () => {
  assert.equal(parseRemainingSeconds('0:30'), 30);
  assert.equal(parseRemainingSeconds('0:29'), 29);
  assert.equal(parseRemainingSeconds('1:05'), 65);
  assert.equal(parseRemainingSeconds('10:00'), 600);
  assert.equal(parseRemainingSeconds('1:00:00'), 3600);
  assert.equal(parseRemainingSeconds('0:00'), 0);
  assert.equal(parseRemainingSeconds(' 2:00 '), 120);
});
test('parseRemainingSeconds: empty / em-dash / garbage / wrong shape -> null', () => {
  assert.equal(parseRemainingSeconds(''), null);
  assert.equal(parseRemainingSeconds('—'), null);
  assert.equal(parseRemainingSeconds('--:--'), null);
  assert.equal(parseRemainingSeconds('abc'), null);
  assert.equal(parseRemainingSeconds('1:2:3:4'), null);
  // v0.5.0 widened grammar: a bare seconds count and a single leading '-' now
  // parse (strict superset). '1:-5' stays null — the optional '-' is leading-only.
  assert.equal(parseRemainingSeconds('-5'), 5);
  assert.equal(parseRemainingSeconds('1:-5'), null);
  assert.equal(parseRemainingSeconds('90'), 90);
  assert.equal(parseRemainingSeconds(null), null);
  assert.equal(parseRemainingSeconds(undefined), null);
  assert.equal(parseRemainingSeconds(90), null);
});
test('isStopped: only a stop-containing string is stopped', () => {
  assert.equal(isStopped('Stopped'), true);
  assert.equal(isStopped('stop'), true);
  assert.equal(isStopped('Paused'), false);
  assert.equal(isStopped('Playing'), false);
  assert.equal(isStopped('Running'), false);
  assert.equal(isStopped(''), false);
  assert.equal(isStopped(null), false);
  assert.equal(isStopped(undefined), false);
});
test('remainingIsCritical matrix', () => {
  assert.equal(remainingIsCritical('5:00', 'Playing'), false); // >30, running
  assert.equal(remainingIsCritical('0:20', 'Playing'), true); // <=30, running
  assert.equal(remainingIsCritical('0:30', 'Playing'), true); // =30 boundary
  assert.equal(remainingIsCritical('0:31', 'Playing'), false); // =31, running
  assert.equal(remainingIsCritical('0:20', 'Paused'), true); // <=30, paused stays red
  assert.equal(remainingIsCritical('0:20', 'Stopped'), false); // <=30, stopped not red
  assert.equal(remainingIsCritical('0:00', 'Stopped'), false); // 0, stopped not red
  assert.equal(remainingIsCritical('', 'Playing'), false); // empty -> false
  assert.equal(remainingIsCritical('—', 'Paused'), false); // em-dash -> false
  assert.equal(remainingIsCritical('abc', 'Stopped'), false); // garbage -> false
});

// --- v0.5.0: QLab / Mitti / Millumin source types -------------------------

// §6.6 #1 — routing for the three new ids (by exported constant reference).
test('fieldsForModule: new moduleId constants route to their descriptors', () => {
  assert.equal(fieldsForModule(QLAB_MODULE_ID), QLAB_DESCRIPTOR);
  assert.equal(fieldsForModule(MITTI_MODULE_ID), MITTI_DESCRIPTOR);
  assert.equal(fieldsForModule(MILLUMIN_MODULE_ID), MILLUMIN_DESCRIPTOR);
});

// §6.6 #2 — fallback + non-throwing preserved after the new branches.
test('fieldsForModule: unknown/null/number/object -> fallback, never throws (post-v0.5.0 branches)', () => {
  assert.doesNotThrow(() => fieldsForModule('unknown-module'));
  assert.doesNotThrow(() => fieldsForModule(null));
  assert.doesNotThrow(() => fieldsForModule(undefined));
  assert.doesNotThrow(() => fieldsForModule(42));
  assert.doesNotThrow(() => fieldsForModule({}));
  assert.equal(fieldsForModule('unknown-module'), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule(null), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule(undefined), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule(42), FALLBACK_DESCRIPTOR);
  assert.equal(fieldsForModule({}), FALLBACK_DESCRIPTOR);
});

// §6.6 #3 — each new descriptor's variables + lead-row invariants.
test('new descriptors: documented variables and lead-row/leadVariable invariants', () => {
  const cases = [
    { d: QLAB_DESCRIPTOR, vars: ['r_hhmmss', 'r_name', 'r_num', 'r_stat', 'e_time'], lead: 'r_hhmmss' },
    { d: MITTI_DESCRIPTOR, vars: ['cueTimeLeft_hhmmss', 'cueTimeElapsed', 'currentCueID'], lead: 'cueTimeLeft_hhmmss' },
    {
      d: MILLUMIN_DESCRIPTOR,
      vars: [
        'media_firstByIndex_remainingTime',
        'media_firstByIndex_duration',
        'media_firstByIndex_elapsedTime',
        'media_firstByIndex_progress',
        'currentColumnName'
      ],
      lead: 'media_firstByIndex_remainingTime'
    }
  ];
  for (const { d, vars, lead } of cases) {
    assert.deepEqual(d.variables, vars);
    assert.equal(d.leadVariable, lead);
    assert.ok(d.variables.includes(d.leadVariable), 'leadVariable is a member of variables');
    const leadRows = d.rows.filter((r) => r.lead === true);
    assert.equal(leadRows.length, 1, 'exactly one lead row');
    assert.equal(leadRows[0].key, lead, 'lead row key === leadVariable (remaining key)');
  }
});

// §6.6 #4 — QLab module-aware critical matrix + isQlabStopped.
test('leadIsCritical: QLab stay-red-until-stopped matrix via r_stat', () => {
  const c = (values) => leadIsCritical(QLAB_DESCRIPTOR, values);
  assert.equal(c({ r_hhmmss: '00:00:20', r_stat: 'Running' }), true); // <=30, not stopped
  assert.equal(c({ r_hhmmss: '00:00:30', r_stat: 'Running' }), true); // =30 boundary
  assert.equal(c({ r_hhmmss: '00:00:20', r_stat: 'Paused' }), true); // paused stays red (4a)
  assert.equal(c({ r_hhmmss: '00:00:20', r_stat: 'Stopped' }), false); // stopped clears
  assert.equal(c({ r_hhmmss: '00:00:20', r_stat: 'Broken' }), false); // broken clears
  assert.equal(c({ r_hhmmss: '00:00:20', r_stat: 'SomethingUnknown' }), true); // unknown -> stays red (fail-safe)
  assert.equal(c({ r_hhmmss: '00:05:00', r_stat: 'Running' }), false); // >30
  assert.equal(c({ r_hhmmss: '', r_stat: 'Running' }), false); // empty
  assert.equal(c({ r_hhmmss: '—', r_stat: 'Running' }), false); // non-numeric
});
test('isQlabStopped: set-membership, case/space-insensitive, non-throwing', () => {
  for (const s of QLAB_STOPPED_STATES) {
    assert.equal(isQlabStopped(s), true);
    assert.equal(isQlabStopped(`  ${s.toUpperCase()}  `), true);
  }
  assert.equal(isQlabStopped('running'), false);
  assert.equal(isQlabStopped('paused'), false);
  assert.equal(isQlabStopped('unknown'), false);
  assert.doesNotThrow(() => isQlabStopped(null));
  assert.doesNotThrow(() => isQlabStopped(undefined));
  assert.doesNotThrow(() => isQlabStopped(42));
  assert.equal(isQlabStopped(null), false);
  assert.equal(isQlabStopped(42), false);
});

// §6.6 #5 — Mitti / Millumin remaining-only critical matrices.
test('leadIsCritical: Mitti remaining-only matrix (incl. leading-dash strip)', () => {
  const c = (v) => leadIsCritical(MITTI_DESCRIPTOR, v);
  assert.equal(c({ cueTimeLeft_hhmmss: '00:00:20' }), true);
  assert.equal(c({ cueTimeLeft_hhmmss: '00:00:30' }), true); // boundary
  assert.equal(c({ cueTimeLeft_hhmmss: '00:00:31' }), false);
  assert.equal(c({ cueTimeLeft_hhmmss: '00:05:00' }), false); // >30
  assert.equal(c({ cueTimeLeft_hhmmss: '' }), false);
  assert.equal(c({ cueTimeLeft_hhmmss: '—' }), false);
  assert.equal(c({ cueTimeLeft_hhmmss: '--:--' }), false);
  assert.equal(c({ cueTimeLeft_hhmmss: 'abc' }), false);
  // Mitti's standard leading '-' timecode prefix is stripped -> reddens.
  assert.equal(c({ cueTimeLeft_hhmmss: '-00:00:20' }), true);
  assert.equal(c({ cueTimeLeft_hhmmss: '-0:20' }), true);
  assert.equal(c({ cueTimeLeft_hhmmss: '-00:05:00' }), false); // >30 after strip
  // An unrelated state-looking key is ignored (no transport state consulted).
  assert.equal(c({ cueTimeLeft_hhmmss: '00:00:20', r_stat: 'Stopped' }), true);
  assert.equal(c({ cueTimeLeft_hhmmss: '00:05:00', r_stat: 'Running' }), false);
});
test('leadIsCritical: Millumin remaining-only matrix (incl. fractional)', () => {
  const c = (v) => leadIsCritical(MILLUMIN_DESCRIPTOR, v);
  assert.equal(c({ media_firstByIndex_remainingTime: '00:00:20' }), true);
  assert.equal(c({ media_firstByIndex_remainingTime: '00:00:30' }), true); // boundary
  assert.equal(c({ media_firstByIndex_remainingTime: '00:00:31' }), false);
  assert.equal(c({ media_firstByIndex_remainingTime: '00:05:00' }), false);
  assert.equal(c({ media_firstByIndex_remainingTime: '' }), false);
  assert.equal(c({ media_firstByIndex_remainingTime: '—' }), false);
  assert.equal(c({ media_firstByIndex_remainingTime: 'abc' }), false);
  // Fractional/float placeholder forms (floored to whole seconds).
  assert.equal(c({ media_firstByIndex_remainingTime: '0:20.5' }), true);
  assert.equal(c({ media_firstByIndex_remainingTime: '20.0' }), true);
  assert.equal(c({ media_firstByIndex_remainingTime: '20.9' }), true); // truncates to 20
  assert.equal(c({ media_firstByIndex_remainingTime: '0:45.0' }), false); // >30
  // An unrelated state-looking key is ignored.
  assert.equal(c({ media_firstByIndex_remainingTime: '00:00:20', mediaState: 'Stopped' }), true);
});

// §6.6 #6 — parseRemainingSeconds widening + leadIsCritical on accepted forms.
test('parseRemainingSeconds: bare seconds, leading-dash, fractional + regression', () => {
  // bare all-digits seconds
  assert.equal(parseRemainingSeconds('20'), 20);
  assert.equal(parseRemainingSeconds('95'), 95);
  // leading '-' stripped
  assert.equal(parseRemainingSeconds('-00:00:20'), 20);
  assert.equal(parseRemainingSeconds('-0:20'), 20);
  assert.equal(parseRemainingSeconds('-20'), 20);
  // trailing fraction floored
  assert.equal(parseRemainingSeconds('0:20.5'), 20);
  assert.equal(parseRemainingSeconds('20.0'), 20);
  assert.equal(parseRemainingSeconds('20.9'), 20);
  assert.equal(parseRemainingSeconds('1:02:03.7'), 3723);
  // unchanged v0.4.1 integer cases
  assert.equal(parseRemainingSeconds('0:20'), 20);
  assert.equal(parseRemainingSeconds('1:00'), 60);
  assert.equal(parseRemainingSeconds('1:02:03'), 3723);
  assert.equal(parseRemainingSeconds(''), null);
  assert.equal(parseRemainingSeconds('—'), null);
  assert.equal(parseRemainingSeconds('--:--'), null);
  assert.equal(parseRemainingSeconds('1:2:3:4'), null);
  assert.equal(parseRemainingSeconds('abc'), null);
  // CHANGED v0.4.1 cases (now parse)
  assert.equal(parseRemainingSeconds('-0:10'), 10);
  assert.equal(parseRemainingSeconds('-00:10'), 10);
  // malformed sign / fraction still null
  assert.equal(parseRemainingSeconds('--0:10'), null);
  assert.equal(parseRemainingSeconds('0:20.'), null);
  assert.equal(parseRemainingSeconds('0:20.x'), null);
  assert.equal(parseRemainingSeconds('1-:20'), null);
});
test('leadIsCritical: no accepted lead form is silently inert (remaining-only)', () => {
  assert.equal(leadIsCritical(MITTI_DESCRIPTOR, { cueTimeLeft_hhmmss: '20' }), true);
  assert.equal(leadIsCritical(MITTI_DESCRIPTOR, { cueTimeLeft_hhmmss: '-00:00:20' }), true);
  assert.equal(leadIsCritical(MILLUMIN_DESCRIPTOR, { media_firstByIndex_remainingTime: '0:20.5' }), true);
  assert.equal(leadIsCritical(MITTI_DESCRIPTOR, { cueTimeLeft_hhmmss: '45' }), false);
});

// §6.6 #7 — OSCPoint red-through-pause-until-stop unchanged (via leadIsCritical).
test('leadIsCritical: OSCPoint reproduces the v0.4.1 red-through-pause-until-stop matrix', () => {
  const c = (v) => leadIsCritical(OSCPOINT_DESCRIPTOR, v);
  assert.equal(c({ mediaRemainingFormatted: '0:20', mediaState: 'Playing' }), true);
  assert.equal(c({ mediaRemainingFormatted: '0:20', mediaState: 'Paused' }), true);
  assert.equal(c({ mediaRemainingFormatted: '0:20', mediaState: 'Stopped' }), false);
  assert.equal(c({ mediaRemainingFormatted: '5:00', mediaState: 'Playing' }), false);
  assert.equal(c({ mediaRemainingFormatted: '', mediaState: 'Playing' }), false);
});

// §6.6 #8 — StageTimer never critical (noCritical guard).
test('leadIsCritical: StageTimer is never critical at any timer value', () => {
  for (const v of ['00:00:05', '0:20', '20', '00:10:00', '']) {
    assert.equal(leadIsCritical(STAGETIMER_DESCRIPTOR, { timer1_time: v }), false);
  }
});

// §6.6 #9 — kindLabel mapping.
test('kindLabel: vendor labels + Other fallback, non-throwing', () => {
  assert.equal(kindLabel('qlab'), 'QLab (Figure 53)');
  assert.equal(kindLabel('mitti'), 'Mitti (Imimot)');
  assert.equal(kindLabel('millumin'), 'Millumin (Anomes)');
  assert.equal(kindLabel('oscpoint'), 'OSCPoint');
  assert.equal(kindLabel('stagetimer'), 'StageTimer');
  assert.equal(kindLabel('fallback'), 'Other');
  assert.equal(kindLabel('nope'), 'Other');
  assert.doesNotThrow(() => kindLabel(null));
  assert.doesNotThrow(() => kindLabel(undefined));
  assert.doesNotThrow(() => kindLabel(42));
  assert.equal(kindLabel(null), 'Other');
  assert.equal(kindLabel(undefined), 'Other');
  assert.equal(kindLabel(42), 'Other');
});

// §6.6 #10 — isLeadRow strict predicate, non-throwing.
test('isLeadRow: strict === true, non-throwing on malformed rows', () => {
  assert.equal(isLeadRow({ lead: true }), true);
  assert.equal(isLeadRow({ lead: false }), false);
  assert.equal(isLeadRow({}), false);
  assert.equal(isLeadRow({ lead: 'true' }), false);
  assert.doesNotThrow(() => isLeadRow(null));
  assert.doesNotThrow(() => isLeadRow(undefined));
  assert.equal(isLeadRow(null), false);
  assert.equal(isLeadRow(undefined), false);
});

// §6.6 #11 — leadTransform hook applied before parsing (critical-only).
test('leadIsCritical: applies descriptor.leadTransform before parsing', () => {
  const desc = {
    kind: 'synthetic',
    leadVariable: 'lead',
    stateVariable: null,
    leadTransform: (raw) => (typeof raw === 'string' ? raw.replace(/s$/, '') : raw),
    rows: [{ key: 'lead', label: 'Time Remaining', lead: true }]
  };
  assert.equal(leadIsCritical(desc, { lead: '20s' }), true);
  assert.equal(leadIsCritical(desc, { lead: '45s' }), false);
  // No leadTransform -> identity (raw parsed, no throw).
  const noTransform = { kind: 'synthetic', leadVariable: 'lead', stateVariable: null, rows: [] };
  assert.doesNotThrow(() => leadIsCritical(noTransform, { lead: '20' }));
  assert.equal(leadIsCritical(noTransform, { lead: '20' }), true);
  assert.equal(leadIsCritical(noTransform, { lead: '45' }), false);
});

// leadIsCritical guards: missing descriptor / leadVariable -> false, non-throwing.
test('leadIsCritical: missing descriptor or leadVariable -> false, never throws', () => {
  assert.doesNotThrow(() => leadIsCritical(null, {}));
  assert.doesNotThrow(() => leadIsCritical(undefined, {}));
  assert.doesNotThrow(() => leadIsCritical({}, {}));
  assert.doesNotThrow(() => leadIsCritical(MITTI_DESCRIPTOR, null));
  assert.equal(leadIsCritical(null, {}), false);
  assert.equal(leadIsCritical({}, {}), false);
  assert.equal(leadIsCritical({ leadVariable: 42 }, {}), false);
});
test('renameCardTitle trims, caps at 60, allows blank, and ignores unknown ids', () => {
  const { renameCardTitle } = require('../src/renderer/shared/format.js');
  const cards = [{ id: 'a', title: 'Old' }, { id: 'b', title: 'Keep' }];
  assert.equal(renameCardTitle(cards, 'a', '  New  '), true);
  assert.equal(cards[0].title, 'New');
  renameCardTitle(cards, 'a', 'x'.repeat(80));
  assert.equal(cards[0].title.length, 60);
  assert.equal(renameCardTitle(cards, 'a', '   '), true);
  assert.equal(cards[0].title, '');
  assert.equal(renameCardTitle(cards, 'zz', 'N'), false);
  assert.equal(cards[1].title, 'Keep');
});
test('renameCardTitle applies to the live array after it was replaced by a clone', () => {
  const { renameCardTitle } = require('../src/renderer/shared/format.js');
  let cards = [{ id: 'a', title: 'Old' }];
  const stale = cards[0];
  cards = JSON.parse(JSON.stringify(cards));
  assert.equal(renameCardTitle(cards, stale.id, 'New'), true);
  assert.equal(cards[0].title, 'New');
});
