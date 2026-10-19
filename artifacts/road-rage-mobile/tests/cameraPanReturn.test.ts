/**
 * Tests for the camera pan-refetch "return to route" path (Task: panning back
 * onto the route must not leave stale off-route cameras on screen, and the
 * per-route camera-count badges must never be computed against a far-away
 * camera set).
 *
 * Layers tested:
 *   1. Behavioral — decideCameraPanFetch() from lib/cameraPanDecision.ts, the
 *      exact function handleCameraRegionChange calls after its debounce.
 *      Includes the overlap case: an off-route view bbox that overlaps the
 *      route must NOT swallow the route-restore fetch.
 *   2. Source wiring in app/map.tsx — the handler applies the decision's bbox
 *      and coversRoute flag; toggle/route-change fetches mark coversRoute=true;
 *      the per-route counts effect skips recompute when the loaded set does
 *      not cover the route, while a layout reset prevents old counts from
 *      appearing on replacement route tabs.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decideCameraPanFetch,
  createCameraFetchTracker,
  type CameraBbox,
} from '../lib/cameraPanDecision';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '..', 'app', 'map.tsx'), 'utf8');

// ─── fixtures ────────────────────────────────────────────────────────────────

// Route roughly across NYC.
const ROUTE_BBOX: CameraBbox = { minLat: 40.6, maxLat: 40.9, minLon: -74.2, maxLon: -73.8 };
const ON_ROUTE = { latitude: 40.75, longitude: -74.0 };
const FAR_CITY = { latitude: 42.36, longitude: -71.06 }; // Boston

const region = (
  c: { latitude: number; longitude: number },
  delta = 0.1,
) => ({ ...c, latitudeDelta: delta, longitudeDelta: delta });

// ─── behavioral: basic pan flow ──────────────────────────────────────────────

test('pan within the last fetched bbox with route cameras loaded → no fetch', () => {
  const d = decideCameraPanFetch({
    region: region(ON_ROUTE),
    lastBbox: ROUTE_BBOX,
    routeBbox: ROUTE_BBOX,
    coversRoute: true,
  });
  assert.strictEqual(d, null);
});

test('pan to another city → view-centered fetch marked NOT route-covering', () => {
  const d = decideCameraPanFetch({
    region: region(FAR_CITY),
    lastBbox: ROUTE_BBOX,
    routeBbox: ROUTE_BBOX,
    coversRoute: true,
  });
  assert.ok(d, 'must fetch the far area');
  assert.strictEqual(d!.coversRoute, false);
  // bbox centered on the far city, not the route.
  assert.ok(d!.bbox.minLat > ROUTE_BBOX.maxLat, 'far bbox must be away from the route');
  assert.ok(
    FAR_CITY.latitude > d!.bbox.minLat && FAR_CITY.latitude < d!.bbox.maxLat &&
    FAR_CITY.longitude > d!.bbox.minLon && FAR_CITY.longitude < d!.bbox.maxLon,
  );
});

test('pan back onto the route after browsing another city → ROUTE bbox refetched', () => {
  // State after the far-city fetch: lastBbox is the far view box, coversRoute=false.
  const farBbox = decideCameraPanFetch({
    region: region(FAR_CITY),
    lastBbox: ROUTE_BBOX,
    routeBbox: ROUTE_BBOX,
    coversRoute: true,
  })!.bbox;
  const d = decideCameraPanFetch({
    region: region(ON_ROUTE),
    lastBbox: farBbox,
    routeBbox: ROUTE_BBOX,
    coversRoute: false,
  });
  assert.ok(d, 'return to route must refetch');
  assert.deepStrictEqual(d!.bbox, ROUTE_BBOX, 'must fetch the full ROUTE bbox, not a view box');
  assert.strictEqual(d!.coversRoute, true);
});

// ─── behavioral: the overlap case (reviewer scenario) ────────────────────────

test('off-route view bbox OVERLAPPING the route does not swallow the route restore', () => {
  // Driver pans to a spot just outside the route bbox with a large viewport —
  // the view-centered fetch overlaps the route.
  const nearby = { latitude: 41.2, longitude: -74.0 }; // north of ROUTE_BBOX
  const overlap = decideCameraPanFetch({
    region: region(nearby, 1.2), // large viewport → half-span clamped to 1°
    lastBbox: ROUTE_BBOX,
    routeBbox: ROUTE_BBOX,
    coversRoute: true,
  });
  assert.ok(overlap, 'off-route pan must fetch');
  assert.strictEqual(overlap!.coversRoute, false);
  // Sanity: the overlap bbox really contains the on-route point.
  const b = overlap!.bbox;
  assert.ok(
    ON_ROUTE.latitude >= b.minLat && ON_ROUTE.latitude <= b.maxLat &&
    ON_ROUTE.longitude >= b.minLon && ON_ROUTE.longitude <= b.maxLon,
    'test premise: view bbox must overlap the route point',
  );
  // Now the driver pans back onto the route. The center is INSIDE the last
  // (overlapping) bbox — but the loaded set is off-route, so a route-bbox
  // fetch must still fire instead of the inside-last-bbox early exit.
  const d = decideCameraPanFetch({
    region: region(ON_ROUTE),
    lastBbox: b,
    routeBbox: ROUTE_BBOX,
    coversRoute: false,
  });
  assert.ok(d, 'route restore must NOT be skipped by the last-bbox early exit');
  assert.deepStrictEqual(d!.bbox, ROUTE_BBOX);
  assert.strictEqual(d!.coversRoute, true);
});

test('inside last bbox with route cameras already covering → early exit still applies', () => {
  const d = decideCameraPanFetch({
    region: region(ON_ROUTE),
    lastBbox: ROUTE_BBOX,
    routeBbox: ROUTE_BBOX,
    coversRoute: true,
  });
  assert.strictEqual(d, null, 'no redundant fetch when the covering set is loaded');
});

test('no route (routeBbox null) → plain view-centered pan fetch outside last bbox', () => {
  const d = decideCameraPanFetch({
    region: region(FAR_CITY),
    lastBbox: ROUTE_BBOX,
    routeBbox: null,
    coversRoute: false,
  });
  assert.ok(d);
  assert.strictEqual(d!.coversRoute, false);
});

test('pan bbox half-span is clamped to 1° (server 2°-per-side cap)', () => {
  const d = decideCameraPanFetch({
    region: region(FAR_CITY, 10),
    lastBbox: null,
    routeBbox: null,
    coversRoute: false,
  });
  assert.ok(d);
  assert.ok(Math.abs(d!.bbox.maxLat - d!.bbox.minLat - 2) < 1e-9);
  assert.ok(Math.abs(d!.bbox.maxLon - d!.bbox.minLon - 2) < 1e-9);
});

// ─── behavioral: in-flight race — return to route while off-route fetch airborne ──

/** Deferred promise helper for controlling fetch resolution order. */
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
};

