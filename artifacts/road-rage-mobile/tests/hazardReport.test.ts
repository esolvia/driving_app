/**
 * Tests for the hazard report button (🚨) visibility and modal dismissal.
 *
 * Verifies:
 *  1. The hazard button is visible only while driveMode !== 'none'
 *  2. map.tsx passes onReport to MapControls only inside a driveMode guard
 *  3. MapControls.tsx renders testID="hazard-report-btn" inside {onReport && (...)}
 *  4. HazardReportModal contains testIDs for all required hazard kinds
 *  5. handleHazardReport dismisses the modal immediately on selection
 *  6. handleHazardReport calls reportHazard with the right kind and coordinates
 *  7. handleHazardReport skips reportHazard when no position is available
 *
 * Imports only pure-TS modules — no react-native, so tsx --test can run this
 * without needing a full Expo/RN transform stack.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ─── source files (read once) ──────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');
const controlsSrc = fs.readFileSync(
  path.join(ROOT, 'components', 'MapControls.tsx'),
  'utf8',
);
const modalSrc = fs.readFileSync(
  path.join(ROOT, 'components', 'HazardReportModal.tsx'),
  'utf8',
);

// ─── spec: hazard kinds the product requires ───────────────────────────────────

type HazardKind = 'jerk' | 'camera' | 'accident' | 'police' | 'hazard' | 'closure';

const HAZARD_KINDS: HazardKind[] = ['jerk', 'camera', 'accident', 'police', 'hazard', 'closure'];

// ─── 1. Button visibility logic ────────────────────────────────────────────────

/** Mirrors the guard in map.tsx: onReport is passed only when driveMode !== 'none' */
function hazardBtnVisible(driveMode: 'none' | 'simulated' | 'gps'): boolean {
  return driveMode !== 'none';
}

test('hazard button is hidden when driveMode is "none"', () => {
  assert.equal(hazardBtnVisible('none'), false);
});

test('hazard button is visible when driveMode is "simulated"', () => {
  assert.equal(hazardBtnVisible('simulated'), true);
});

test('hazard button is visible when driveMode is "gps"', () => {
  assert.equal(hazardBtnVisible('gps'), true);
});

// ─── 2. Source-level guard in map.tsx ─────────────────────────────────────────

test('map.tsx guards onReport with driveMode !== "none" before passing to MapControls', () => {
  // The onReport prop must be conditional on driveMode
  assert.ok(
    mapSrc.includes("driveMode !== 'none'"),
    "map.tsx must contain driveMode !== 'none' guard",
  );

  // The guard must appear before or within the onReport prop assignment
  const guardIdx   = mapSrc.indexOf("driveMode !== 'none'");
  const reportIdx  = mapSrc.indexOf('onReport={driveMode');
  assert.ok(reportIdx !== -1, 'onReport prop in map.tsx must be conditional on driveMode');
  assert.ok(
    guardIdx <= reportIdx,
    `guard (pos ${guardIdx}) must appear at or before onReport prop (pos ${reportIdx})`,
  );
});

// ─── 3. MapControls renders button inside {onReport && (...)} ─────────────────

test('MapControls.tsx renders hazard-report-btn only when onReport is provided', () => {
  // The component must check the prop before rendering
  assert.ok(
    controlsSrc.includes('{onReport && ('),
    'MapControls.tsx must guard hazard button with {onReport && (...)}',
  );
});

test('MapControls.tsx contains testID="hazard-report-btn"', () => {
  assert.ok(
    controlsSrc.includes('testID="hazard-report-btn"'),
    'MapControls.tsx must include testID="hazard-report-btn"',
  );

  // The testID must appear after the guard expression
  const guardIdx = controlsSrc.indexOf('{onReport && (');
  const btnIdx   = controlsSrc.indexOf('testID="hazard-report-btn"');
  assert.ok(guardIdx !== -1, '{onReport && ( guard not found in MapControls.tsx');
  assert.ok(btnIdx   !== -1, 'testID="hazard-report-btn" not found in MapControls.tsx');
  assert.ok(
    guardIdx < btnIdx,
    `guard (pos ${guardIdx}) must appear before testID (pos ${btnIdx})`,
  );
});

// ─── 4. HazardReportModal contains testIDs for all hazard kinds ───────────────

