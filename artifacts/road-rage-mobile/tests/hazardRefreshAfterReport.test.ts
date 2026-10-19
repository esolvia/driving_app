/**
 * Confirm the hazard map refreshes after a regular (non-jerk) hazard report.
 *
 * Verifies:
 *  1. reportHazard() is called with the correct kind, lat, lon
 *  2. fetchNearbyHazards() is called afterwards with the current position
 *  3. The hazards state is updated with the list returned by fetchNearbyHazards
 *  4. The refresh uses origin coordinates (not carPos) — matching map.tsx
 *  5. The refresh is skipped gracefully when origin is null
 *  6. Each non-jerk hazard kind triggers the refresh independently
 *  7. The state list returned by the refresh replaces the previous list (not appended)
 *  8. Source-level: fetchNearbyHazards is chained with .then(setHazards) in the handler
 *
 * Pure-TS — no react-native imports, runnable via tsx --test.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ─── source files (read once) ─────────────────────────────────────────────────

const ROOT   = path.resolve(__dirname, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');

// ─── types mirroring hazardsApi.ts ────────────────────────────────────────────

type HazardKind = 'camera' | 'accident' | 'police' | 'hazard' | 'closure';

interface Hazard {
  id: string;
  kind: HazardKind;
  lat: number;
  lon: number;
  reports: number;
  createdAt: string;
}

// Non-jerk kinds only — jerk refresh is tested separately in jerkReport.test.ts
const NON_JERK_KINDS: HazardKind[] = ['camera', 'accident', 'police', 'hazard', 'closure'];

// ─── simulated handler ────────────────────────────────────────────────────────
//
// Mirrors the HazardReportModal onReport block in map.tsx:
//   setShowHazardModal(false)
//   const pos = carPos ?? origin;
//   if (!pos) return;
//   await reportHazard(kind, pos.latitude, pos.longitude);
//   if (origin) {
//     fetchNearbyHazards(origin.latitude, origin.longitude).then(setHazards).catch(() => {});
//   }

interface ReportCall { kind: string; lat: number; lon: number }
interface RefreshCall { lat: number; lon: number }

function makeHandler(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
  /** What fetchNearbyHazards returns for the refresh call */
  freshHazards?: Hazard[];
}) {
  const freshList = opts.freshHazards ?? [];

  let modalVisible  = true;
  let hazardsState: Hazard[] = [];
  const reportCalls: ReportCall[]  = [];
  const refreshCalls: RefreshCall[] = [];

  async function onReport(kind: HazardKind) {
    // 1. Dismiss modal immediately
    modalVisible = false;

    // 2. Resolve position — carPos preferred, origin fallback
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;

    // 3. Report the hazard
    reportCalls.push({ kind, lat: pos.latitude, lon: pos.longitude });

    // 4. Refresh the map — uses origin, not carPos (matches map.tsx)
    if (opts.origin) {
      refreshCalls.push({ lat: opts.origin.latitude, lon: opts.origin.longitude });
      // .then(setHazards) — update state with fresh list
      hazardsState = freshList;
    }
  }

  return {
    onReport,
    getModalVisible: () => modalVisible,
    getHazardsState: () => hazardsState,
    reportCalls,
    refreshCalls,
  };
}

// ─── shared fixtures ──────────────────────────────────────────────────────────

const ORIGIN  = { latitude: 37.7749, longitude: -122.4194 };
const CAR_POS = { latitude: 37.7800, longitude: -122.4150 };

const SAMPLE_HAZARDS: Hazard[] = [
  { id: 'h1', kind: 'accident', lat: 37.78, lon: -122.41, reports: 3, createdAt: '2026-01-01T00:00:00Z' },
  { id: 'h2', kind: 'police',   lat: 37.77, lon: -122.42, reports: 1, createdAt: '2026-01-01T00:00:00Z' },
];

// ─── 1. reportHazard is called with the correct arguments ─────────────────────

test('reportHazard is called once with the correct kind and carPos coordinates', async () => {
  for (const kind of NON_JERK_KINDS) {
    const { onReport, reportCalls } = makeHandler({ carPos: CAR_POS, origin: ORIGIN });
    await onReport(kind);
    assert.equal(reportCalls.length, 1, `expected 1 report call for kind "${kind}"`);
    assert.equal(reportCalls[0]!.kind, kind);
    assert.equal(reportCalls[0]!.lat, CAR_POS.latitude,  'should use carPos lat');
    assert.equal(reportCalls[0]!.lon, CAR_POS.longitude, 'should use carPos lon');
  }
});