test('returning to route while an off-route fetch is in flight restores both camera layers and discards stale responses', async () => {
  // Simulates the map.tsx wiring: tracker + decision + seq-guarded fetch
  // application, with the off-route responses resolving AFTER the return.
  const tracker = createCameraFetchTracker();
  let cameras: string[] = ['route-cam'];
  let driverReports: string[] = ['route-report'];
  let coversRouteRef = true;
  let lastBbox: CameraBbox = ROUTE_BBOX;

  const applyFetch = async (
    decision: { bbox: CameraBbox; coversRoute: boolean },
    cameraResponse: Promise<string[]>,
    reportResponse: Promise<string[]>,
  ) => {
    const seq = tracker.begin(decision);
    const reports = await reportResponse;
    if (tracker.isCurrent(seq)) driverReports = reports;
    const cams = await cameraResponse;
    if (tracker.isCurrent(seq)) {
      cameras = cams;
      lastBbox = decision.bbox;
      coversRouteRef = decision.coversRoute;
    }
    tracker.settle(seq);
  };

  // 1. Driver pans off-route → off-route fetch starts but does NOT resolve yet.
  const offRouteDecision = decideCameraPanFetch({
    region: region(FAR_CITY),
    lastBbox, routeBbox: ROUTE_BBOX, coversRoute: coversRouteRef,
  })!;
  const slowOffRoute = deferred<string[]>();
  const slowOffRouteReports = deferred<string[]>();
  const offRouteFetch = applyFetch(
    offRouteDecision,
    slowOffRoute.promise,
    slowOffRouteReports.promise,
  );

  // 2. Driver returns onto the route BEFORE the off-route fetch resolves.
  //    Decision must use the PENDING target — not the stale last-success refs.
  const pending = tracker.getPending();
  assert.ok(pending, 'off-route fetch must be tracked as pending');
  const returnDecision = decideCameraPanFetch({
    region: region(ON_ROUTE),
    lastBbox: pending!.bbox,
    routeBbox: ROUTE_BBOX,
    coversRoute: pending!.coversRoute,
  });
  assert.ok(returnDecision, 'return must NOT early-exit against stale refs');
  assert.deepStrictEqual(returnDecision!.bbox, ROUTE_BBOX);
  assert.strictEqual(returnDecision!.coversRoute, true);

  // Sanity: deciding against the SETTLED refs (the pre-fix behavior) would
  // have early-exited — proving the pending-target feed is what fixes it.
  const buggy = decideCameraPanFetch({
    region: region(ON_ROUTE),
    lastBbox, routeBbox: ROUTE_BBOX, coversRoute: coversRouteRef,
  });
  assert.strictEqual(buggy, null, 'test premise: stale refs would skip the restore');

  // 3. Route-restore fetch starts (newer seq) and resolves first.
  const routeRestore = applyFetch(
    returnDecision!,
    Promise.resolve(['route-cam-fresh']),
    Promise.resolve(['route-report-fresh']),
  );
  await routeRestore;
  // 4. The stale off-route responses finally land — both must be discarded.
  slowOffRouteReports.resolve(['boston-report']);
  slowOffRoute.resolve(['boston-cam']);
  await offRouteFetch;

  assert.deepStrictEqual(cameras, ['route-cam-fresh'],
    'stale off-route response must not clobber the restored route cameras');
  assert.deepStrictEqual(driverReports, ['route-report-fresh'],
    'stale off-route report response must not clobber restored route report pins');
  assert.strictEqual(coversRouteRef, true);
  assert.deepStrictEqual(lastBbox, ROUTE_BBOX);
  assert.strictEqual(tracker.getPending(), null, 'nothing pending after both settle');
});