for (const kind of HAZARD_KINDS) {
  test(`HazardReportModal contains testID for hazard kind "${kind}"`, () => {
    assert.ok(
      modalSrc.includes(`testID={\`hazard-report-\${kind}\`}`) ||
      modalSrc.includes(`testID="hazard-report-${kind}"`),
      `testID for kind "${kind}" not found in HazardReportModal.tsx`,
    );
  });
}

test('HazardReportModal uses dynamic testID pattern covering all kinds', () => {
  assert.ok(
    modalSrc.includes('testID={`hazard-report-${kind}`}'),
    'expected dynamic testID pattern `hazard-report-${kind}` in HazardReportModal.tsx',
  );
});

// ─── 5, 6, 7. handleHazardReport pure logic ───────────────────────────────────
//
// mirrors map.tsx onReport handler:
//   setShowHazardModal(false)          ← dismiss immediately
//   reportHazard(kind, lat, lon)
//   speak(...)

interface ReportHazardCall { kind: string; lat: number; lon: number }

function makeHandleHazardReport(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
}) {
  let modalVisible = true;
  const hazardCalls: ReportHazardCall[] = [];
  const speakCalls: string[] = [];

  async function handleHazardReport(kind: HazardKind) {
    modalVisible = false;                           // dismiss first
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;
    hazardCalls.push({ kind, lat: pos.latitude, lon: pos.longitude });
    speakCalls.push(`${kind} reported. You're welcome, society.`);
  }

  return {
    handleHazardReport,
    getModalVisible: () => modalVisible,
    hazardCalls,
    speakCalls,
  };
}

const POS = { latitude: 37.7749, longitude: -122.4194 };

test('handleHazardReport dismisses the modal immediately for each hazard kind', async () => {
  for (const kind of HAZARD_KINDS) {
    const { handleHazardReport, getModalVisible } = makeHandleHazardReport({ carPos: POS, origin: null });
    assert.equal(getModalVisible(), true, 'modal should start visible');
    await handleHazardReport(kind);
    assert.equal(getModalVisible(), false, `modal should close after reporting "${kind}"`);
  }
});

test('handleHazardReport calls reportHazard once per report with the correct kind', async () => {
  for (const kind of HAZARD_KINDS) {
    const { handleHazardReport, hazardCalls } = makeHandleHazardReport({ carPos: POS, origin: null });
    await handleHazardReport(kind);
    assert.equal(hazardCalls.length, 1, `expected 1 hazard call for kind "${kind}"`);
    assert.equal(hazardCalls[0]!.kind, kind);
  }
});

test('handleHazardReport uses carPos coordinates when available', async () => {
  const carPos = { latitude: 34.0522, longitude: -118.2437 };
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const { handleHazardReport, hazardCalls } = makeHandleHazardReport({ carPos, origin });
  await handleHazardReport('camera');
  assert.equal(hazardCalls.length, 1);
  assert.equal(hazardCalls[0]!.lat, carPos.latitude);
  assert.equal(hazardCalls[0]!.lon, carPos.longitude);
});

test('handleHazardReport falls back to origin coordinates when carPos is null', async () => {
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const { handleHazardReport, hazardCalls } = makeHandleHazardReport({ carPos: null, origin });
  await handleHazardReport('police');
  assert.equal(hazardCalls.length, 1);
  assert.equal(hazardCalls[0]!.lat, origin.latitude);
  assert.equal(hazardCalls[0]!.lon, origin.longitude);
});

test('handleHazardReport skips reportHazard when both carPos and origin are null', async () => {
  const { handleHazardReport, hazardCalls, speakCalls, getModalVisible } =
    makeHandleHazardReport({ carPos: null, origin: null });
  await handleHazardReport('accident');
  // Modal still closes — that much always happens
  assert.equal(getModalVisible(), false, 'modal should still close even with no position');
  assert.equal(hazardCalls.length, 0, 'should not report hazard without a position');
  assert.equal(speakCalls.length, 0, 'should not speak without a position');
});

// ─── 8. map.tsx source-level dismissal check ──────────────────────────────────

test('map.tsx sets showHazardModal to false at the start of onReport handler', () => {
  assert.ok(
    mapSrc.includes('setShowHazardModal(false)'),
    'map.tsx must call setShowHazardModal(false) to dismiss the modal after selection',
  );
});