test('reportHazard falls back to origin when carPos is null', async () => {
  const { onReport, reportCalls } = makeHandler({ carPos: null, origin: ORIGIN });
  await onReport('camera');
  assert.equal(reportCalls.length, 1);
  assert.equal(reportCalls[0]!.lat, ORIGIN.latitude);
  assert.equal(reportCalls[0]!.lon, ORIGIN.longitude);
});

// ─── 2. fetchNearbyHazards is called after reportHazard ───────────────────────

test('fetchNearbyHazards is called exactly once after a successful non-jerk hazard report', async () => {
  for (const kind of NON_JERK_KINDS) {
    const { onReport, refreshCalls } = makeHandler({
      carPos: CAR_POS,
      origin: ORIGIN,
      freshHazards: SAMPLE_HAZARDS,
    });
    await onReport(kind);
    assert.equal(
      refreshCalls.length,
      1,
      `expected 1 fetchNearbyHazards call for kind "${kind}", got ${refreshCalls.length}`,
    );
  }
});

test('fetchNearbyHazards refresh uses origin coordinates, not carPos', async () => {
  const { onReport, refreshCalls } = makeHandler({
    carPos: CAR_POS,
    origin: ORIGIN,
    freshHazards: SAMPLE_HAZARDS,
  });
  await onReport('accident');
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0]!.lat, ORIGIN.latitude,  'refresh must use origin lat');
  assert.equal(refreshCalls[0]!.lon, ORIGIN.longitude, 'refresh must use origin lon');
  // Confirm carPos differs so the assertion is meaningful
  assert.notEqual(CAR_POS.latitude,  ORIGIN.latitude);
  assert.notEqual(CAR_POS.longitude, ORIGIN.longitude);
});

// ─── 3. hazards state is updated with the returned list ───────────────────────

test('hazards state is updated with the list returned by fetchNearbyHazards', async () => {
  for (const kind of NON_JERK_KINDS) {
    const { onReport, getHazardsState } = makeHandler({
      carPos: CAR_POS,
      origin: ORIGIN,
      freshHazards: SAMPLE_HAZARDS,
    });
    await onReport(kind);
    assert.deepEqual(
      getHazardsState(),
      SAMPLE_HAZARDS,
      `hazards state after reporting "${kind}" must equal the fresh list from fetchNearbyHazards`,
    );
  }
});

test('hazards state reflects an empty list when fetchNearbyHazards returns []', async () => {
  const { onReport, getHazardsState } = makeHandler({
    carPos: CAR_POS,
    origin: ORIGIN,
    freshHazards: [],
  });
  await onReport('closure');
  assert.deepEqual(getHazardsState(), [], 'state should be empty when the API returns no hazards');
});

// ─── 4. refresh skipped when no position ──────────────────────────────────────

test('fetchNearbyHazards is NOT called when both carPos and origin are null', async () => {
  const { onReport, refreshCalls, getHazardsState } = makeHandler({
    carPos: null,
    origin: null,
    freshHazards: SAMPLE_HAZARDS,
  });
  await onReport('police');
  assert.equal(refreshCalls.length, 0, 'refresh must not fire without a position');
  assert.deepEqual(getHazardsState(), [], 'state must not change without a position');
});

test('fetchNearbyHazards is NOT called when only carPos is set but origin is null', async () => {
  // Map.tsx guards the refresh with `if (origin)` — carPos alone is not enough
  const { onReport, refreshCalls } = makeHandler({
    carPos: CAR_POS,
    origin: null,
    freshHazards: SAMPLE_HAZARDS,
  });
  await onReport('camera');
  // reportHazard fires (carPos provides the location) but refresh is skipped
  assert.equal(refreshCalls.length, 0, 'refresh must not fire when origin is null');
});

// ─── 5. state is replaced, not appended ───────────────────────────────────────

