/**
 * Tests for route alternatives — loading, tab availability, quip firing, and route switching.
 *
 * Covers:
 *  1. fetchRouteAlternatives parses a multi-route API response correctly
 *  2. fetchRouteAlternatives falls back gracefully on a single-route response
 *  3. Tab availability: a tab is only active when routeAlternatives[i] exists
 *  4. ROUTE_QUIPS: every tab index (0-2) has a non-empty quip
 *  5. getRouteQuip returns a non-empty fallback for unknown indices
 *  6. Route selection handler: picking a tab updates route, timing, and step index
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchRoute, fetchRouteAlternatives, ROUTE_QUIPS, getRouteQuip, formatDuration, formatDuration as formatDurationRef, type RageRoute } from '../lib/nav';
import { clampRouteIdx, buildRouteTabs } from '../lib/routeAltsSync';
import {
  evaluateFasterRoute,
  fasterRoutePrompt,
  fasterRouteSelectedIdx,
  fasterRouteSwitchState,
  shouldAutoSwitchFasterRoute,
  fasterRouteAutoSwitchPrompt,
  FASTER_ROUTE_MIN_SAVING_SECONDS,
} from '../lib/fasterRoute';

// ─── fetch mock ───────────────────────────────────────────────────────────────

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;
let mockFetchImpl: FetchImpl | null = null;

// Patch the global fetch used by lib/nav.ts
(global as unknown as Record<string, unknown>).fetch = (
  url: string,
  init?: RequestInit,
): Promise<Response> => {
  if (!mockFetchImpl) throw new Error('fetch called but mockFetchImpl not set');
  return mockFetchImpl(url, init);
};

function makeRoute(durationSeconds: number, distanceMeters: number, idx: number) {
  return {
    coords: [
      [37.7749, -122.4194],
      [37.78, -122.42],
    ],
    distanceMeters,
    durationSeconds,
    durationInTrafficSeconds: durationSeconds,
    summary: `Route ${idx}`,
    steps: [
      {
        instruction: `Turn left onto Street ${idx}`,
        distanceMeters: 500,
        lat: 37.7749,
        lon: -122.4194,
        maneuver: 'turn-left',
      },
    ],
  };
}

function mockOkResponse(body: unknown): FetchImpl {
  return async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
}

function mockErrorResponse(status: number): FetchImpl {
  return async () => new Response('', { status });
}

beforeEach(() => {
  mockFetchImpl = null;
});

// ─── 1. fetchRouteAlternatives: parses multi-route response ───────────────────

test('fetchRouteAlternatives parses three alternatives', async () => {
  mockFetchImpl = mockOkResponse({
    routes: [
      makeRoute(600, 5000, 0),
      makeRoute(720, 6000, 1),
      makeRoute(900, 7500, 2),
    ],
  });

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  assert.strictEqual(alts.length, 3, 'should return all three alternatives');
  assert.strictEqual(alts[0]!.durationSeconds, 600);
  assert.strictEqual(alts[1]!.durationSeconds, 720);
  assert.strictEqual(alts[2]!.durationSeconds, 900);
});

test('fetchRouteAlternatives returns each route with coords, steps, and summary', async () => {
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(600, 5000, 0), makeRoute(720, 6000, 1)],
  });

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    2,
  );

  for (const alt of alts) {
    assert.ok(Array.isArray(alt.coords) && alt.coords.length > 0, 'coords present');
    assert.ok(Array.isArray(alt.steps) && alt.steps.length > 0, 'steps present');
    assert.ok(typeof alt.summary === 'string', 'summary present');
  }
});

test('fetchRouteAlternatives handles a single-route response (no alternatives)', async () => {
  mockFetchImpl = mockOkResponse({ routes: [makeRoute(500, 4000, 0)] });

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  assert.strictEqual(alts.length, 1, 'single route is still returned as an array');
  assert.strictEqual(alts[0]!.distanceMeters, 4000);
});

test('fetchRouteAlternatives throws on 404 (no route found)', async () => {
  mockFetchImpl = mockErrorResponse(404);

  await assert.rejects(
    () =>
      fetchRouteAlternatives(
        { lat: 37.7749, lon: -122.4194 },
        { lat: 37.85, lon: -122.45 },
        1,
      ),
    /NoRoute/,
    'should throw NoRoute error on 404',
  );
});

test('fetchRouteAlternatives throws on non-404 server error', async () => {
  mockFetchImpl = mockErrorResponse(500);

  await assert.rejects(
    () =>
      fetchRouteAlternatives(
        { lat: 37.7749, lon: -122.4194 },
        { lat: 37.85, lon: -122.45 },
        1,
      ),
    /Routing failed/,
    'should throw on server errors',
  );
});

test('fetchRouteAlternatives sends alternatives: true in request body', async () => {
  let capturedBody: Record<string, unknown> | null = null;
  mockFetchImpl = async (_url, init) => {
    capturedBody = JSON.parse(init?.body as string);
    return new Response(JSON.stringify({ routes: [makeRoute(600, 5000, 0)] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  assert.strictEqual((capturedBody as unknown as { alternatives?: unknown })?.alternatives, true, 'alternatives flag must be true');
});

test('fetchRouteAlternatives forwards a caller abort signal without retrying', async () => {
  let fetchCalls = 0;
  mockFetchImpl = async (_url, init) => {
    fetchCalls++;
    return await new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new Error('aborted'));
        return;
      }
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  };

  const controller = new AbortController();
  const pending = fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
    'driving',
    controller.signal,
  );
  controller.abort();

  await assert.rejects(pending, /aborted/);
  assert.strictEqual(fetchCalls, 1, 'a caller abort must not start a retry');
});

// ─── Ordering contract: FASTEST tab is always the shortest-duration route ─────

test('fetchRouteAlternatives sorts routes fastest-first when API returns them out of order', async () => {
  // Deliberately supply slowest first, then medium, then fastest
  mockFetchImpl = mockOkResponse({
    routes: [
      makeRoute(900, 7500, 2), // slowest
      makeRoute(600, 5000, 0), // fastest
      makeRoute(720, 6000, 1), // medium
    ],
  });

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  assert.strictEqual(alts.length, 3, 'all three routes returned');
  assert.strictEqual(alts[0]!.durationSeconds, 600, 'index 0 (FASTEST) must be shortest duration');
  assert.strictEqual(alts[1]!.durationSeconds, 720, 'index 1 (NO TOLLS) must be middle duration');
  assert.strictEqual(alts[2]!.durationSeconds, 900, 'index 2 (HWY FREE) must be longest duration');
});

test('fetchRouteAlternatives index 0 is always the shortest duration regardless of API order', async () => {
  // Two-route permutation: slow then fast
  mockFetchImpl = mockOkResponse({
    routes: [
      makeRoute(1200, 10000, 1),
      makeRoute(300, 2000, 0),
    ],
  });

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  const durations = alts.map((a) => a.durationSeconds);
  assert.strictEqual(durations[0], Math.min(...durations), 'first route must always be the fastest');
});

test('fetchRouteAlternatives ordering is stable when routes are already fastest-first', async () => {
  mockFetchImpl = mockOkResponse({
    routes: [
      makeRoute(600, 5000, 0),
      makeRoute(720, 6000, 1),
      makeRoute(900, 7500, 2),
    ],
  });

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  assert.strictEqual(alts[0]!.durationSeconds, 600);
  assert.strictEqual(alts[1]!.durationSeconds, 720);
  assert.strictEqual(alts[2]!.durationSeconds, 900);
});

test('fetchRouteAlternatives uses durationInTrafficSeconds for ordering when present', async () => {
  // Route A: base 400 s but traffic makes it 950 s
  // Route B: base 800 s but traffic makes it 500 s
  // After sorting by traffic duration B should be index 0 (faster in traffic)
  mockFetchImpl = async () =>
    new Response(
      JSON.stringify({
        routes: [
          {
            coords: [[37.7749, -122.4194], [37.78, -122.42]],
            distanceMeters: 5000,
            durationSeconds: 400,
            durationInTrafficSeconds: 950,
            summary: 'Route A',
            steps: [{ instruction: 'Go', distanceMeters: 500, lat: 37.7749, lon: -122.4194, maneuver: 'continue' }],
          },
          {
            coords: [[37.7749, -122.4194], [37.78, -122.42]],
            distanceMeters: 6000,
            durationSeconds: 800,
            durationInTrafficSeconds: 500,
            summary: 'Route B',
            steps: [{ instruction: 'Turn', distanceMeters: 600, lat: 37.7749, lon: -122.4194, maneuver: 'turn-left' }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const alts = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  // Route B (traffic 500 s) should be index 0 — fastest in actual traffic
  assert.strictEqual(alts[0]!.durationSeconds, 500, 'FASTEST slot must reflect traffic duration');
  assert.strictEqual(alts[1]!.durationSeconds, 950, 'slower-in-traffic route must be index 1');
});

// ─── 2. Tab availability: tabs are enabled only when alternatives exist ────────

test('tab 0 (FASTEST) is always available when at least one route exists', () => {
  const alts: RageRoute[] = [makeRoute(600, 5000, 0) as unknown as RageRoute];
  // available = i < routeAlternatives.length
  assert.strictEqual(0 < alts.length, true, 'FASTEST tab available with 1 alternative');
});

test('tab 1 (NO TOLLS) is disabled when only one alternative loaded', () => {
  const alts: RageRoute[] = [makeRoute(600, 5000, 0) as unknown as RageRoute];
  assert.strictEqual(1 < alts.length, false, 'NO TOLLS tab disabled with only 1 alternative');
});

test('tab 2 (HWY FREE) is disabled when only two alternatives loaded', () => {
  const alts: RageRoute[] = [
    makeRoute(600, 5000, 0) as unknown as RageRoute,
    makeRoute(720, 6000, 1) as unknown as RageRoute,
  ];
  assert.strictEqual(2 < alts.length, false, 'HWY FREE tab disabled with only 2 alternatives');
});

test('all three tabs are active when three alternatives are loaded', () => {
  const alts: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
    makeRoute(900, 7500, 2),
  ] as unknown as RageRoute[];

  for (let i = 0; i < 3; i++) {
    assert.strictEqual(i < alts.length, true, `tab ${i} should be available`);
  }
});

test('no tabs are enabled when routeAlternatives is empty', () => {
  const alts: RageRoute[] = [];
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(i < alts.length, false, `tab ${i} should be disabled with no alternatives`);
  }
});

// ─── 3. ROUTE_QUIPS: every tab has a non-empty quip ──────────────────────────

test('FASTEST tab (idx 0) has a non-empty quip', () => {
  assert.ok(typeof ROUTE_QUIPS[0] === 'string' && ROUTE_QUIPS[0].length > 0, 'FASTEST quip missing');
});

test('NO TOLLS tab (idx 1) has a non-empty quip', () => {
  assert.ok(typeof ROUTE_QUIPS[1] === 'string' && ROUTE_QUIPS[1].length > 0, 'NO TOLLS quip missing');
});

test('HWY FREE tab (idx 2) has a non-empty quip', () => {
  assert.ok(typeof ROUTE_QUIPS[2] === 'string' && ROUTE_QUIPS[2].length > 0, 'HWY FREE quip missing');
});

test('all three tab quips are distinct (no copy-paste regression)', () => {
  const quips = [ROUTE_QUIPS[0], ROUTE_QUIPS[1], ROUTE_QUIPS[2]];
  const unique = new Set(quips);
  assert.strictEqual(unique.size, 3, 'each tab should have a unique quip');
});

// ─── 4. getRouteQuip: returns correct quip for each tab index ─────────────────

test('getRouteQuip(0) returns the FASTEST quip', () => {
  const q = getRouteQuip(0);
  assert.strictEqual(q, ROUTE_QUIPS[0]);
});

test('getRouteQuip(1) returns the NO TOLLS quip', () => {
  const q = getRouteQuip(1);
  assert.strictEqual(q, ROUTE_QUIPS[1]);
});

test('getRouteQuip(2) returns the HWY FREE quip', () => {
  const q = getRouteQuip(2);
  assert.strictEqual(q, ROUTE_QUIPS[2]);
});

test('getRouteQuip returns a non-empty fallback for unknown tab index', () => {
  const q = getRouteQuip(99);
  assert.ok(typeof q === 'string' && q.length > 0, 'fallback quip should be non-empty');
});

// ─── 5. Route selection handler logic ─────────────────────────────────────────

test('selecting a route tab updates route, duration, and distance', () => {
  // Simulate the onSelectRoute logic from map.tsx
  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
    makeRoute(900, 7500, 2),
  ] as unknown as RageRoute[];

  let selectedIdx = 0;
  let activeRoute = alternatives[0]!;
  let remainingSeconds = activeRoute.durationSeconds;
  let remainingMeters = activeRoute.distanceMeters;
  let nextStepIdx = 0;

  // Simulate pressing tab 1 (NO TOLLS)
  const selectRoute = (idx: number) => {
    selectedIdx = idx;
    const alt = alternatives[idx];
    if (alt) {
      activeRoute = alt;
      remainingSeconds = alt.durationSeconds;
      remainingMeters = alt.distanceMeters;
      nextStepIdx = 0;
    }
  };

  selectRoute(1);
  assert.strictEqual(selectedIdx, 1, 'selectedRouteIdx should update to 1');
  assert.strictEqual(activeRoute.durationSeconds, 720, 'route should switch to NO TOLLS route');
  assert.strictEqual(remainingSeconds, 720, 'remainingSeconds should update');
  assert.strictEqual(remainingMeters, 6000, 'remainingMeters should update');
  assert.strictEqual(nextStepIdx, 0, 'step index should reset to 0');

  // Simulate pressing tab 2 (HWY FREE)
  selectRoute(2);
  assert.strictEqual(selectedIdx, 2);
  assert.strictEqual(activeRoute.durationSeconds, 900);
  assert.strictEqual(remainingSeconds, 900);
  assert.strictEqual(remainingMeters, 7500);
});

test('selecting an out-of-range tab index does not update the active route', () => {
  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
  ] as unknown as RageRoute[];

  let activeRoute = alternatives[0]!;
  const originalRoute = activeRoute;

  const selectRoute = (idx: number) => {
    const alt = alternatives[idx];
    if (alt) activeRoute = alt;
  };

  // Tab 1 is out of range — only 1 alternative loaded
  selectRoute(1);
  assert.strictEqual(activeRoute, originalRoute, 'route should not change for unavailable tab');
});

test('selecting the same tab again does not break state', () => {
  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
  ] as unknown as RageRoute[];

  let selectedIdx = 1;
  let remainingSeconds = 720;

  const selectRoute = (idx: number) => {
    selectedIdx = idx;
    const alt = alternatives[idx];
    if (alt) remainingSeconds = alt.durationSeconds;
  };

  // Re-select the already-selected tab
  selectRoute(1);
  assert.strictEqual(selectedIdx, 1);
  assert.strictEqual(remainingSeconds, 720, 're-selecting same tab is idempotent');
});

// ─── 6. getRouteQuip fires for each tab when alternatives are present ─────────

test('a quip fires for every available tab index (0-2)', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
    makeRoute(900, 7500, 2),
  ] as unknown as RageRoute[];

  for (let i = 0; i < 3; i++) {
    if (i < alternatives.length) {
      mockSpeak(getRouteQuip(i));
    }
  }

  assert.strictEqual(spokenQuips.length, 3, 'one quip should fire per tab');
  assert.strictEqual(spokenQuips[0], ROUTE_QUIPS[0]);
  assert.strictEqual(spokenQuips[1], ROUTE_QUIPS[1]);
  assert.strictEqual(spokenQuips[2], ROUTE_QUIPS[2]);
});

test('no quip fires for disabled tabs (i >= alternatives.length)', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  // Only 1 alternative loaded — tabs 1 and 2 are disabled
  const alternatives: RageRoute[] = [makeRoute(600, 5000, 0)] as unknown as RageRoute[];

  for (let i = 0; i < 3; i++) {
    if (i < alternatives.length) {
      mockSpeak(getRouteQuip(i));
    }
  }

  assert.strictEqual(spokenQuips.length, 1, 'quip should only fire for the available tab');
  assert.strictEqual(spokenQuips[0], ROUTE_QUIPS[0]);
});

// ─── 7. Idempotent tab selection — re-tapping active tab is a no-op ───────────

test('tapping the already-active tab fires no quip', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
  ] as unknown as RageRoute[];

  let selectedIdx = 1;

  // Simulate the guarded onSelectRoute handler from map.tsx
  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return; // guard: no-op for already-active tab
    selectedIdx = idx;
    mockSpeak(getRouteQuip(idx));
  };

  // Tap the already-active tab (idx 1 → selectedIdx is 1)
  onSelectRoute(1);

  assert.strictEqual(spokenQuips.length, 0, 'no quip should fire when re-tapping the active tab');
  assert.strictEqual(selectedIdx, 1, 'selectedIdx should remain unchanged');
});

test('tapping a different tab fires exactly one quip', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
  ] as unknown as RageRoute[];

  let selectedIdx = 0;

  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return;
    selectedIdx = idx;
    mockSpeak(getRouteQuip(idx));
  };

  // Switch from tab 0 to tab 1
  onSelectRoute(1);

  assert.strictEqual(spokenQuips.length, 1, 'exactly one quip should fire when switching tabs');
  assert.strictEqual(spokenQuips[0], ROUTE_QUIPS[1], 'quip should match the newly selected tab');
  assert.strictEqual(selectedIdx, 1, 'selectedIdx should update to the new tab');
});

test('re-tapping active tab does not reset selectedIdx', () => {
  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
    makeRoute(900, 7500, 2),
  ] as unknown as RageRoute[];

  let selectedIdx = 2;
  let callCount = 0;

  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return;
    selectedIdx = idx;
    callCount++;
  };

  // Tap the already-active tab multiple times
  onSelectRoute(2);
  onSelectRoute(2);
  onSelectRoute(2);

  assert.strictEqual(callCount, 0, 'handler body should not run for repeated same-tab taps');
  assert.strictEqual(selectedIdx, 2, 'selectedIdx must stay at 2');
});

// ─── 8. Mid-trip re-fetch: FASTEST tab stays fastest after traffic-delay update ─

test('FASTEST tab stays at index 0 after a mid-trip re-fetch where traffic flips the order', async () => {
  // Initial fetch: Route A is fastest (600 s traffic), Route B is slower (900 s traffic)
  mockFetchImpl = mockOkResponse({
    routes: [
      {
        coords: [[37.7749, -122.4194], [37.78, -122.42]],
        distanceMeters: 5000,
        durationSeconds: 550,
        durationInTrafficSeconds: 600,
        summary: 'Route A',
        steps: [{ instruction: 'Head north', distanceMeters: 500, lat: 37.7749, lon: -122.4194, maneuver: 'continue' }],
      },
      {
        coords: [[37.7749, -122.4194], [37.79, -122.43]],
        distanceMeters: 7000,
        durationSeconds: 850,
        durationInTrafficSeconds: 900,
        summary: 'Route B',
        steps: [{ instruction: 'Turn right', distanceMeters: 700, lat: 37.7749, lon: -122.4194, maneuver: 'turn-right' }],
      },
    ],
  });

  const firstFetch = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  assert.strictEqual(firstFetch[0]!.durationSeconds, 600, 'initial FASTEST must be Route A (600 s)');
  assert.strictEqual(firstFetch[1]!.durationSeconds, 900, 'initial second route must be Route B (900 s)');

  // Mid-trip traffic update: Route A is now heavily delayed (1200 s), Route B clears up (500 s)
  // The API may still return Route A first — the sort must re-run on the new data.
  mockFetchImpl = mockOkResponse({
    routes: [
      {
        coords: [[37.7749, -122.4194], [37.78, -122.42]],
        distanceMeters: 5000,
        durationSeconds: 550,
        durationInTrafficSeconds: 1200,
        summary: 'Route A',
        steps: [{ instruction: 'Head north', distanceMeters: 500, lat: 37.7749, lon: -122.4194, maneuver: 'continue' }],
      },
      {
        coords: [[37.7749, -122.4194], [37.79, -122.43]],
        distanceMeters: 7000,
        durationSeconds: 850,
        durationInTrafficSeconds: 500,
        summary: 'Route B',
        steps: [{ instruction: 'Turn right', distanceMeters: 700, lat: 37.7749, lon: -122.4194, maneuver: 'turn-right' }],
      },
    ],
  });

  const secondFetch = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  // Route B (500 s) must now be at index 0 — it is the new fastest
  assert.strictEqual(secondFetch[0]!.durationSeconds, 500, 'after traffic update, FASTEST tab must be Route B (500 s)');
  assert.strictEqual(secondFetch[1]!.durationSeconds, 1200, 'after traffic update, Route A (1200 s) must be index 1');
  assert.ok(
    secondFetch[0]!.durationSeconds < secondFetch[1]!.durationSeconds,
    'index 0 must always be strictly faster than index 1 after re-fetch',
  );
});

// ─── 9. Round-trip tab switching fires quip on each unique switch ─────────────

test('switching tab 0 → 1 → 0 fires the quip exactly twice (once per switch)', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  const alternatives: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
  ] as unknown as RageRoute[];

  let selectedIdx = 0;

  // Mirrors the guarded onSelectRoute handler from map.tsx
  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return; // guard: no-op for already-active tab
    selectedIdx = idx;
    mockSpeak(getRouteQuip(idx));
  };

  // First switch: 0 → 1
  onSelectRoute(1);
  assert.strictEqual(spokenQuips.length, 1, 'one quip should fire after the first switch');
  assert.strictEqual(spokenQuips[0], ROUTE_QUIPS[1], 'first quip should be for tab 1');

  // Second switch: 1 → 0
  onSelectRoute(0);
  assert.strictEqual(spokenQuips.length, 2, 'two quips total after switching back to tab 0');
  assert.strictEqual(spokenQuips[1], ROUTE_QUIPS[0], 'second quip should be for tab 0');

  assert.strictEqual(selectedIdx, 0, 'selectedIdx should be back at 0');
});

// ─── 9b. Quip-text correctness: spoken text must match the NEWLY selected tab ──
//
// Two layers of protection against a stale/off-by-one quip:
//   (a) source-bound tests extract BOTH production route-selection sites from
//       map.tsx (the shared handleSelectRoute callback and the inline
//       onSelectRoute prop) and assert the quip expression uses the handler's
//       own fresh `idx` parameter — never a state snapshot like
//       selectedRouteIdx or an idx±1 arithmetic slip;
//   (b) behavior tests run getRouteQuip through the exact guarded switch flow
//       and compare the spoken string to ROUTE_QUIPS[idx] verbatim.

/** Extract a production selection-handler block from map.tsx by its anchor. */
function selectionHandlerBlock(src: string, anchor: string): string {
  const start = src.indexOf(anchor);
  assert.ok(start !== -1, `map.tsx must contain the selection handler anchor: ${anchor}`);
  // Both handlers end with the fitToCoordinates timeout; slice through it.
  const end = src.indexOf('fitToCoordinates', start);
  assert.ok(end !== -1 && end - start < 3000, 'selection handler block must be bounded');
  return src.slice(start, end);
}