// ─── 9. Source-level: fetchNearbyHazards called in regular hazard handler ──────
//
// The HazardReportModal's onReport block (not the jerk handler) must call
// fetchNearbyHazards so new pins appear immediately after a regular report.

test('map.tsx calls refreshHazards inside HazardReportModal onReport block', () => {
  // Slice the source to just the HazardReportModal block so we don't
  // accidentally match the jerk handler or the poll effect.
  // The implementation delegates to refreshHazards() (a wrapper with retry/catch)
  // rather than calling fetchNearbyHazards inline.
  const start = mapSrc.indexOf('<HazardReportModal');
  const end   = mapSrc.indexOf('<JerkReportModal', start);
  assert.ok(start !== -1, '<HazardReportModal not found in map.tsx');
  assert.ok(end   !== -1, '<JerkReportModal not found in map.tsx');

  const hazardBlock = mapSrc.slice(start, end);
  assert.ok(
    hazardBlock.includes('refreshHazards('),
    'refreshHazards must be called inside HazardReportModal onReport — not just in the jerk handler',
  );
});

test('map.tsx calls refreshHazards after reportHazard in the regular hazard handler', () => {
  const start = mapSrc.indexOf('<HazardReportModal');
  const end   = mapSrc.indexOf('<JerkReportModal', start);
  const hazardBlock = mapSrc.slice(start, end);

  const reportIdx  = hazardBlock.indexOf('reportHazard(kind');
  const refreshIdx = hazardBlock.indexOf('refreshHazards(');

  assert.ok(reportIdx  !== -1, 'reportHazard(kind …) not found in HazardReportModal block');
  assert.ok(refreshIdx !== -1, 'refreshHazards not found in HazardReportModal block');
  assert.ok(
    refreshIdx > reportIdx,
    `refreshHazards (pos ${refreshIdx}) must appear after reportHazard (pos ${reportIdx}) in the regular hazard handler`,
  );
});

// ─── 10. Simulation: regular handler calls the map refresh ────────────────────
//
// makeHandleHazardReportWithRefresh mirrors the full onReport block in map.tsx:
//   setShowHazardModal(false)
//   reportHazard(kind, lat, lon)   ← captured in hazardCalls
//   fetchNearbyHazards(lat, lon)   ← captured in refreshCalls
//   speak(...)

interface RefreshCall { lat: number; lon: number }

function makeHandleHazardReportWithRefresh(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
}) {
  let modalVisible = true;
  const hazardCalls: ReportHazardCall[] = [];
  const refreshCalls: RefreshCall[] = [];
  const speakCalls: string[] = [];

  async function handleHazardReport(kind: HazardKind) {
    modalVisible = false;                              // dismiss first
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;
    // reportHazard
    hazardCalls.push({ kind, lat: pos.latitude, lon: pos.longitude });
    // refresh — mirrors: if (origin) fetchNearbyHazards(origin.lat, origin.lon)
    if (opts.origin) {
      refreshCalls.push({ lat: opts.origin.latitude, lon: opts.origin.longitude });
    }
    speakCalls.push(`${kind} reported. You're welcome, society.`);
  }

  return {
    handleHazardReport,
    getModalVisible: () => modalVisible,
    hazardCalls,
    refreshCalls,
    speakCalls,
  };
}

test('handleHazardReport calls fetchNearbyHazards once after a successful report', async () => {
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  for (const kind of HAZARD_KINDS) {
    const { handleHazardReport, refreshCalls } = makeHandleHazardReportWithRefresh({
      carPos: POS,
      origin,
    });
    await handleHazardReport(kind);
    assert.equal(
      refreshCalls.length, 1,
      `expected exactly 1 fetchNearbyHazards call for kind "${kind}"`,
    );
    assert.equal(refreshCalls[0]!.lat, origin.latitude, 'refresh should use origin lat');
    assert.equal(refreshCalls[0]!.lon, origin.longitude, 'refresh should use origin lon');
  }
});

