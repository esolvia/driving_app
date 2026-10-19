/**
 * Tests confirming the jerk cluster badge count updates live when a new report
 * arrives mid-trip via the periodic hazard-refresh poll.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx directly and asserts:
 *        • fetchNearbyHazards is wired to a setInterval (not a one-shot call)
 *        • The interval fires every 60 000 ms (not once at drive start only)
 *        • The result of each poll is fed directly into setHazards so the React
 *          state — and therefore the jerkClusters useMemo — updates every cycle
 *   2. Pure-logic mid-trip swap — mirrors the useMemo body and verifies that
 *        replacing the hazards array with a response containing a new report
 *        immediately produces an updated badge count, without restarting the trip.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc  = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const clusterSrc = readFileSync(join(__dir, '../lib/jerkClusters.ts'), 'utf8');

// ── source-level wiring ────────────────────────────────────────────────────────

test('fetchNearbyHazards is wired to setInterval — refreshes on a fixed cadence, not just once', () => {
  // The hazard useEffect must create a setInterval so the map polls for new
  // community reports while a drive is active.  A one-shot call would leave the
  // badge stale if another driver submits a report after drive start.
  assert.ok(
    mapSrc.includes('setInterval(loadHazards'),
    'Expected: map.tsx hazard effect calls setInterval(loadHazards, …) — a one-shot fetch would produce a stale badge mid-trip',
  );
});

test('the hazard refresh interval is 60 000 ms', () => {
  // The specific cadence matters: too short hammers the server; too long leaves
  // the badge visibly stale.  60 s is the agreed contract.
  assert.ok(
    mapSrc.includes('setInterval(loadHazards, 60_000)') ||
    mapSrc.includes('setInterval(loadHazards, 60000)'),
    'Expected: hazard refresh setInterval cadence is 60 000 ms — a different value would change the polling contract',
  );
});

test('each poll result is piped directly into setHazards — no intermediate accumulator', () => {
  // The poll callback must call setHazards(h) (or setHazards with the fresh
  // array) so React state — and therefore the jerkClusters useMemo — updates
  // every cycle.  Storing the result in a ref or accumulating it would break
  // live updates.
  assert.ok(
    mapSrc.includes('setHazards(h)'),
    'Expected: hazard poll calls setHazards(h) so React re-renders with fresh data — piping to a ref or accumulator would leave the badge stale',
  );
});

test('the hazard refresh effect returns a cleanup that clears the interval — no interval leak after dismount', () => {
  // Without clearInterval the poll keeps firing after the component unmounts,
  // causing state updates on an unmounted component and leaking memory.
  assert.ok(
    mapSrc.includes('clearInterval(id)'),
    'Expected: hazard refresh effect returns clearInterval(id) — without it the interval outlives the component and leaks',
  );
});

test('jerkClusters useMemo re-derives from [hazards] so a poll result triggers a badge re-render', () => {
  // This is the critical wiring: useMemo([hazards]) means any time setHazards()
  // fires (including from a poll callback) React will re-run the memo and the
  // badge reflects the new server data in the same render cycle.
  assert.ok(
    mapSrc.includes('buildJerkClusters(hazards)'),
    'Expected: jerkClusters useMemo calls buildJerkClusters(hazards) — if it used a ref the badge would not update live',
  );
  assert.ok(
    mapSrc.includes('[hazards],') || mapSrc.includes('[hazards]'),
    'Expected: jerkClusters useMemo dep array is [hazards] — without it React skips re-derivation on poll',
  );
});

// ── pure-logic mid-trip swap ──────────────────────────────────────────────────
// Mirrors the useMemo body from map.tsx (via lib/jerkClusters.ts) so we can
// simulate a mid-trip poll without rendering React.

type MockHazard = {
  id: string;
  lat: number;
  lon: number;
  kind: string;
  reports: number;
  note?: string;
};

type JerkCluster = {
  id: string;
  lat: number;
  lon: number;
  totalReports: number;
  notes: string[];
};

function haversineApprox(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6_371_000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const lat1 = (a.latitude * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const p =
    sinDLat * sinDLat + sinDLon * sinDLon * Math.cos(lat1) * Math.cos(lat1 + dLat);
  return R * 2 * Math.atan2(Math.sqrt(p), Math.sqrt(1 - p));
}

const JERK_CLUSTER_METERS = 200;

/** Mirror of buildJerkClusters from lib/jerkClusters.ts. */
function buildJerkClusters(hazards: MockHazard[]): {
  jerkClusters: JerkCluster[];
  singleJerks: MockHazard[];
} {
  const jerks = hazards.filter((h) => h.kind === 'jerk');
  const assigned = new Set<string>();
  const clusters: JerkCluster[] = [];
  const singles: MockHazard[] = [];

  for (const h of jerks) {
    if (assigned.has(h.id)) continue;
    const members = jerks.filter(
      (j) =>
        !assigned.has(j.id) &&
        haversineApprox(
          { latitude: h.lat, longitude: h.lon },
          { latitude: j.lat, longitude: j.lon },
        ) <= JERK_CLUSTER_METERS,
    );
    members.forEach((j) => assigned.add(j.id));

    const totalReports = members.reduce((s, j) => s + (j.reports ?? 1), 0);
    const centLat = members.reduce((s, j) => s + j.lat, 0) / members.length;
    const centLon = members.reduce((s, j) => s + j.lon, 0) / members.length;
    const notes = members.map((j) => j.note).filter((n): n is string => !!n);

    if (totalReports > 1) {
      clusters.push({ id: `cluster-${h.id}`, lat: centLat, lon: centLon, totalReports, notes });
    } else {
      singles.push(...members);
    }
  }
  return { jerkClusters: clusters, singleJerks: singles };
}