const MAP_SRC_619 = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
const QUIP_HANDLER_ANCHORS = [
  'const handleSelectRoute = useCallback((idx: number) =>',
  'onSelectRoute={(idx) =>',
] as const;

test('every production route-selection site passes the FRESH tapped idx to getRouteQuip', () => {
  for (const anchor of QUIP_HANDLER_ANCHORS) {
    const block = selectionHandlerBlock(MAP_SRC_619, anchor);
    const quipCalls = block.match(/getRouteQuip\(([^)]*)\)/g) ?? [];
    assert.ok(quipCalls.length >= 1, `${anchor} must call getRouteQuip`);
    for (const call of quipCalls) {
      assert.strictEqual(
        call,
        'getRouteQuip(idx)',
        `${anchor} must pass the handler's own idx parameter, got: ${call}`,
      );
    }
    // The stale-index bug this task guards: speaking from the OLD selection.
    assert.ok(
      !/getRouteQuip\(selectedRouteIdx\)/.test(block),
      `${anchor} must never build the quip from the previous selectedRouteIdx`,
    );
    // Guard runs before any quip is built, so a same-tab tap can't re-speak.
    const guard = block.indexOf('if (idx === selectedRouteIdx) return');
    const firstQuip = block.indexOf('getRouteQuip(idx)');
    assert.ok(guard !== -1 && guard < firstQuip, `${anchor} guard must precede the quip`);
  }
});