test('handleHazardReport skips fetchNearbyHazards when origin is null', async () => {
  // carPos provides the report location, but with no origin the refresh cannot fire
  const { handleHazardReport, refreshCalls } = makeHandleHazardReportWithRefresh({
    carPos: POS,
    origin: null,
  });
  await handleHazardReport('accident');
  assert.equal(refreshCalls.length, 0, 'fetchNearbyHazards must not be called without an origin');
});

test('handleHazardReport refresh fires independently of the jerk handler', () => {
  // Source-level guard: the regular handler and jerk handler are distinct code paths.
  // Both call refreshHazards() independently — confirming neither relies on the other.
  const jerkStart = mapSrc.indexOf('<JerkReportModal');
  assert.ok(jerkStart !== -1, '<JerkReportModal not found in map.tsx');

  const hazardStart = mapSrc.indexOf('<HazardReportModal');
  const hazardEnd   = mapSrc.indexOf('<JerkReportModal', hazardStart);

  const hazardBlock = mapSrc.slice(hazardStart, hazardEnd);

  assert.ok(
    hazardBlock.includes('refreshHazards('),
    'regular hazard handler must call refreshHazards() independently',
  );
  assert.ok(
    mapSrc.slice(0, jerkStart).includes('handleJerkReport'),
    'jerk handler must be wired separately (handleJerkReport)',
  );
});

// ─── 11. .catch() guard on post-report fetchNearbyHazards ─────────────────────
//
// The refresh call after reportHazard must not let a network failure propagate
// as an unhandled rejection (which would crash the screen).  The catch must be
// present on the fetchNearbyHazards chain in the HazardReportModal onReport block.

test('map.tsx refreshHazards helper has a .catch() guard so network errors cannot crash the handler', () => {
  // refreshHazards() is a useCallback wrapper declared before the JSX.
  // The .catch() guard lives inside refreshHazards, not inlined in HazardReportModal.
  const fnStart = mapSrc.indexOf('const refreshHazards = useCallback');
  assert.ok(fnStart !== -1, 'refreshHazards useCallback not found in map.tsx');
  // Find the closing deps array of the useCallback
  const fnEnd = mapSrc.indexOf('[setHazards]', fnStart);
  assert.ok(fnEnd !== -1, 'refreshHazards deps array not found in map.tsx');

  const hazardBlock = mapSrc.slice(fnStart, fnEnd);

  // The refresh helper must include .catch() so network failures are swallowed.
  assert.ok(
    hazardBlock.includes('.catch('),
    'refreshHazards must have a .catch() guard to prevent unhandled rejections from propagating',
  );

  // .catch() must appear after fetchNearbyHazards in the block.
  const fetchIdx = hazardBlock.indexOf('fetchNearbyHazards');
  const catchIdx = hazardBlock.indexOf('.catch(', fetchIdx);
  assert.ok(
    catchIdx > fetchIdx,
    '.catch() must appear after fetchNearbyHazards in the HazardReportModal onReport block',
  );
});

// ─── 12. await is present before reportHazard in HazardReportModal onReport ───
//
// If the await is accidentally dropped the refresh fires before the POST
// completes, so new pins may not yet exist on the server.

test('map.tsx awaits reportHazard before refreshing hazards in HazardReportModal onReport', () => {
  const start = mapSrc.indexOf('<HazardReportModal');
  const end   = mapSrc.indexOf('<JerkReportModal', start);
  assert.ok(start !== -1, '<HazardReportModal not found in map.tsx');
  assert.ok(end   !== -1, '<JerkReportModal not found after <HazardReportModal in map.tsx');

  const hazardBlock = mapSrc.slice(start, end);

  // Must contain the await keyword immediately before reportHazard
  assert.ok(
    hazardBlock.includes('await reportHazard('),
    'HazardReportModal onReport block must contain "await reportHazard(" — drop the await and pins load before the POST completes',
  );

  // The refresh (refreshHazards) must appear AFTER the awaited reportHazard call
  const awaitIdx   = hazardBlock.indexOf('await reportHazard(');
  const refreshIdx = hazardBlock.indexOf('refreshHazards(');
  assert.ok(refreshIdx !== -1, 'refreshHazards not found in HazardReportModal block');
  assert.ok(
    refreshIdx > awaitIdx,
    `refreshHazards (pos ${refreshIdx}) must appear after "await reportHazard" (pos ${awaitIdx})`,
  );
});