test('mid-trip poll with one new report updates the badge from 3 to 4 without a trip restart', () => {
  // Simulates: drive is active, badge shows 3 from initial fetch.
  // Another driver submits a report; the 60 s poll returns an updated array.
  // The badge must show 4 immediately — no trip restart required.
  const initialHazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 1 },
  ];
  const { jerkClusters: before } = buildJerkClusters(initialHazards);
  assert.strictEqual(before[0].totalReports, 3, 'initial badge must be 3');

  // Poll returns a third record added mid-trip (new driver reported a jerk)
  const updatedHazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 1 },
    { id: 'h3', lat: 37.7748, lon: -122.4194, kind: 'jerk', reports: 1 }, // new
  ];
  const { jerkClusters: after } = buildJerkClusters(updatedHazards);
  assert.strictEqual(
    after[0].totalReports,
    4,
    'badge must update to 4 on the next render after the poll — no trip restart required',
  );
});

test('mid-trip poll where the server increments an existing record\'s report count updates the badge', () => {
  // Server-side merging can increase the `reports` field on an existing record
  // between polls.  Badge must reflect the new value.
  const before: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 3 },
  ];
  const { jerkClusters: bef } = buildJerkClusters(before);
  assert.strictEqual(bef[0].totalReports, 5, 'initial badge must be 5');

  const after: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 7 }, // server incremented
  ];
  const { jerkClusters: aft } = buildJerkClusters(after);
  assert.strictEqual(
    aft[0].totalReports,
    9,
    'badge must reflect server-incremented report count (2+7=9) after mid-trip poll',
  );
});

test('mid-trip poll with no change leaves the badge unchanged', () => {
  // If no new reports arrived between polls the badge must stay the same.
  const hazards: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 4 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
  ];
  const { jerkClusters: first  } = buildJerkClusters(hazards);
  const { jerkClusters: second } = buildJerkClusters(hazards); // same data, second poll
  assert.strictEqual(first[0].totalReports,  6, 'first poll badge must be 6');
  assert.strictEqual(second[0].totalReports, 6, 'second poll with same data must still show 6 — no drift');
});

test('mid-trip poll that adds a brand-new cluster hotspot shows a second cluster badge', () => {
  // A new group of jerk reports appears in a different part of the route.
  // The badge for the second cluster must show its own count.
  const initial: MockHazard[] = [
    { id: 'a1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
    { id: 'a2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
  ];
  const { jerkClusters: before } = buildJerkClusters(initial);
  assert.strictEqual(before.length, 1, 'initially one cluster');

  // Poll returns a second hotspot 2 km away (well outside 200 m merge radius)
  const updated: MockHazard[] = [
    { id: 'a1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 3 },
    { id: 'a2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 2 },
    { id: 'b1', lat: 37.7930, lon: -122.4194, kind: 'jerk', reports: 5 }, // ~2 km north
    { id: 'b2', lat: 37.7931, lon: -122.4194, kind: 'jerk', reports: 3 },
  ];
  const { jerkClusters: after } = buildJerkClusters(updated);
  assert.strictEqual(after.length, 2, 'mid-trip poll must surface a new cluster without a trip restart');
  const counts = after.map((c) => c.totalReports).sort((a, b) => a - b);
  assert.deepStrictEqual(counts, [5, 8], 'each cluster badge must reflect only its own reports (5 and 3+5=8)');
});

test('mid-trip poll that removes an expired report reduces the badge count', () => {
  // If a jerk hazard expires between polls the server stops returning it.
  // Badge must drop to reflect the smaller set — no memory of the old record.
  const before: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 4 },
    { id: 'h2', lat: 37.7750, lon: -122.4194, kind: 'jerk', reports: 3 },
  ];
  const { jerkClusters: bef } = buildJerkClusters(before);
  assert.strictEqual(bef[0].totalReports, 7, 'initial badge must be 7');

  // h2 expired on the server; only h1 remains
  const after: MockHazard[] = [
    { id: 'h1', lat: 37.7749, lon: -122.4194, kind: 'jerk', reports: 4 },
  ];
  const { jerkClusters: aft } = buildJerkClusters(after);
  // Only 1 record with reports=4 → totalReports=4 but it's a single record (reports > 1 via the field)
  // The cluster logic requires totalReports > 1 to form a cluster; one record with reports=4 qualifies
  assert.strictEqual(
    aft.length > 0 ? aft[0].totalReports : 0,
    4,
    'badge must drop to 4 when h2 expires mid-trip — no memory of previous poll',
  );
});