test('switching to tab 1 speaks exactly ROUTE_QUIPS[1]', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  let selectedIdx = 0;
  // Mirrors the production flow verified source-bound above: guard, then
  // getRouteQuip(idx) with the freshly tapped index.
  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return;
    selectedIdx = idx;
    mockSpeak(getRouteQuip(idx));
  };

  onSelectRoute(1);

  assert.strictEqual(spokenQuips.length, 1, 'exactly one quip fires');
  assert.strictEqual(spokenQuips[0], ROUTE_QUIPS[1], 'spoken text must equal ROUTE_QUIPS[1] exactly');
  assert.notStrictEqual(spokenQuips[0], ROUTE_QUIPS[0], 'must not speak the previous tab\'s quip (stale index)');
  assert.notStrictEqual(spokenQuips[0], ROUTE_QUIPS[2], 'must not speak an off-by-one neighbour\'s quip');
});

test('switching to tab 2 speaks exactly ROUTE_QUIPS[2]', () => {
  const spokenQuips: string[] = [];
  const mockSpeak = (text: string) => spokenQuips.push(text);

  let selectedIdx = 0;
  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return;
    selectedIdx = idx;
    mockSpeak(getRouteQuip(idx));
  };

  onSelectRoute(2);

  assert.strictEqual(spokenQuips.length, 1, 'exactly one quip fires');
  assert.strictEqual(spokenQuips[0], ROUTE_QUIPS[2], 'spoken text must equal ROUTE_QUIPS[2] exactly');
  assert.notStrictEqual(spokenQuips[0], ROUTE_QUIPS[1], 'must not speak an off-by-one neighbour\'s quip');
});

test('round-trip 0 → 1 → 0: each spoken text matches its respective tab', () => {
  const spoken: Array<{ idx: number; text: string }> = [];

  let selectedIdx = 0;
  const onSelectRoute = (idx: number) => {
    if (idx === selectedIdx) return;
    selectedIdx = idx;
    spoken.push({ idx, text: getRouteQuip(idx) });
  };

  onSelectRoute(1);
  onSelectRoute(0);

  assert.strictEqual(spoken.length, 2, 'one quip per switch');
  assert.strictEqual(spoken[0]!.text, ROUTE_QUIPS[spoken[0]!.idx], 'first switch spoke its own tab\'s quip');
  assert.strictEqual(spoken[0]!.text, ROUTE_QUIPS[1], 'switch to tab 1 spoke ROUTE_QUIPS[1]');
  assert.strictEqual(spoken[1]!.text, ROUTE_QUIPS[spoken[1]!.idx], 'return switch spoke its own tab\'s quip');
  assert.strictEqual(spoken[1]!.text, ROUTE_QUIPS[0], 'switch back to tab 0 spoke ROUTE_QUIPS[0]');
  assert.notStrictEqual(spoken[1]!.text, ROUTE_QUIPS[1], 'return to tab 0 must not replay the stale tab-1 quip');
});

// ─── 10. UI display contract: tab i shows routeAlternatives[i].durationSeconds ─

/**
 * Simulate what RouteAlternativesPicker renders: the displayed duration for tab i
 * is formatDuration(routes[i].durationSeconds). These tests confirm:
 *   - tab 0 always displays the smallest durationSeconds in the array
 *   - each tab displays the duration from its own route, not from another index
 */

function simulateTabDurations(routes: RageRoute[]): number[] {
  // Mirrors what RouteAlternativesPicker renders: routes.map((r, i) => r.durationSeconds)
  return routes.map((r) => r.durationSeconds);
}

test('tab 0 displays the smallest duration when alternatives are already sorted', () => {
  const routes: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
    makeRoute(900, 7500, 2),
  ] as unknown as RageRoute[];

  const displayed = simulateTabDurations(routes);
  const minDuration = Math.min(...displayed);

  assert.strictEqual(displayed[0], minDuration, 'tab 0 must always show the shortest duration');
});

test('tab 0 displays the smallest duration after fetchRouteAlternatives sorts out-of-order input', async () => {
  // API returns slowest first — fetchRouteAlternatives must sort before the UI sees them
  mockFetchImpl = mockOkResponse({
    routes: [
      makeRoute(900, 7500, 2), // slowest
      makeRoute(600, 5000, 0), // fastest
      makeRoute(720, 6000, 1), // medium
    ],
  });

  const routes = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  const displayed = simulateTabDurations(routes);
  const minDuration = Math.min(...displayed);

  assert.strictEqual(displayed[0], minDuration, 'tab 0 must show the shortest duration even when API order was wrong');
  assert.strictEqual(displayed[0], 600, 'tab 0 duration must be 600 s (the fastest)');
});

test('each tab displays its own route duration, not a neighbour\'s', () => {
  const routes: RageRoute[] = [
    makeRoute(600, 5000, 0),
    makeRoute(720, 6000, 1),
    makeRoute(900, 7500, 2),
  ] as unknown as RageRoute[];

  const displayed = simulateTabDurations(routes);

  assert.strictEqual(displayed[0], routes[0]!.durationSeconds, 'tab 0 shows route 0 duration');
  assert.strictEqual(displayed[1], routes[1]!.durationSeconds, 'tab 1 shows route 1 duration');
  assert.strictEqual(displayed[2], routes[2]!.durationSeconds, 'tab 2 shows route 2 duration');
});

test('tab 0 shows the shortest duration across all two-route permutations', () => {
  // Both orderings: [fast, slow] and [slow, fast]
  const permutations: [number, number][] = [
    [300, 800],
    [800, 300],
  ];

  for (const [a, b] of permutations) {
    // Simulate fetchRouteAlternatives sort (ascending by durationSeconds)
    const sorted = [makeRoute(a, 5000, 0), makeRoute(b, 6000, 1)]
      .sort((x, y) => x.durationSeconds - y.durationSeconds) as unknown as RageRoute[];

    const displayed = simulateTabDurations(sorted);
    const minDuration = Math.min(...displayed);

    assert.strictEqual(
      displayed[0],
      minDuration,
      `tab 0 must show the shortest duration for input [${a}, ${b}]`,
    );
  }
});

test('tab 0 duration is strictly less than or equal to all other tab durations', async () => {
  mockFetchImpl = mockOkResponse({
    routes: [
      makeRoute(750, 6500, 1),
      makeRoute(450, 4000, 0),
      makeRoute(1100, 9000, 2),
    ],
  });

  const routes = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  const displayed = simulateTabDurations(routes);

  for (let i = 1; i < displayed.length; i++) {
    assert.ok(
      displayed[0]! <= displayed[i]!,
      `tab 0 duration (${displayed[0]}) must be ≤ tab ${i} duration (${displayed[i]})`,
    );
  }
});