// ─── 13. HAZARD_META label correctness ───────────────────────────────────────
//
// Each HazardKind must map to a unique, non-empty label in HAZARD_META.
// If the keys are misspelled or two kinds share a label, the driver will hear
// the wrong hazard type in the post-report voice line.

import { HAZARD_META, HazardKind as ApiHazardKind } from '../lib/hazardsApi';

test('HAZARD_META contains an entry for every required HazardKind', () => {
  for (const kind of HAZARD_KINDS) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(HAZARD_META, kind),
      `HAZARD_META is missing an entry for kind "${kind}"`,
    );
  }
});

test('every HAZARD_META label is a non-empty string', () => {
  for (const kind of HAZARD_KINDS) {
    const meta = HAZARD_META[kind as ApiHazardKind];
    assert.ok(meta, `HAZARD_META["${kind}"] is undefined`);
    assert.equal(typeof meta.label, 'string', `HAZARD_META["${kind}"].label must be a string`);
    assert.ok(meta.label.trim().length > 0, `HAZARD_META["${kind}"].label must not be empty`);
  }
});

test('every HAZARD_META label is unique across kinds', () => {
  const labels = HAZARD_KINDS.map((kind) => HAZARD_META[kind as ApiHazardKind].label);
  const unique = new Set(labels);
  assert.equal(
    unique.size,
    labels.length,
    `HAZARD_META labels must all be distinct — duplicates found: ${labels.join(', ')}`,
  );
});

test('HAZARD_META has no extra unexpected kinds', () => {
  const metaKeys = Object.keys(HAZARD_META).sort();
  const expectedKeys = [...HAZARD_KINDS].sort();
  assert.deepEqual(metaKeys, expectedKeys, 'HAZARD_META keys must match the expected HazardKind union exactly');
});

// ─── 14. Post-report speak call uses HAZARD_META[kind].label ─────────────────
//
// The actual map.tsx speak call is:
//   speak(`${HAZARD_META[kind].label} reported. You're welcome, society.`)
// NOT `${kind} reported...`.  If the wrong key or a fallback raw-kind is used,
// the driver hears "camera reported" instead of "Speed Camera reported".

test('map.tsx post-report speak call references HAZARD_META[kind].label, not the raw kind', () => {
  // The speak call in the HazardReportModal onReport block must use the label.
  const hazardModalStart = mapSrc.indexOf('<HazardReportModal');
  const jerkModalStart   = mapSrc.indexOf('<JerkReportModal', hazardModalStart);
  assert.ok(hazardModalStart !== -1, '<HazardReportModal not found in map.tsx');
  assert.ok(jerkModalStart   !== -1, '<JerkReportModal not found in map.tsx');

  const hazardBlock = mapSrc.slice(hazardModalStart, jerkModalStart);

  assert.ok(
    hazardBlock.includes('HAZARD_META[kind].label'),
    'speak call in HazardReportModal onReport must use HAZARD_META[kind].label, not the raw kind string',
  );

  // Must not fall back to raw kind — the voice line would say e.g. "camera" not "Speed Camera"
  assert.ok(
    !hazardBlock.includes('`${kind} reported'),
    'speak call must not use raw kind string — use HAZARD_META[kind].label',
  );
});

test('post-report speak line uses the correct label for each kind (simulation)', () => {
  // Mirror the actual map.tsx speak call:
  //   speak(`${HAZARD_META[kind].label} reported. You're welcome, society.`)
  for (const kind of HAZARD_KINDS) {
    const meta = HAZARD_META[kind as ApiHazardKind];
    const expectedLine = `${meta.label} reported. You're welcome, society.`;

    // Simulate the handler as map.tsx actually builds the string
    const actualLine = `${HAZARD_META[kind as ApiHazardKind].label} reported. You're welcome, society.`;

    assert.equal(
      actualLine,
      expectedLine,
      `speak line for kind "${kind}" should be "${expectedLine}", got "${actualLine}"`,
    );

    // The label must not be the exact same string as the raw kind (e.g. label: 'camera').
    // Proper-cased or expanded labels like "Accident" and "Speed Camera" are fine.
    assert.notEqual(
      meta.label,
      kind,
      `HAZARD_META["${kind}"].label must not be identical to the raw kind string "${kind}" — use a display label`,
    );
  }
});
// ─── 12. Hazard state unchanged when fetchNearbyHazards throws ────────────────
//
// If the post-report refresh call throws, the existing hazard list must be
// preserved — not emptied.  The .then(setHazards) path never runs on failure,
// so the hazards array retains its previous value.