test('tracker clears pending only when the newest request settles', () => {
  const tracker = createCameraFetchTracker();
  const s1 = tracker.begin({ bbox: ROUTE_BBOX, coversRoute: false });
  const s2 = tracker.begin({ bbox: ROUTE_BBOX, coversRoute: true });
  assert.strictEqual(tracker.isCurrent(s1), false);
  tracker.settle(s1); // stale settle must not clear the newer pending target
  assert.ok(tracker.getPending(), 'pending must survive a stale settle');
  assert.strictEqual(tracker.getPending()!.coversRoute, true);
  tracker.settle(s2);
  assert.strictEqual(tracker.getPending(), null);
});

// ─── source wiring: handler applies the decision ─────────────────────────────

test('pan handler delegates to decideCameraPanFetch with fresh route bbox and coversRoute', () => {
  const handler = mapSrc.slice(
    mapSrc.indexOf('const handleCameraRegionChange'),
    mapSrc.indexOf('// Clear any pending pan-refetch'),
  );
  assert.match(handler, /decideCameraPanFetch\(/);
  assert.match(handler, /routeBbox:\s*computeCameraBboxRef\.current\(\)/,
    'stable handler must read the route bbox through a ref');
  assert.match(handler, /coversRoute:\s*pending\s*\?\s*pending\.coversRoute\s*:\s*cameraBboxCoversRouteRef\.current/,
    'decision must prefer the in-flight fetch target over the settled refs');
  assert.match(handler, /lastBbox:\s*pending\s*\?\s*pending\.bbox\s*:\s*lastCameraBboxRef\.current/);
  assert.match(handler, /cameraBboxCoversRouteRef\.current\s*=\s*decision\.coversRoute/,
    'pan fetch success must record whether the new set covers the route');
});

test('pan handler fetches OSM cameras and driver reports with the same decision bbox', () => {
  const handler = mapSrc.slice(
    mapSrc.indexOf('const handleCameraRegionChange'),
    mapSrc.indexOf('// Clear any pending pan-refetch'),
  );
  const decisionBbox = handler.indexOf('const { bbox } = decision;');
  const reportFetch = handler.indexOf('fetchCameraReports(bbox)');
  const cameraFetch = handler.indexOf('fetchCameras(bbox)');
  assert.ok(decisionBbox !== -1 && reportFetch > decisionBbox && cameraFetch > decisionBbox,
    'both pan fetches must use the bbox selected by the shared route-return decision');
  assert.match(handler, /fetchCameraReports\(bbox\)[\s\S]*?tracker\.isCurrent\(seq\)[\s\S]*?setDriverReports\(reports\)/,
    'driver-report pins must be protected by the same sequence guard as camera pins');
  assert.match(handler, /fetchCameras\(bbox\)[\s\S]*?tracker\.isCurrent\(seq\)[\s\S]*?setCameras\(cams\)/,
    'OSM camera pins must be protected by the shared sequence guard');
});

test('toggle and route-change fetches mark the set as route-covering', () => {
  const marks = mapSrc.match(/cameraBboxCoversRouteRef\.current\s*=\s*true/g) ?? [];
  assert.ok(marks.length >= 2,
    'both the toggle fetch and the route-change refetch must set coversRoute=true');
});

test('per-route counts effect skips recompute when the set does not cover the route', () => {
  const effect = mapSrc.slice(
    mapSrc.indexOf('// Per-route camera counts'),
    mapSrc.indexOf('const visibleCameras'),
  );
  const guard = effect.indexOf('if (!cameraBboxCoversRouteRef.current) return;');
  const compute = effect.indexOf('countCamerasNearRoute');
  assert.ok(guard !== -1, 'counts effect must guard on cameraBboxCoversRouteRef');
  assert.ok(compute !== -1 && guard < compute,
    'the coversRoute guard must run BEFORE counts are computed');
  // The guard must sit after the reset branch, so turning the layer off still
  // clears the badges.
  const reset = effect.indexOf('setCameraCounts([])');
  assert.ok(reset !== -1 && reset < guard,
    'the reset-to-[] branch must remain ahead of the coversRoute guard');
});

test('replacement alternatives clear camera badges before an off-route fetch can refresh them', () => {
  const reset = mapSrc.slice(
    mapSrc.indexOf('// Camera counts belong to one specific alternatives array.'),
    mapSrc.indexOf('// Per-route camera counts'),
  );
  assert.match(reset, /useLayoutEffect\(\(\)\s*=>\s*\{\s*setCameraCounts\(\[\]\);/,
    'route replacement must clear stale badges before paint');
  assert.match(reset, /\},\s*\[routeAlternatives\]\);/,
    'the reset must run for every replacement alternatives array, even at the same length');
});