// ─── 9. Divergent base vs. traffic duration — the picker shows traffic time ───
//
// parseRawRoute converts durationInTrafficSeconds → durationSeconds on the
// parsed RageRoute, so the component always displays the traffic-adjusted
// time. These tests confirm the sort and the displayed value use the SAME
// traffic metric, preventing a "fast label on a slow route" mismatch.

test('tab 0 shows traffic-adjusted duration when base and traffic durations diverge', async () => {
  // Route A: short base but terrible in traffic (400 s base → 950 s traffic)
  // Route B: long base but great in traffic   (800 s base → 500 s traffic)
  // After sorting by traffic time, B is tab 0 — and its displayed time is 500 s.
  mockFetchImpl = async () =>
    new Response(
      JSON.stringify({
        routes: [
          {
            coords: [[37.7749, -122.4194], [37.78, -122.42]],
            distanceMeters: 5000,
            durationSeconds: 400,
            durationInTrafficSeconds: 950,
            summary: 'Route A (slow in traffic)',
            steps: [{ instruction: 'Go', distanceMeters: 500, lat: 37.7749, lon: -122.4194, maneuver: 'continue' }],
          },
          {
            coords: [[37.7749, -122.4194], [37.78, -122.42]],
            distanceMeters: 6000,
            durationSeconds: 800,
            durationInTrafficSeconds: 500,
            summary: 'Route B (fast in traffic)',
            steps: [{ instruction: 'Turn', distanceMeters: 600, lat: 37.7749, lon: -122.4194, maneuver: 'turn-left' }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const routes = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  const displayed = simulateTabDurations(routes);

  // Tab 0 must be Route B (traffic 500 s), not Route A (traffic 950 s).
  assert.strictEqual(displayed[0], 500,
    'tab 0 must display the traffic-adjusted duration of the fastest-in-traffic route');
  assert.strictEqual(displayed[1], 950,
    'tab 1 must display the traffic-adjusted duration of the slower-in-traffic route');
  // Tab 0 still shows the minimum displayed value despite Route A having a lower base.
  assert.strictEqual(displayed[0], Math.min(...displayed),
    'tab 0 must show the smallest displayed (traffic-adjusted) duration');
});

test('tab 0 never shows a base duration that is lower than the traffic-adjusted tab 0 duration', async () => {
  // This guards the specific failure mode the reviewer identified:
  // Route A has base 300 s (appears fastest by base) but traffic 900 s (actually slowest).
  // Route B has base 700 s but traffic 400 s (actually fastest).
  // A naive sort by base duration would put Route A at tab 0, showing 300 s —
  // but the driver would actually experience 900 s. The sort must use traffic time.
  mockFetchImpl = async () =>
    new Response(
      JSON.stringify({
        routes: [
          {
            coords: [[37.7749, -122.4194], [37.78, -122.42]],
            distanceMeters: 4000,
            durationSeconds: 300,
            durationInTrafficSeconds: 900,
            summary: 'Deceptively short base',
            steps: [{ instruction: 'Go', distanceMeters: 400, lat: 37.7749, lon: -122.4194, maneuver: 'continue' }],
          },
          {
            coords: [[37.7749, -122.4194], [37.78, -122.42]],
            distanceMeters: 7000,
            durationSeconds: 700,
            durationInTrafficSeconds: 400,
            summary: 'Fast in traffic',
            steps: [{ instruction: 'Turn', distanceMeters: 700, lat: 37.7749, lon: -122.4194, maneuver: 'turn-left' }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const routes = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  const displayed = simulateTabDurations(routes);

  // Tab 0 must be the route that is fastest in actual traffic (400 s), NOT
  // the route with the shortest base duration (300 s → 900 s in traffic).
  assert.strictEqual(displayed[0], 400,
    'tab 0 must show the fastest traffic-adjusted time, not the shortest base time');
  assert.notEqual(displayed[0], 300,
    'tab 0 must NOT show the deceptively-short base duration of the slow-in-traffic route');
});

test('displayed duration on each tab equals the traffic-adjusted durationSeconds of that route', async () => {
  // Three routes with distinct base and traffic values.
  mockFetchImpl = async () =>
    new Response(
      JSON.stringify({
        routes: [
          { coords: [[1, 1], [2, 2]], distanceMeters: 3000, durationSeconds: 200, durationInTrafficSeconds: 800, summary: 'C', steps: [{ instruction: 'Go', distanceMeters: 300, lat: 1, lon: 1, maneuver: 'continue' }] },
          { coords: [[1, 1], [2, 2]], distanceMeters: 4000, durationSeconds: 600, durationInTrafficSeconds: 450, summary: 'A', steps: [{ instruction: 'Go', distanceMeters: 400, lat: 1, lon: 1, maneuver: 'continue' }] },
          { coords: [[1, 1], [2, 2]], distanceMeters: 5000, durationSeconds: 900, durationInTrafficSeconds: 650, summary: 'B', steps: [{ instruction: 'Go', distanceMeters: 500, lat: 1, lon: 1, maneuver: 'continue' }] },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const routes = await fetchRouteAlternatives(
    { lat: 1, lon: 1 },
    { lat: 2, lon: 2 },
    1,
  );

  // After sorting by traffic: A(450) → B(650) → C(800)
  const displayed = simulateTabDurations(routes);

  assert.strictEqual(displayed[0], 450, 'tab 0 shows route A traffic-adjusted duration');
  assert.strictEqual(displayed[1], 650, 'tab 1 shows route B traffic-adjusted duration');
  assert.strictEqual(displayed[2], 800, 'tab 2 shows route C traffic-adjusted duration');

  // Each displayed value must equal the route object's own durationSeconds
  // (the field RouteAlternativesPicker renders directly).
  for (let i = 0; i < routes.length; i++) {
    assert.strictEqual(
      displayed[i],
      routes[i]!.durationSeconds,
      `tab ${i} displayed value must equal routes[${i}].durationSeconds`,
    );
  }
});

// ─── 11. Reroute sync: tab labels & selection stay valid when alternatives ────
//        reload mid-trip with a DIFFERENT count (task: reroute 3 → 2 routes)
//
// These tests exercise the PRODUCTION helpers map.tsx and
// RouteAlternativesPicker use: clampRouteIdx (applied via functional setState
// at every alternatives-reload site) and buildRouteTabs (the picker's
// presentation model). A source-binding test below confirms map.tsx actually
// routes every reload through the clamp.

test('reroute that shrinks alternatives from 3 to 2 clamps selectedRouteIdx to a valid slot', async () => {
  // Trip starts with 3 alternatives; driver has selected tab 2 (last one).
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(600, 5000, 0), makeRoute(720, 6000, 1), makeRoute(900, 7500, 2)],
  });
  let alternatives = await fetchRouteAlternatives({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }, 1);
  let selectedIdx = 2; // driver taps the last tab
  assert.strictEqual(alternatives.length, 3);

  // Mid-trip reroute: alternatives reload returns only TWO routes this time.
  // Mirrors the map.tsx reload site:
  //   { setRouteAlternatives(alts); setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length)); }
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(650, 5200, 0), makeRoute(880, 7000, 1)],
  });
  const alts = await fetchRouteAlternatives({ lat: 1.1, lon: 1.1 }, { lat: 2, lon: 2 }, 1);
  alternatives = alts;
  selectedIdx = clampRouteIdx(selectedIdx, alts.length);

  assert.strictEqual(alternatives.length, 2, 'reroute reduced the alternative count to 2');
  assert.strictEqual(selectedIdx, 1, 'stale index 2 must clamp to the last valid slot (1)');
  const selected = alternatives[selectedIdx];
  assert.ok(selected, 'selected route must exist — no undefined duration on the active tab');
  assert.strictEqual(selected!.durationSeconds, 880, 'active tab shows a real, current duration');
});

test('clampRouteIdx keeps in-range indices, clamps out-of-range, handles empty', () => {
  assert.strictEqual(clampRouteIdx(0, 3), 0);
  assert.strictEqual(clampRouteIdx(2, 3), 2, 'valid selection is untouched');
  assert.strictEqual(clampRouteIdx(2, 2), 1, '3→2 shrink clamps tab 2 to tab 1');
  assert.strictEqual(clampRouteIdx(2, 1), 0, 'shrink to a single route lands on tab 0');
  assert.strictEqual(clampRouteIdx(5, 0), 0, 'empty alternatives never yields a negative index');
  assert.strictEqual(clampRouteIdx(-1, 3), 0, 'negative index clamps up to 0');
});

test('map.tsx routes every alternatives reload through clampRouteIdx', () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
  const reloads = src.match(/setRouteAlternatives\(alts\)/g) ?? [];
  assert.ok(reloads.length >= 7, `expected at least 7 alternatives-reload sites, found ${reloads.length}`);
  // Two safe forms are accepted at a reload site:
  //  a) plain clamp:            setSelectedRouteIdx((i) => clampRouteIdx(i, alts.length))
  //  b) identity-follow w/ clamp fallback (traffic refresh keeps the driver's
  //     current route by identity, clamping only when it vanished):
  //     setSelectedRouteIdx((i) => (curIdx >= 0 ? curIdx : clampRouteIdx(i, alts.length)))
  // Both guarantee the selected index can never point past the end of the
  // replacement array. Count each setRouteAlternatives(alts) site as safe when
  // a clampRouteIdx(i, alts.length) call appears within 600 chars after it.
  let safe = 0;
  for (const m of src.matchAll(/setRouteAlternatives\(alts\)/g)) {
    const window = src.slice(m.index!, m.index! + 600);
    if (window.includes('clampRouteIdx(i, alts.length)')) safe++;
  }
  assert.strictEqual(
    safe,
    reloads.length,
    'every setRouteAlternatives(alts) reload site must keep selectedRouteIdx valid (clamp or identity-follow)',
  );
  assert.ok(src.includes("import { clampRouteIdx } from '@/lib/routeAltsSync'"), 'map.tsx must import the production clamp');
});

test('after a reroute, each rendered tab displays the durationSeconds of its own reloaded route', async () => {
  // Initial 3-route trip.
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(600, 5000, 0), makeRoute(720, 6000, 1), makeRoute(900, 7500, 2)],
  });
  await fetchRouteAlternatives({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }, 1);

  // Reroute reloads alternatives with NEW durations (and only 2 routes).
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(510, 4800, 0), makeRoute(795, 6600, 1)],
  });
  const rerouteAlts = await fetchRouteAlternatives({ lat: 1.1, lon: 1.1 }, { lat: 2, lon: 2 }, 1);

  // buildRouteTabs is exactly what RouteAlternativesPicker renders per card.
  const tabs = buildRouteTabs(rerouteAlts);
  assert.strictEqual(tabs.length, 2, 'stale third tab must not linger after the reload');
  assert.deepStrictEqual(
    tabs.map((t) => t.durationSeconds),
    [510, 795],
    'tabs must show the reloaded durations, not the pre-reroute set',
  );
  for (let i = 0; i < rerouteAlts.length; i++) {
    assert.strictEqual(
      tabs[i]!.durationSeconds,
      rerouteAlts[i]!.durationSeconds,
      `tab ${i} must display its own route's durationSeconds after the reroute`,
    );
    assert.strictEqual(
      tabs[i]!.time,
      formatDurationRef(rerouteAlts[i]!.durationSeconds),
      `tab ${i} rendered time string must be derived from its own route`,
    );
  }
  assert.strictEqual(tabs[0]!.label, 'FASTEST');
  assert.strictEqual(tabs[1]!.label, 'ALTERNATE');
});

// ─── 12. Traffic re-fetch: the FASTEST tab's DISPLAYED time updates immediately ─
//
// RouteAlternativesPicker renders `formatDuration(routes[i].durationSeconds)`
// directly from the routes prop, and map.tsx replaces the entire
// routeAlternatives array (generation-guarded setRouteAlternatives) after a
// re-fetch. These tests simulate that pipeline end-to-end: fetch → state
// update → displayed text, catching a stale ETA left on tab 0 after a
// mid-trip traffic re-fetch.

/** Mirrors what RouteAlternativesPicker renders for each tab's time badge. */
function displayedTabTimes(routes: RageRoute[]): string[] {
  return routes.map((r) => formatDuration(r.durationSeconds));
}

test('FASTEST tab displayed time updates after a re-fetch when the fastest route changes identity', async () => {
  // Initial fetch: Route A fastest (600 s → "10 min")
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(600, 5000, 0), makeRoute(900, 7500, 1)],
  });
  let routeAlternatives = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );
  assert.strictEqual(displayedTabTimes(routeAlternatives)[0], '10 min', 'initial FASTEST tab shows 10 min');

  // Traffic re-fetch: Route A degrades to 1200 s, Route B clears to 480 s.
  // Simulate the generation-guarded state replacement from map.tsx.
  const altsFetchGen = { current: 0 };
  const gen = ++altsFetchGen.current;
  mockFetchImpl = async () =>
    new Response(
      JSON.stringify({
        routes: [
          { ...makeRoute(0, 5000, 0), durationSeconds: 1100, durationInTrafficSeconds: 1200, summary: 'Route A' },
          { ...makeRoute(0, 7500, 1), durationSeconds: 450, durationInTrafficSeconds: 480, summary: 'Route B' },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  const fresh = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );
  if (fresh.length > 1 && gen === altsFetchGen.current) routeAlternatives = fresh; // map.tsx pattern

  const displayed = displayedTabTimes(routeAlternatives);
  assert.strictEqual(displayed[0], '8 min', 'FASTEST tab must show the NEW fastest route time (480 s → 8 min)');
  assert.strictEqual(displayed[0], formatDuration(routeAlternatives[0]!.durationSeconds),
    'displayed tab-0 text derives from the new alternatives array, not a cached copy');
  assert.strictEqual(routeAlternatives[0]!.summary, 'Route B', 'the new fastest route (identity change) sits at tab 0');
  assert.notEqual(displayed[0], '10 min', 'stale pre-refetch ETA must not remain on the FASTEST tab');
});

test('FASTEST tab displayed time updates after a re-fetch when the same route stays fastest with a new time', async () => {
  // Initial fetch: Route A fastest at 600 s ("10 min")
  mockFetchImpl = mockOkResponse({
    routes: [
      { ...makeRoute(0, 5000, 0), durationSeconds: 550, durationInTrafficSeconds: 600, summary: 'Route A' },
      { ...makeRoute(0, 7500, 1), durationSeconds: 850, durationInTrafficSeconds: 900, summary: 'Route B' },
    ],
  });
  let routeAlternatives = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );
  assert.strictEqual(routeAlternatives[0]!.summary, 'Route A');
  assert.strictEqual(displayedTabTimes(routeAlternatives)[0], '10 min');

  // Re-fetch: Route A is STILL fastest, but traffic bumps it to 780 s ("13 min").
  mockFetchImpl = mockOkResponse({
    routes: [
      { ...makeRoute(0, 5000, 0), durationSeconds: 700, durationInTrafficSeconds: 780, summary: 'Route A' },
      { ...makeRoute(0, 7500, 1), durationSeconds: 850, durationInTrafficSeconds: 900, summary: 'Route B' },
    ],
  });
  const fresh = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );
  if (fresh.length > 1) routeAlternatives = fresh;

  const displayed = displayedTabTimes(routeAlternatives);
  assert.strictEqual(routeAlternatives[0]!.summary, 'Route A', 'same route remains at tab 0');
  assert.strictEqual(displayed[0], '13 min', 'FASTEST tab must show the UPDATED time for the same route');
  assert.notEqual(displayed[0], '10 min', 'stale ETA must not survive the re-fetch even when identity is unchanged');
});