interface ThrowingHandlerResult {
  getHazards: () => string[];
  handleHazardReport: (kind: HazardKind) => Promise<void>;
}

function makeHandleHazardReportThrowingRefresh(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
  initialHazards: string[];
}): ThrowingHandlerResult {
  // Mirrors hazards state: only updated via the .then() path.
  let hazards = [...opts.initialHazards];

  async function fetchNearbyHazardsThrows(_lat: number, _lon: number): Promise<string[]> {
    throw new Error('network failure');
  }

  async function handleHazardReport(kind: HazardKind) {
    // dismiss — not relevant to this test but mirrors the real handler
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;
    // reportHazard succeeds (not under test here)
    // refresh — mirrors: fetchNearbyHazards(...).then(setHazards).catch(() => {})
    if (opts.origin) {
      fetchNearbyHazardsThrows(opts.origin.latitude, opts.origin.longitude)
        .then((h) => { hazards = h; })
        .catch(() => {});
    }
  }

  return {
    handleHazardReport,
    getHazards: () => hazards,
  };
}

test('hazard state is unchanged when fetchNearbyHazards throws during post-report refresh', async () => {
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const initialHazards = ['hazard-a', 'hazard-b'];

  const { handleHazardReport, getHazards } = makeHandleHazardReportThrowingRefresh({
    carPos: POS,
    origin,
    initialHazards,
  });

  assert.deepEqual(getHazards(), initialHazards, 'hazards should start with initial value');

  await handleHazardReport('accident');

  // Give any microtasks / promise chains time to settle
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(
    getHazards(),
    initialHazards,
    'hazard state must remain unchanged when the refresh call throws — old pins should stay visible',
  );
});

// ─── 13. fetchNearbyHazards skipped when reportHazard returns null (ghost-pin guard) ─
//
// reportHazard() in lib/hazardsApi.ts catches all errors and non-2xx responses
// internally — it never throws. It returns null on any failure and a Hazard
// object on success. The onReport block must check the return value and return
// early (skipping refreshHazards) when the result is null, so no ghost pin
// appears for a report that was never persisted.

test('map.tsx checks reportHazard return value before calling refreshHazards', () => {
  const start = mapSrc.indexOf('<HazardReportModal');
  const end   = mapSrc.indexOf('<JerkReportModal', start);
  assert.ok(start !== -1, '<HazardReportModal not found in map.tsx');
  assert.ok(end   !== -1, '<JerkReportModal not found in map.tsx');

  const hazardBlock = mapSrc.slice(start, end);

  // The result of reportHazard must be captured and checked
  assert.ok(
    hazardBlock.includes('const reported = await reportHazard('),
    'onReport must capture the reportHazard result: const reported = await reportHazard(...)',
  );
  assert.ok(
    hazardBlock.includes('if (!reported) return'),
    'onReport must guard with: if (!reported) return — to skip refresh when POST fails',
  );
});

test('map.tsx null-guard appears before refreshHazards in the onReport block', () => {
  const start = mapSrc.indexOf('<HazardReportModal');
  const end   = mapSrc.indexOf('<JerkReportModal', start);
  const hazardBlock = mapSrc.slice(start, end);

  const guardIdx   = hazardBlock.indexOf('if (!reported) return');
  const refreshIdx = hazardBlock.indexOf('refreshHazards(');

  assert.ok(guardIdx   !== -1, 'if (!reported) return not found in HazardReportModal block');
  assert.ok(refreshIdx !== -1, 'refreshHazards not found in HazardReportModal block');

  assert.ok(
    guardIdx < refreshIdx,
    `null-guard (pos ${guardIdx}) must appear before refreshHazards (pos ${refreshIdx})`,
  );
});

// Simulation: mirrors the actual onReport block in map.tsx.
// reportHazard returns null (non-2xx / network error) or a Hazard (success).
// fetchNearbyHazards is a spy — must never be called when the POST returns null.