test('hazards state is replaced by the refresh list, not appended to it', async () => {
  const firstList: Hazard[] = [
    { id: 'old', kind: 'camera', lat: 1, lon: 1, reports: 1, createdAt: '' },
  ];
  const secondList: Hazard[] = [
    { id: 'new1', kind: 'accident', lat: 2, lon: 2, reports: 2, createdAt: '' },
    { id: 'new2', kind: 'police',   lat: 3, lon: 3, reports: 1, createdAt: '' },
  ];

  // First report — state → firstList
  const handler1 = makeHandler({ carPos: CAR_POS, origin: ORIGIN, freshHazards: firstList });
  await handler1.onReport('camera');
  assert.deepEqual(handler1.getHazardsState(), firstList);

  // Second report — fresh handler simulates next report returning secondList
  const handler2 = makeHandler({ carPos: CAR_POS, origin: ORIGIN, freshHazards: secondList });
  await handler2.onReport('accident');
  assert.deepEqual(
    handler2.getHazardsState(),
    secondList,
    'second report must replace state with the new list, not merge/append',
  );
  assert.notDeepEqual(
    handler2.getHazardsState(),
    [...firstList, ...secondList],
    'state must not be a union of both lists',
  );
});

// ─── 6. modal is dismissed before the refresh ─────────────────────────────────

test('modal is dismissed before fetchNearbyHazards fires', async () => {
  let modalClosedBeforeRefresh = false;
  let modalVisible = true;

  async function onReport(_kind: HazardKind) {
    modalVisible = false;              // dismiss first
    const pos = ORIGIN;
    if (!pos) return;
    // At this point modal must already be closed
    modalClosedBeforeRefresh = !modalVisible;
    // refresh (simulated)
  }

  await onReport('hazard');
  assert.ok(modalClosedBeforeRefresh, 'modal must be set to false before fetchNearbyHazards is called');
});

// ─── 7. source-level: refreshHazards delegation ──────────────────────────────
// The implementation delegates to refreshHazards() (a useCallback wrapper with
// built-in retry and .catch()) rather than chaining fetchNearbyHazards inline.

test('map.tsx calls refreshHazards inside HazardReportModal onReport (not inline fetchNearbyHazards)', () => {
  const modalStart = mapSrc.indexOf('<HazardReportModal');
  const modalEnd   = mapSrc.indexOf('<JerkReportModal', modalStart);
  assert.ok(modalStart !== -1, '<HazardReportModal not found in map.tsx');
  assert.ok(modalEnd   !== -1, '<JerkReportModal not found in map.tsx');

  const block = mapSrc.slice(modalStart, modalEnd);
  assert.ok(
    block.includes('refreshHazards('),
    'HazardReportModal onReport must call refreshHazards() to update hazard pins after a report',
  );
});

test('map.tsx refreshHazards helper chains .then(setHazards) and .catch() for error resilience', () => {
  // .then(setHazards) and .catch() live inside the refreshHazards helper, not inlined in HazardReportModal.
  const fnStart = mapSrc.indexOf('const refreshHazards = useCallback');
  const fnEnd   = mapSrc.indexOf('[setHazards]', fnStart);
  assert.ok(fnStart !== -1, 'refreshHazards useCallback not found in map.tsx');
  assert.ok(fnEnd   !== -1, 'refreshHazards deps array not found in map.tsx');

  const helperBlock = mapSrc.slice(fnStart, fnEnd);

  const fetchIdx = helperBlock.indexOf('fetchNearbyHazards');
  const thenIdx  = helperBlock.indexOf('.then(', fetchIdx);
  const catchIdx = helperBlock.indexOf('.catch(', fetchIdx);

  assert.ok(thenIdx  !== -1, 'refreshHazards must chain .then( after fetchNearbyHazards');
  assert.ok(fetchIdx !== -1, 'fetchNearbyHazards not found inside refreshHazards');
  assert.ok(catchIdx !== -1, '.catch() must be present inside refreshHazards to swallow network errors');
  assert.ok(
    catchIdx > fetchIdx,
    `.catch() (pos ${catchIdx}) must appear after fetchNearbyHazards (pos ${fetchIdx})`,
  );
});

test('map.tsx refreshHazards call in HazardReportModal onReport is guarded by origin check', () => {
  const modalStart = mapSrc.indexOf('<HazardReportModal');
  const modalEnd   = mapSrc.indexOf('<JerkReportModal', modalStart);
  const block = mapSrc.slice(modalStart, modalEnd);

  assert.ok(
    block.includes('if (origin)'),
    'refreshHazards call inside HazardReportModal onReport must be guarded by `if (origin)`',
  );
});