test('a stale (superseded-generation) re-fetch result must NOT overwrite the displayed FASTEST time', async () => {
  // Guards the map.tsx generation check: an older in-flight fetch resolving
  // late must not clobber the alternatives a newer fetch already installed.
  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(600, 5000, 0), makeRoute(900, 7500, 1)],
  });
  let routeAlternatives = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );

  const altsFetchGen = { current: 0 };
  const staleGen = ++altsFetchGen.current;
  // A newer fetch starts before the stale one resolves — bumps the generation.
  ++altsFetchGen.current;

  mockFetchImpl = mockOkResponse({
    routes: [makeRoute(120, 1000, 0), makeRoute(240, 2000, 1)], // stale, wildly different data
  });
  const stale = await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  );
  if (stale.length > 1 && staleGen === altsFetchGen.current) routeAlternatives = stale; // must NOT apply

  assert.strictEqual(displayedTabTimes(routeAlternatives)[0], '10 min',
    'superseded fetch must not change the FASTEST tab display');
});

// ─── 12. Source-bound: the REAL traffic-refresh path installs fresh alternatives ─
//
// The pure tests above prove the display derives from routeAlternatives; these
// tests prove map.tsx's live ETA-refresh effect actually replaces that state
// after a traffic re-fetch. They read the production source, so they fail if
// the refresh path ever stops calling setRouteAlternatives — the exact stale
// FASTEST-tab regression this task guards against.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAP_SRC_607 = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

/** The body of the live-traffic `refresh` callback in map.tsx. */
function etaRefreshBlock(): string {
  const anchor = MAP_SRC_607.indexOf('const refresh = async () =>');
  assert.ok(anchor !== -1, 'map.tsx must define the live-traffic `refresh` callback');
  // The effect closes by installing the interval right after the callback.
  const end = MAP_SRC_607.indexOf('setInterval(refresh', anchor);
  assert.ok(end !== -1, 'the refresh callback must be scheduled with setInterval(refresh, ...)');
  return MAP_SRC_607.slice(anchor, end);
}

test('traffic-refresh path installs the freshly fetched alternatives into routeAlternatives state', () => {
  const block = etaRefreshBlock();
  assert.ok(
    block.includes('setRouteAlternatives(alts)'),
    'the ETA refresh must call setRouteAlternatives(alts) so the FASTEST tab re-renders with the new times',
  );
});

test('traffic-refresh alternatives install is generation-guarded against fresher fetches', () => {
  const block = etaRefreshBlock();
  // Generation captured BEFORE the fetch…
  const capture = block.indexOf('const _etaAltGen = altsFetchGenRef.current');
  assert.ok(capture !== -1, 'refresh must capture altsFetchGenRef.current before fetching alternatives');
  const fetchIdx = block.indexOf('fetchRouteAlternatives(', capture);
  assert.ok(fetchIdx !== -1, 'fetchRouteAlternatives must run after the generation capture');
  // …and compared before installing, so a stale refresh result can never
  // clobber alternatives installed by a newer destination/reroute fetch.
  const guardRe = /alts\.length > 1 && _etaAltGen === altsFetchGenRef\.current/;
  assert.ok(guardRe.test(block), 'setRouteAlternatives(alts) must be gated on _etaAltGen === altsFetchGenRef.current');
});

test('traffic-refresh never bumps the alternatives generation (must not invalidate fresher fetches)', () => {
  const block = etaRefreshBlock();
  assert.ok(
    !/\+\+\s*altsFetchGenRef\.current|altsFetchGenRef\.current\s*\+\+/.test(block),
    'the passive ETA refresh must not increment altsFetchGenRef — it yields to explicit route fetches',
  );
});

test('traffic-refresh keeps the driver on their current route by identity after the array is replaced', () => {
  const block = etaRefreshBlock();
  const installIdx = block.indexOf('setRouteAlternatives(alts)');
  const followIdx = block.indexOf('alts.findIndex((a) => a.summary && a.summary === current?.summary)', installIdx);
  assert.ok(
    followIdx !== -1,
    'after installing fresh alternatives, selectedRouteIdx must follow the current route by summary identity',
  );
  // Identity-follow with a clamp fallback: when the current route is present
  // in the fresh array, selection re-points to curIdx; when it vanished, the
  // stale index is clamped so it can never point past the end of the array.
  const tail = block.slice(installIdx, followIdx + 600);
  assert.ok(
    tail.includes('curIdx >= 0 ? curIdx : clampRouteIdx(i, alts.length)'),
    'selection must follow curIdx when found, and clamp the stale index when the current route vanished',
  );
});

test('traffic-refresh install happens after the staleness guards (cancelled / rerouteLock / destination swap)', () => {
  const block = etaRefreshBlock();
  const guard = block.lastIndexOf(
    'if (cancelled || rerouteLockRef.current || destinationRef.current !== dest) return;',
  );
  const install = block.indexOf('setRouteAlternatives(alts)');
  assert.ok(guard !== -1 && install !== -1 && guard < install,
    'fresh alternatives must only be installed after the world-changed guards pass');
});