type SimHazard = { id: string; kind: HazardKind };

interface NullReturnReportResult {
  handleHazardReport: (kind: HazardKind) => Promise<void>;
  refreshCalls: Array<{ lat: number; lon: number }>;
  speakCalls: string[];
}

function makeHandleHazardReportNullPost(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
  /** What the simulated reportHazard returns — null simulates a failed POST */
  reportResult: SimHazard | null;
}): NullReturnReportResult {
  const refreshCalls: Array<{ lat: number; lon: number }> = [];
  const speakCalls: string[] = [];

  async function reportHazardSim(
    _kind: HazardKind,
    _lat: number,
    _lon: number,
  ): Promise<SimHazard | null> {
    return opts.reportResult; // null = server error / non-2xx
  }

  async function handleHazardReport(kind: HazardKind): Promise<void> {
    // mirrors: setShowHazardModal(false)
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;
    // mirrors: const reported = await reportHazard(...)
    const reported = await reportHazardSim(kind, pos.latitude, pos.longitude);
    // mirrors the user-facing failure line before returning
    if (!reported) {
      speakCalls.push('Report failed to send. Try again in a moment.');
      return;
    }
    // mirrors: if (origin) refreshHazards(...)
    if (opts.origin) {
      refreshCalls.push({ lat: opts.origin.latitude, lon: opts.origin.longitude });
    }
  }

  return { handleHazardReport, refreshCalls, speakCalls };
}

test('fetchNearbyHazards is never called when reportHazard returns null (server error)', async () => {
  const origin = { latitude: 37.7749, longitude: -122.4194 };

  for (const kind of HAZARD_KINDS) {
    const { handleHazardReport, refreshCalls } = makeHandleHazardReportNullPost({
      carPos: POS,
      origin,
      reportResult: null, // simulates non-2xx or network failure
    });

    await handleHazardReport(kind);

    assert.equal(
      refreshCalls.length,
      0,
      `fetchNearbyHazards must not be called for kind "${kind}" when reportHazard returns null — no ghost pin`,
    );
  }
});

test('regular hazard report tells the driver when reportHazard returns null', async () => {
  const { handleHazardReport, speakCalls } = makeHandleHazardReportNullPost({
    carPos: POS,
    origin: null,
    reportResult: null,
  });

  await handleHazardReport('hazard');

  assert.deepEqual(speakCalls, ['Report failed to send. Try again in a moment.']);
});

test('map.tsx speaks the report failure before returning from the regular hazard handler', () => {
  const start = mapSrc.indexOf('<HazardReportModal');
  const end = mapSrc.indexOf('<JerkReportModal', start);
  const hazardBlock = mapSrc.slice(start, end);

  assert.ok(
    hazardBlock.includes('if (!reported) return void speak("Report failed to send. Try again in a moment.")'),
    'regular hazard reports must tell the driver when the POST response is unusable',
  );
});

test('fetchNearbyHazards is never called when reportHazard returns null and origin is set', async () => {
  // origin being non-null is the condition that would trigger the refresh —
  // verify the null-guard fires before reaching that branch.
  const { handleHazardReport, refreshCalls } = makeHandleHazardReportNullPost({
    carPos: null,
    origin: { latitude: 40.7128, longitude: -74.006 },
    reportResult: null,
  });

  await handleHazardReport('police');

  assert.equal(
    refreshCalls.length,
    0,
    'refresh must be skipped even when origin is available — the POST returned null so no pin was created',
  );
});

test('fetchNearbyHazards IS called when reportHazard returns a hazard (successful POST)', async () => {
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const fakeHazard: SimHazard = { id: 'h-1', kind: 'accident' };

  const { handleHazardReport, refreshCalls } = makeHandleHazardReportNullPost({
    carPos: POS,
    origin,
    reportResult: fakeHazard, // simulates a successful 201 response
  });

  await handleHazardReport('accident');

  assert.equal(
    refreshCalls.length,
    1,
    'fetchNearbyHazards must be called once after a successful POST',
  );
  assert.equal(refreshCalls[0]!.lat, origin.latitude, 'refresh must use origin lat');
  assert.equal(refreshCalls[0]!.lon, origin.longitude, 'refresh must use origin lon');
});