// ─── 10. Mid-trip traffic re-fetch: driver's route demoted from fastest ───────
//
// These tests exercise the PRODUCTION decision logic in lib/fasterRoute.ts —
// the exact module the ETA refresh tick in app/map.tsx calls when a traffic
// re-fetch shows the driver's current route is no longer fastest. The app
// reacts by surfacing a switch offer and speaking a deterministic warning;
// silence is the failure mode this section guards against. Source-level
// wiring tests below confirm map.tsx actually consumes these helpers.

function makeNamedRoute(summary: string, durationSeconds: number): RageRoute {
  return { ...makeRoute(durationSeconds, 5000, 0), summary } as unknown as RageRoute;
}

test('re-fetch demoting the current route from fastest produces an offer for the new fastest route', () => {
  // Driver picked Route A (was fastest). Traffic re-fetch: A is now 1200 s,
  // Route B cleared up to 500 s — B is the new fastest.
  const alts = [makeNamedRoute('Route B', 500), makeNamedRoute('Route A', 1200)];

  const offer = evaluateFasterRoute(alts, 'Route A', 1200, new Set());

  assert.ok(offer, 'an offer must be produced when the current route is no longer fastest');
  assert.strictEqual(offer!.route.summary, 'Route B', 'offer must be the new fastest route');
  assert.strictEqual(offer!.savedMin, Math.round(700 / 60), 'savedMin must reflect the traffic delta');
});

test('the spoken warning names the faster route and the minutes saved', () => {
  const alts = [makeNamedRoute('Route B', 500), makeNamedRoute('Route A', 1200)];
  const offer = evaluateFasterRoute(alts, 'Route A', 1200, new Set());
  assert.ok(offer);

  const prompt = fasterRoutePrompt(offer!);
  assert.ok(prompt.includes('Route B'), 'prompt must name the faster route');
  assert.ok(prompt.includes('faster'), 'prompt must say the route is faster');
  assert.ok(prompt.includes(String(offer!.savedMin)), 'prompt must state minutes saved');
});

test('singular/plural minutes in the spoken warning', () => {
  const one = fasterRoutePrompt({ route: makeNamedRoute('Route B', 480), savedMin: 1 });
  assert.ok(one.includes('1 minute ') && !one.includes('1 minutes'), 'one minute must be singular');
  const many = fasterRoutePrompt({ route: makeNamedRoute('Route B', 480), savedMin: 5 });
  assert.ok(many.includes('5 minutes'), 'five minutes must be plural');
});

test('no offer when the current route is still fastest after re-fetch', () => {
  const alts = [makeNamedRoute('Route A', 600), makeNamedRoute('Route B', 900)];
  const offer = evaluateFasterRoute(alts, 'Route A', 600, new Set());
  assert.strictEqual(offer, null, 'no offer when driver is already on the fastest route');
});

test('no offer when the alternative saves less than the 2-minute threshold', () => {
  // B is faster, but only by 90 s — below FASTER_ROUTE_MIN_SAVING_SECONDS.
  const alts = [makeNamedRoute('Route B', 510), makeNamedRoute('Route A', 600)];
  const offer = evaluateFasterRoute(alts, 'Route A', 600, new Set());
  assert.strictEqual(offer, null, 'sub-threshold savings must not nag the driver');
  assert.strictEqual(FASTER_ROUTE_MIN_SAVING_SECONDS, 120, 'offer threshold is 2 minutes');
});

test('an alternative saving exactly the threshold IS offered (boundary)', () => {
  const alts = [makeNamedRoute('Route B', 480), makeNamedRoute('Route A', 600)];
  const offer = evaluateFasterRoute(alts, 'Route A', 600, new Set());
  assert.ok(offer, 'saving exactly 120 s must produce an offer');
  assert.strictEqual(offer!.savedMin, 2);
});

test('a previously declined alternative is never re-offered on a later re-fetch', () => {
  const alts = [makeNamedRoute('Route B', 400), makeNamedRoute('Route A', 1200)];
  const offer = evaluateFasterRoute(alts, 'Route A', 1200, new Set(['Route B']));
  assert.strictEqual(offer, null, 'declined route must not be offered again');
});

test('a second faster route can still be offered after the first was declined', () => {
  const alts = [
    makeNamedRoute('Route B', 400), // declined earlier
    makeNamedRoute('Route C', 700), // still 500 s faster than current
    makeNamedRoute('Route A', 1200),
  ];
  const offer = evaluateFasterRoute(alts, 'Route A', 1200, new Set(['Route B']));
  assert.ok(offer, 'a different faster route must still be offered');
  assert.strictEqual(offer!.route.summary, 'Route C', 'the non-declined faster route wins');
});

test('alternatives without a summary are never offered (cannot be named or de-duplicated)', () => {
  const nameless = { ...makeRoute(300, 4000, 0), summary: undefined } as unknown as RageRoute;
  const offer = evaluateFasterRoute([nameless, makeNamedRoute('Route A', 1200)], 'Route A', 1200, new Set());
  assert.strictEqual(offer, null, 'a summary-less route cannot be offered');
});

test('driver on the FASTEST tab is switched automatically when their route is demoted', () => {
  assert.strictEqual(shouldAutoSwitchFasterRoute(0), true, 'FASTEST tab (idx 0) means auto-switch');
});

test('driver who deliberately picked NO TOLLS or HWY FREE gets a prompt, never a silent override', () => {
  assert.strictEqual(shouldAutoSwitchFasterRoute(1), false, 'NO TOLLS driver keeps their choice');
  assert.strictEqual(shouldAutoSwitchFasterRoute(2), false, 'HWY FREE driver keeps their choice');
});

test('the auto-switch spoken line names the new route and the minutes saved', () => {
  const line = fasterRouteAutoSwitchPrompt({ route: makeNamedRoute('Route B', 500), savedMin: 12 });
  assert.ok(line.includes('Route B'), 'auto-switch line names the route');
  assert.ok(line.includes('12 minutes'), 'auto-switch line states minutes saved');
  assert.ok(line.toLowerCase().includes('switching'), 'auto-switch line announces the switch');
  const one = fasterRouteAutoSwitchPrompt({ route: makeNamedRoute('Route B', 500), savedMin: 1 });
  assert.ok(one.includes('1 minute.') || one.includes('1 minute '), 'singular minute');
});

test('end-to-end: traffic re-fetch demotes route A → FASTEST driver is auto-installed on route B', () => {
  // Simulates one refresh tick using ONLY the production helpers map.tsx calls:
  // evaluateFasterRoute → shouldAutoSwitchFasterRoute → fasterRouteSwitchState.
  const spoken: string[] = [];
  let activeRoute: RageRoute = makeNamedRoute('Route A', 600); // was fastest at trip start
  let remainingSeconds = 600;
  let remainingMeters = activeRoute.distanceMeters;
  let nextStepIdx = 4;
  const selectedRouteIdx = 0; // driver picked FASTEST
  const declined = new Set<string>();

  // Mid-trip re-fetch: A ballooned to 1200 s, B cleared to 500 s.
  const freshCurrentDuration = 1200;
  const alts = [makeNamedRoute('Route B', 500), makeNamedRoute('Route A', 1200)];

  const offer = evaluateFasterRoute(alts, activeRoute.summary, freshCurrentDuration, declined);
  assert.ok(offer, 'the tick must detect the demotion');
  assert.ok(shouldAutoSwitchFasterRoute(selectedRouteIdx), 'FASTEST driver qualifies for auto-switch');

  // Install — exactly what installFasterRoute in map.tsx applies.
  declined.add(offer!.route.summary ?? '');
  activeRoute = offer!.route;
  const state = fasterRouteSwitchState(offer!.route);
  remainingSeconds = state.remainingSeconds;
  remainingMeters = state.remainingMeters;
  nextStepIdx = state.nextStepIdx;
  spoken.push(fasterRouteAutoSwitchPrompt(offer!));

  assert.strictEqual(activeRoute.summary, 'Route B', 'active route must switch to the new fastest');
  assert.strictEqual(remainingSeconds, 500, 'ETA re-anchored to the new route');
  assert.strictEqual(remainingMeters, activeRoute.distanceMeters, 'distance re-anchored');
  assert.strictEqual(nextStepIdx, 0, 'step index reset');
  assert.strictEqual(spoken.length, 1, 'the switch is announced — never silent');

  // Next tick: driver now ON Route B, and B is fastest — no ping-pong.
  const nextOffer = evaluateFasterRoute(alts, activeRoute.summary, 500, declined);
  assert.strictEqual(nextOffer, null, 'no repeat offer after the switch');
});

test('auto-switch re-points selectedRouteIdx at the installed route — tabs stay in sync with the navigated route', () => {
  // Refresh tick: alternatives were installed identity-following the OLD
  // route (A demoted to index 1 → selectedRouteIdx = 1), then the auto-switch
  // installs Route B (index 0). Selection must follow the INSTALLED route or
  // the HUD navigates B while the tab highlights A, and later refreshes treat
  // the driver as being on a non-fastest tab.
  const alts = [makeNamedRoute('Route B', 500), makeNamedRoute('Route A', 1200)];
  let selectedRouteIdx = 1; // identity-followed the old route A after install

  const offer = evaluateFasterRoute(alts, 'Route A', 1200, new Set<string>());
  assert.ok(offer, 'demotion detected');
  assert.strictEqual(offer!.route.summary, 'Route B');

  // Mirrors installFasterRoute in map.tsx: locate the installed route in the
  // current alternatives and re-point selection (clamp fallback if missing).
  const altIdx = alts.findIndex((a) => a.summary && a.summary === offer!.route.summary);
  selectedRouteIdx = altIdx >= 0 ? altIdx : clampRouteIdx(selectedRouteIdx, alts.length);

  assert.strictEqual(selectedRouteIdx, 0, 'selection must point at the installed (fastest) route');
  assert.ok(shouldAutoSwitchFasterRoute(selectedRouteIdx), 'next refresh still sees a FASTEST-tab driver');

  // If the installed route were somehow absent, selection must still be valid.
  const missingIdx = [makeNamedRoute('Route C', 700)].findIndex((a) => a.summary === offer!.route.summary);
  const fallback = missingIdx >= 0 ? missingIdx : clampRouteIdx(5, 1);
  assert.strictEqual(fallback, 0, 'clamp fallback keeps the index in range');
});

test('baseline comes from the active route WITHIN the refreshed alternatives, not the single-route refresh', () => {
  // Real request semantics (#608 review): the single-route refresh returns
  // Google's traffic-optimal route — after a demotion that is the NEW fastest
  // route (B, 500 s), NOT the driver's current route A (now 1200 s). Comparing
  // against 500 would find no saving and never switch. The evaluation must
  // locate route A inside the alternatives and use ITS fresh duration.
  const alts = [makeNamedRoute('Route B', 500), makeNamedRoute('Route A', 1200)];
  const freshSingleRouteDuration = 500; // the traffic-optimal (B) duration

  const offer = evaluateFasterRoute(alts, 'Route A', freshSingleRouteDuration, new Set());

  assert.ok(offer, 'demotion must be detected even though the single-route refresh already returned the new fastest');
  assert.strictEqual(offer!.route.summary, 'Route B');
  assert.strictEqual(offer!.savedMin, Math.round(700 / 60), 'saving measured against active route A (1200 s), not the refresh (500 s)');
});

test('falls back to the single-route refresh duration when the active route is missing from alternatives', () => {
  // Active route no longer among alternatives (e.g. closed road) — the
  // fallback duration is the only fresh measurement of the current path.
  const alts = [makeNamedRoute('Route B', 500), makeNamedRoute('Route C', 900)];
  const offer = evaluateFasterRoute(alts, 'Route A', 1000, new Set());
  assert.ok(offer, 'fallback baseline must still allow an offer');
  assert.strictEqual(offer!.route.summary, 'Route B');
  assert.strictEqual(offer!.savedMin, Math.round(500 / 60));
});

test('integration: two-request refresh sequence auto-installs the new fastest route for a FASTEST driver', async () => {
  // Mocks the ACTUAL request sequence of the ETA refresh tick in map.tsx:
  //   1. fetchRoute (single, no alternatives) → returns new fastest B (500 s)
  //   2. fetchRouteAlternatives → [B 500 s, A 1200 s] (sorted fastest-first)
  // Driver is on A with the FASTEST tab selected → must end up installed on B.
  const rawRoute = (summary: string, trafficSeconds: number) => ({
    coords: [[37.7749, -122.4194], [37.78, -122.42]],
    distanceMeters: 5000,
    durationSeconds: trafficSeconds - 50,
    durationInTrafficSeconds: trafficSeconds,
    summary,
    steps: [{ instruction: 'Go', distanceMeters: 500, lat: 37.7749, lon: -122.4194, maneuver: 'continue' }],
  });
  mockFetchImpl = async (_url, init) => {
    const body = JSON.parse(init?.body as string) as { alternatives?: boolean };
    const payload = body.alternatives
      ? { routes: [rawRoute('Route A', 1200), rawRoute('Route B', 500)] } // API order irrelevant; lib sorts
      : rawRoute('Route B', 500); // traffic-optimal single route = the NEW fastest
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  // Trip state: driver on Route A (was fastest at trip start), FASTEST tab.
  let activeRoute: RageRoute = makeNamedRoute('Route A', 600);
  let remainingSeconds = 600;
  let nextStepIdx = 3;
  const selectedRouteIdx = 0;
  const declined = new Set<string>();
  const spoken: string[] = [];

  // — the refresh tick, using the same lib calls and helpers as map.tsx —
  const fresh = await fetchRoute({ lat: 37.7749, lon: -122.4194 }, { lat: 37.85, lon: -122.45 }, 1);
  remainingSeconds = fresh.durationSeconds;
  const alts = await fetchRouteAlternatives({ lat: 37.7749, lon: -122.4194 }, { lat: 37.85, lon: -122.45 }, 1);
  const offer = evaluateFasterRoute(alts, activeRoute.summary, fresh.durationSeconds, declined);

  assert.ok(offer, 'the two-request sequence must detect that route A was demoted');
  assert.strictEqual(offer!.route.summary, 'Route B');

  assert.ok(shouldAutoSwitchFasterRoute(selectedRouteIdx));
  declined.add(offer!.route.summary ?? '');
  activeRoute = offer!.route;
  const state = fasterRouteSwitchState(offer!.route);
  remainingSeconds = state.remainingSeconds;
  nextStepIdx = state.nextStepIdx;
  spoken.push(fasterRouteAutoSwitchPrompt(offer!));

  assert.strictEqual(activeRoute.summary, 'Route B', 'driver must end up on the new fastest route');
  assert.strictEqual(remainingSeconds, 500, 'ETA re-anchored to route B');
  assert.strictEqual(nextStepIdx, 0);
  assert.strictEqual(spoken.length, 1, 'the auto-switch is announced');
});

test('accepting the offer re-anchors ETA, distance, and step index to the new route', () => {
  // fasterRouteSwitchState is what acceptFasterRoute in map.tsx applies.
  const fasterRoute = makeNamedRoute('Route B', 500);
  const state = fasterRouteSwitchState(fasterRoute);
  assert.strictEqual(state.remainingSeconds, 500, 'ETA must re-anchor to the new route');
  assert.strictEqual(state.remainingMeters, fasterRoute.distanceMeters, 'distance must re-anchor');
  assert.strictEqual(state.nextStepIdx, 0, 'step index must reset for the new route');
});

// ─── 11. Source-level wiring: map.tsx refresh tick consumes the helpers ───────
//
// Guards against the decision logic being tested here while map.tsx silently
// stops calling it. Reads app/map.tsx source and asserts the ETA refresh tick
// fetches alternatives, evaluates them, surfaces the offer, and speaks the
// deterministic prompt; and that acceptFasterRoute installs the switch state.
// (readFileSync/join already imported by the section-12 source-bound tests above.)

const MAP_SRC = MAP_SRC_619;

test('map.tsx imports the faster-route helpers from lib/fasterRoute', () => {
  assert.match(
    MAP_SRC,
    /import\s*\{[^}]*evaluateFasterRoute[^}]*\}\s*from\s*'@\/lib\/fasterRoute'/,
    'map.tsx must import evaluateFasterRoute from @/lib/fasterRoute',
  );
  assert.ok(MAP_SRC.includes('fasterRoutePrompt'), 'map.tsx must use fasterRoutePrompt');
  assert.ok(MAP_SRC.includes('fasterRouteSwitchState'), 'map.tsx must use fasterRouteSwitchState');
});

test('the ETA refresh tick evaluates alternatives and reacts — auto-switch on FASTEST, prompt otherwise', () => {
  // Locate the faster-route hunt inside the refresh tick.
  const huntIdx = MAP_SRC.indexOf('evaluateFasterRoute(');
  assert.ok(huntIdx !== -1, 'refresh tick must call evaluateFasterRoute');
  const window = MAP_SRC.slice(huntIdx, huntIdx + 1400);
  // Automatic path: driver on the FASTEST tab gets switched, not just nagged.
  assert.ok(
    window.includes('shouldAutoSwitchFasterRoute(preRefreshIdx)'),
    'the tick must decide auto-switch from the PRE-refresh selection — the ref still holds the pre-render index when this runs',
  );
  assert.ok(
    MAP_SRC.includes('const preRefreshIdx = selectedRouteIdxRef.current;'),
    'the pre-refresh selection must be captured from the ref before eligibility is decided',
  );
  assert.ok(
    window.includes('installFasterRouteRef.current(offer, fasterRouteAutoSwitchPrompt(offer))'),
    'on FASTEST the tick must install the new fastest route automatically with the spoken auto-switch line',
  );
  // After an auto-switch the tab selection must be reconciled to the route
  // that was just installed — otherwise the HUD highlights the demoted route
  // while the driver is navigating the new fastest one.
  assert.ok(
    window.includes('alts.findIndex((a) => a.summary && a.summary === offer.route.summary)'),
    'the auto-switch path must locate the installed route inside the refreshed alternatives',
  );
  const reconcileIdx = window.indexOf('const installedIdx');
  assert.ok(reconcileIdx !== -1, 'auto-switch must compute installedIdx');
  assert.ok(
    window.slice(reconcileIdx).includes('if (installedIdx >= 0) setSelectedRouteIdx(installedIdx)'),
    'the tab selection must follow the installed route after an auto-switch',
  );
  // Consent path: a deliberate NO TOLLS / HWY FREE choice is never overridden silently.
  assert.ok(window.includes('setFasterOffer(offer)'), 'non-FASTEST drivers must get the switch banner');
  assert.ok(window.includes('speak(fasterRoutePrompt(offer)'), 'the offer must be spoken via fasterRoutePrompt — silence is the bug');
  // The hunt runs on alternatives fetched mid-trip, not the trip-start set.
  const before = MAP_SRC.slice(Math.max(0, huntIdx - 2500), huntIdx);
  assert.ok(before.includes('fetchRouteAlternatives('), 'the hunt must consume a fresh fetchRouteAlternatives result');
  assert.ok(window.includes('fasterDeclinedRef.current'), 'declined summaries must feed the evaluation');
});

test('installFasterRoute installs the route with a full reroute-style state reset', () => {
  const idx = MAP_SRC.indexOf('const installFasterRoute = useCallback(');
  assert.ok(idx !== -1, 'map.tsx must define the shared installFasterRoute callback');
  const window = MAP_SRC.slice(idx, idx + 1200);
  assert.ok(window.includes('setRoute(offer.route)'), 'the new route must actually be installed');
  assert.ok(window.includes('fasterRouteSwitchState(offer.route)'), 'switch state must come from the production helper');
  assert.ok(window.includes('stepPreviewFiredRef.current = new Set()'), 'callout state must reset like a reroute');
  // The refresh tick reaches it through the live ref.
  assert.ok(MAP_SRC.includes('installFasterRouteRef.current = installFasterRoute'), 'the tick-facing ref must track the callback');
});

test('fasterRouteSelectedIdx locates the installed route in the alternatives (fallback 0)', () => {
  const alts = [
    { ...makeRoute(500, 4000, 0), summary: 'New Fastest' },
    { ...makeRoute(700, 6000, 1), summary: 'Old Route' },
    { ...makeRoute(900, 7500, 2), summary: 'Scenic' },
  ] as unknown as RageRoute[];
  assert.strictEqual(fasterRouteSelectedIdx(alts, alts[0]!), 0);
  assert.strictEqual(fasterRouteSelectedIdx(alts, alts[1]!), 1);
  assert.strictEqual(fasterRouteSelectedIdx(alts, alts[2]!), 2);
  // Route not present (e.g. alternatives replaced by a racing fetch) → tab 0,
  // the FASTEST slot — the installed route IS the new fastest.
  const foreign = { ...makeRoute(450, 3800, 0), summary: 'Ghost' } as unknown as RageRoute;
  assert.strictEqual(fasterRouteSelectedIdx(alts, foreign), 0);
  assert.strictEqual(fasterRouteSelectedIdx([], foreign), 0, 'empty alternatives never yields -1');
});

test('installFasterRoute selects the installed route tab atomically (state + same-tick ref sync)', () => {
  // Guards the ordering bug where the refresh tick first identity-follows the
  // OLD route (setSelectedRouteIdx(curIdx)) and then auto-installs the new
  // fastest: without re-selecting inside installFasterRoute, the tabs would
  // highlight the old route while nav/ETA/speech are for the new one, and the
  // stale selectedRouteIdxRef would flip later refreshes into consent-banner
  // behavior for a FASTEST-tab driver.
  const idx = MAP_SRC.indexOf('const installFasterRoute = useCallback(');
  assert.ok(idx !== -1);
  const window = MAP_SRC.slice(idx, idx + 1600);
  const setRouteAt = window.indexOf('setRoute(offer.route)');
  const selIdxAt = window.indexOf('fasterRouteSelectedIdx(routeAlternativesRef.current, offer.route)');
  assert.ok(setRouteAt !== -1 && selIdxAt !== -1 && selIdxAt > setRouteAt,
    'installFasterRoute must derive the new tab index from the production helper after installing the route');
  assert.ok(window.includes('setSelectedRouteIdx(newIdx)'), 'the selected tab must move to the installed route');
  assert.ok(window.includes('selectedRouteIdxRef.current = newIdx'),
    'the ref mirror must sync in the same tick so the rest of the refresh reads the new index');
});

test('acceptFasterRoute applies fasterRouteSwitchState (full re-anchor, no partial reset)', () => {
  const idx = MAP_SRC.indexOf('fasterRouteSwitchState(offer.route)');
  assert.ok(idx !== -1, 'acceptFasterRoute must derive switch state from fasterRouteSwitchState');
  const window = MAP_SRC.slice(idx, idx + 400);
  assert.ok(window.includes('setNextStepIdx(switchState.nextStepIdx)'), 'step index must reset');
  assert.ok(window.includes('setRemainingSeconds(switchState.remainingSeconds)'), 'ETA must re-anchor');
  assert.ok(window.includes('setRemainingMeters(switchState.remainingMeters)'), 'distance must re-anchor');
});

// ─── 12. Auto-switch + reordered alternatives: tab follows installed route ────
//
// Integration test for the ETA-refresh reconciliation: when a traffic re-fetch
// REORDERS the alternatives (the driver's route is demoted from index 0) and
// the FASTEST-tab driver is auto-switched, the selected index must land on the
// newly installed route — never linger on the demoted one.

test('auto-switch after reordered alternatives selects the installed route, not the demoted one', () => {
  // Trip start: driver is on FASTEST (idx 0), route "Main St".
  let selectedRouteIdx = 0;
  const selectedRouteIdxRef = { current: 0 };
  const currentSummary = 'Main St';

  // Traffic re-fetch: "Main St" is demoted to index 1; "Bypass" is now fastest.
  const alts = [
    makeNamedRoute('Bypass', 500),
    makeNamedRoute('Main St', 900),
    makeNamedRoute('Hill Rd', 1000),
  ];

  // Mirror the map.tsx refresh tick, in order:
  // 1. capture the PRE-refresh selection before touching state
  const preRefreshIdx = selectedRouteIdxRef.current;
  // 2. install alts + clamp + follow the current route by identity
  selectedRouteIdx = clampRouteIdx(selectedRouteIdx, alts.length);
  const curIdx = alts.findIndex((a) => a.summary && a.summary === currentSummary);
  if (curIdx >= 0) selectedRouteIdx = curIdx;
  assert.strictEqual(selectedRouteIdx, 1, 'identity-follow points the tab at the demoted route');

  // 3. evaluate the offer and decide eligibility from the PRE-refresh index
  const offer = evaluateFasterRoute(alts, currentSummary, 900, new Set<string>());
  assert.ok(offer, 'demotion with a 400 s saving must produce an offer');
  assert.strictEqual(offer!.route.summary, 'Bypass');
  assert.strictEqual(
    shouldAutoSwitchFasterRoute(preRefreshIdx),
    true,
    'eligibility must use the pre-refresh FASTEST selection, not the post-identity-follow index',
  );

  // 4. install + reconcile: tab must land on the installed route
  const installedIdx = alts.findIndex((a) => a.summary && a.summary === offer!.route.summary);
  assert.ok(installedIdx >= 0, 'installed route must exist in the refreshed alternatives');
  selectedRouteIdx = installedIdx;

  assert.strictEqual(selectedRouteIdx, 0, 'post-switch selection must point at the installed (new fastest) route');
  assert.strictEqual(alts[selectedRouteIdx]!.summary, 'Bypass', 'HUD tab and active navigation route agree');
});

test('non-FASTEST driver after reorder keeps their route selected and only gets the consent offer', () => {
  // Driver deliberately picked tab 1 (NO TOLLS) — route "Toll-Free Way".
  let selectedRouteIdx = 1;
  const selectedRouteIdxRef = { current: 1 };
  const currentSummary = 'Toll-Free Way';

  // Re-fetch reorders: their route moves to index 2.
  const alts = [
    makeNamedRoute('Expressway', 480),
    makeNamedRoute('Old Rd', 700),
    makeNamedRoute('Toll-Free Way', 950),
  ];

  const preRefreshIdx = selectedRouteIdxRef.current;
  selectedRouteIdx = clampRouteIdx(selectedRouteIdx, alts.length);
  const curIdx = alts.findIndex((a) => a.summary && a.summary === currentSummary);
  if (curIdx >= 0) selectedRouteIdx = curIdx;

  const offer = evaluateFasterRoute(alts, currentSummary, 950, new Set<string>());
  assert.ok(offer, 'a 470 s saving must produce an offer');
  assert.strictEqual(
    shouldAutoSwitchFasterRoute(preRefreshIdx),
    false,
    'deliberate non-FASTEST choice must never auto-switch',
  );

  // No install → selection stays on the driver's own (relocated) route.
  assert.strictEqual(selectedRouteIdx, 2, 'tab follows the driver route to its new index');
  assert.strictEqual(alts[selectedRouteIdx]!.summary, 'Toll-Free Way');
});

// ─── Auto-switch keeps selection + HUD aligned with the installed route ──────
//
// Regression guard for the refresh-transaction inconsistency: after a traffic
// re-fetch demotes the current route, the auto-switch (FASTEST driver) must
// leave `route` AND `selectedRouteIdx` pointing at the SAME (new) route, and
// the HUD ETA shown to a non-switched driver must be the fresh duration of the
// route they are actually ON — never the single-route traffic-optimal fetch.

test('integration: A@0 demoted to A@1/B@0 → auto-switch installs B AND selects index 0', () => {
  // Trip start: route A is fastest, driver on FASTEST tab (index 0).
  const routeA0 = makeRoute(600, 5000, 0); // "Route 0" = A
  let activeRoute: ReturnType<typeof makeRoute> = routeA0;
  let selectedIdx = 0;
  let alternatives: ReturnType<typeof makeRoute>[] = [routeA0, makeRoute(700, 6000, 1)];
  let remainingSeconds = 600;

  // Traffic re-fetch: B ("Route 1") is now fastest at index 0; A slipped to
  // index 1 with a worse fresh duration.
  const freshB = makeRoute(620, 6000, 1);
  const freshA = makeRoute(900, 5000, 0);
  const alts = [freshB, freshA];

  // ── mirror the map.tsx refresh transaction, in order ──
  // 1. install alternatives, clamp, then follow the current route by identity
  alternatives = alts;
  selectedIdx = clampRouteIdx(selectedIdx, alts.length);
  const curIdx = alts.findIndex((a) => a.summary && a.summary === activeRoute.summary);
  if (curIdx >= 0) {
    selectedIdx = curIdx;
    remainingSeconds = alts[curIdx]!.durationSeconds; // HUD from driver's OWN route
  }
  assert.strictEqual(selectedIdx, 1, 'identity-follow lands on A at its new slot');
  assert.strictEqual(remainingSeconds, 900, 'HUD shows the fresh duration of route A, not the traffic-optimal 620');

  // 2. evaluate the offer against the driver's fresh baseline
  const offer = evaluateFasterRoute(alts as unknown as RageRoute[], activeRoute.summary, 620, new Set());
  assert.ok(offer, 'demotion must produce a faster-route offer');
  assert.strictEqual(offer!.route.summary, 'Route 1', 'offer targets B');

  // 3. driver was on the FASTEST tab pre-refresh → auto-switch installs B and
  //    aligns the selection with the installed route's index in alternatives
  assert.strictEqual(shouldAutoSwitchFasterRoute(0), true);
  activeRoute = offer!.route as unknown as ReturnType<typeof makeRoute>;
  const offerIdx = alternatives.findIndex((a) => a.summary && a.summary === offer!.route.summary);
  selectedIdx = offerIdx >= 0 ? offerIdx : 0;

  assert.strictEqual(activeRoute.summary, 'Route 1', 'active route is B after auto-switch');
  assert.strictEqual(selectedIdx, 0, 'selected tab index is B\'s slot (0) — never left on the old route');
  assert.strictEqual(alternatives[selectedIdx]!.summary, activeRoute.summary, 'selection and active route agree');
});

test('map.tsx aligns selection and HUD with the installed route in the refresh transaction', () => {
  // installFasterRoute must re-point selectedRouteIdx at the offered route
  assert.ok(
    MAP_SRC.includes('const newIdx = fasterRouteSelectedIdx(routeAlternativesRef.current, offer.route)'),
    'installFasterRoute must locate the offered route inside the current alternatives',
  );
  assert.ok(
    MAP_SRC.includes('setSelectedRouteIdx(newIdx)'),
    'installFasterRoute must align selectedRouteIdx with the installed route',
  );
  // the refresh tick must correct the HUD from the identified current route
  assert.ok(
    MAP_SRC.includes('setRemainingSeconds(alts[curIdx].durationSeconds)'),
    'refresh must set the HUD ETA from the route the driver is ON, not the single-route fetch',
  );
});
