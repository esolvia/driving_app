/**
 * Tests for the route-tab loading spinner state.
 *
 * The spinner on a disabled tab is controlled by two independent flags:
 *   available        = i < routeAlternatives.length   (tab has data)
 *   loadingAlternatives                               (fetch in-flight)
 *   showSpinner      = !available && loadingAlternatives
 *
 * The `loadingAlternatives` flag is set to true immediately before
 * fetchRouteAlternatives is called, and cleared in .finally() so it
 * goes false whether the promise resolves or rejects.
 *
 * Covers:
 *  1. showSpinner truth table — all four (available × loading) combinations
 *  2. Spinner appears on every disabled tab while loading
 *  3. Spinner never appears on an available tab, even while loading
 *  4. Delayed resolve: spinner is true during the delay, false after
 *  5. Immediate resolve: spinner clears synchronously after promise settles
 *  6. Rejection: spinner clears via finally; disabled tabs stay disabled
 *  7. Three-tab scenario: partially loaded tabs show no spinner; unloaded ones do
 *  8. loadingAlternatives starts false and does not set itself
 *  9. setLoadingAlternatives(false) is called exactly once after resolve
 * 10. setLoadingAlternatives(false) is called exactly once after rejection
 * 11. Source-level: every fetchRouteAlternatives call site sets loading true before the call
 * 12. Source-level: every fetchRouteAlternatives call site clears loading in .finally()
 * 13. Source-level: voice-destination path (navigateVoiceDest) sets and clears loading
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchRouteAlternatives, type RageRoute } from '../lib/nav';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── fetch mock ───────────────────────────────────────────────────────────────

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;
let mockFetchImpl: FetchImpl | null = null;

(global as unknown as Record<string, unknown>).fetch = (
  url: string,
  init?: RequestInit,
): Promise<Response> => {
  if (!mockFetchImpl) throw new Error('fetch called but mockFetchImpl not set');
  return mockFetchImpl(url, init);
};

beforeEach(() => {
  mockFetchImpl = null;
});

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeRoute(durationSeconds: number, distanceMeters: number): RageRoute {
  return {
    coords: [[37.7749, -122.4194], [37.78, -122.42]],
    distanceMeters,
    durationSeconds,
    durationInTrafficSeconds: durationSeconds,
    summary: 'Test Route',
    steps: [
      {
        instruction: 'Head north',
        distanceMeters: 500,
        lat: 37.7749,
        lon: -122.4194,
        maneuver: 'depart',
      },
    ],
  } as unknown as RageRoute;
}

/**
 * The exact showSpinner predicate from RouteBottomSheet.tsx line 390:
 *   const available = i < routeAlternatives.length;
 *   const showSpinner = !available && loadingAlternatives;
 */
function computeShowSpinner(
  tabIndex: number,
  routeAlternatives: RageRoute[],
  loadingAlternatives: boolean,
): boolean {
  const available = tabIndex < routeAlternatives.length;
  return !available && loadingAlternatives;
}

/**
 * Simulates the map.tsx three-site pattern:
 *   setLoadingAlternatives(true)
 *   fetchRouteAlternatives(...).then(...).catch(() => {}).finally(() => setLoadingAlternatives(false))
 *
 * Returns a handle that lets the test await settlement and inspect state.
 */
function simulateFetchWithLoading(
  fetchPromise: Promise<RageRoute[]>,
): {
  isLoading: () => boolean;
  alternatives: () => RageRoute[];
  settled: Promise<void>;
} {
  let loading = true;
  let alts: RageRoute[] = [];

  const settled = fetchPromise
    .then((result) => {
      if (result.length > 1) alts = result;
    })
    .catch(() => {})
    .finally(() => {
      loading = false;
    });

  return {
    isLoading: () => loading,
    alternatives: () => alts,
    settled,
  };
}

// ─── 1. showSpinner truth table ───────────────────────────────────────────────

describe('showSpinner truth table', () => {
  test('false when tab is available and NOT loading', () => {
    const alts = [makeRoute(600, 5000)];
    assert.strictEqual(computeShowSpinner(0, alts, false), false);
  });

  test('false when tab is available AND loading (available tabs never spin)', () => {
    const alts = [makeRoute(600, 5000)];
    assert.strictEqual(computeShowSpinner(0, alts, true), false);
  });

  test('false when tab is NOT available and NOT loading', () => {
    const alts: RageRoute[] = [];
    assert.strictEqual(computeShowSpinner(0, alts, false), false);
  });

  test('true when tab is NOT available AND loading (the spinner case)', () => {
    const alts: RageRoute[] = [];
    assert.strictEqual(computeShowSpinner(0, alts, true), true);
  });
});

// ─── 2. Spinner appears on every disabled tab while loading ───────────────────

describe('spinner on disabled tabs while loading', () => {
  test('all three tabs spin when no alternatives are loaded yet', () => {
    const alts: RageRoute[] = [];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(
        computeShowSpinner(i, alts, true),
        true,
        `tab ${i} should show spinner when alts=[] and loading=true`,
      );
    }
  });

  test('tabs 1 and 2 spin when only the first alternative is loaded', () => {
    const alts = [makeRoute(600, 5000)];
    assert.strictEqual(computeShowSpinner(0, alts, true), false, 'tab 0 available — no spinner');
    assert.strictEqual(computeShowSpinner(1, alts, true), true,  'tab 1 disabled — spinner');
    assert.strictEqual(computeShowSpinner(2, alts, true), true,  'tab 2 disabled — spinner');
  });

  test('only tab 2 spins when two alternatives are loaded', () => {
    const alts = [makeRoute(600, 5000), makeRoute(720, 6000)];
    assert.strictEqual(computeShowSpinner(0, alts, true), false, 'tab 0 available — no spinner');
    assert.strictEqual(computeShowSpinner(1, alts, true), false, 'tab 1 available — no spinner');
    assert.strictEqual(computeShowSpinner(2, alts, true), true,  'tab 2 disabled — spinner');
  });

  test('no spinner on any tab when all three alternatives are loaded', () => {
    const alts = [makeRoute(600, 5000), makeRoute(720, 6000), makeRoute(900, 7500)];
    for (let i = 0; i < 3; i++) {
      assert.strictEqual(
        computeShowSpinner(i, alts, true),
        false,
        `tab ${i} available — should not spin even if loadingAlternatives is still true`,
      );
    }
  });
});

// ─── 3. Spinner never appears on an available tab ────────────────────────────

describe('spinner never shows on an available tab', () => {
  test('loading=true does not cause spinner on tab 0 when tab 0 has data', () => {
    const alts = [makeRoute(600, 5000)];
    assert.strictEqual(computeShowSpinner(0, alts, true), false);
  });

  test('loading=true does not cause spinner on tab 1 when tab 1 has data', () => {
    const alts = [makeRoute(600, 5000), makeRoute(720, 6000)];
    assert.strictEqual(computeShowSpinner(1, alts, true), false);
  });

  test('loading=true does not cause spinner on tab 2 when all alts loaded', () => {
    const alts = [makeRoute(600, 5000), makeRoute(720, 6000), makeRoute(900, 7500)];
    assert.strictEqual(computeShowSpinner(2, alts, true), false);
  });
});

// ─── 4. Delayed resolve: spinner true during delay, false after ───────────────

test('spinner is true while fetchRouteAlternatives is in-flight', async () => {
  let resolveAlts!: (alts: RageRoute[]) => void;
  const deferred = new Promise<RageRoute[]>((res) => { resolveAlts = res; });

  // We don't actually call fetchRouteAlternatives through the network here;
  // we simulate the exact state-management pattern from map.tsx.
  const handle = simulateFetchWithLoading(deferred);

  // While the promise is still pending, loading must be true
  assert.strictEqual(handle.isLoading(), true, 'loading should be true while in-flight');
  assert.strictEqual(
    computeShowSpinner(1, handle.alternatives(), handle.isLoading()),
    true,
    'disabled tabs should show spinner while loading',
  );

  // Resolve the promise
  resolveAlts([makeRoute(600, 5000), makeRoute(720, 6000), makeRoute(900, 7500)]);
  await handle.settled;

  // After settlement, loading must be false
  assert.strictEqual(handle.isLoading(), false, 'loading should be false after resolve');
  assert.strictEqual(
    computeShowSpinner(1, handle.alternatives(), handle.isLoading()),
    false,
    'spinner should be gone after alternatives load',
  );
});

// ─── 5. Immediate resolve: spinner clears after promise settles ───────────────

test('spinner clears immediately when promise resolves with all three routes', async () => {
  const alts = [makeRoute(600, 5000), makeRoute(720, 6000), makeRoute(900, 7500)];
  const handle = simulateFetchWithLoading(Promise.resolve(alts));

  await handle.settled;

  assert.strictEqual(handle.isLoading(), false, 'loading must be false after immediate resolve');
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(
      computeShowSpinner(i, handle.alternatives(), handle.isLoading()),
      false,
      `tab ${i} spinner should be gone`,
    );
  }
});

// ─── 6. Rejection: spinner clears, disabled tabs stay disabled ────────────────

test('spinner clears via finally even when fetch rejects', async () => {
  const handle = simulateFetchWithLoading(Promise.reject(new Error('NoRoute')));
  await handle.settled;

  assert.strictEqual(handle.isLoading(), false, 'loading must be false after rejection');
  // No alternatives were set — tabs 1 and 2 remain disabled, but spinner is gone
  assert.strictEqual(handle.alternatives().length, 0, 'no alternatives should be set after rejection');
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(
      computeShowSpinner(i, handle.alternatives(), handle.isLoading()),
      false,
      `tab ${i} spinner must be gone even after rejection`,
    );
  }
});

test('tabs remain disabled (not available) after fetch rejection', async () => {
  const handle = simulateFetchWithLoading(Promise.reject(new Error('Routing failed')));
  await handle.settled;

  // available = i < routeAlternatives.length — with empty array all tabs are disabled
  for (let i = 0; i < 3; i++) {
    const available = i < handle.alternatives().length;
    assert.strictEqual(available, false, `tab ${i} should remain disabled after rejection`);
  }
});

// ─── 7. Three-tab partial load: mixed available/disabled ─────────────────────

test('tab 0 is active and tab 1/2 spin when one route loaded and still loading', () => {
  const alts = [makeRoute(600, 5000)]; // only FASTEST route arrived
  const loading = true;

  assert.strictEqual(computeShowSpinner(0, alts, loading), false, 'tab 0 available — no spinner');
  assert.strictEqual(computeShowSpinner(1, alts, loading), true,  'tab 1 disabled — shows spinner');
  assert.strictEqual(computeShowSpinner(2, alts, loading), true,  'tab 2 disabled — shows spinner');
});

test('tab 0 and 1 active, tab 2 spins when two routes loaded and still loading', () => {
  const alts = [makeRoute(600, 5000), makeRoute(720, 6000)];
  const loading = true;

  assert.strictEqual(computeShowSpinner(0, alts, loading), false, 'tab 0 active — no spinner');
  assert.strictEqual(computeShowSpinner(1, alts, loading), false, 'tab 1 active — no spinner');
  assert.strictEqual(computeShowSpinner(2, alts, loading), true,  'tab 2 disabled — shows spinner');
});

// ─── 8. loadingAlternatives initial state ─────────────────────────────────────

test('loadingAlternatives starts false — no spinner before fetch begins', () => {
  const loadingAlternatives = false; // useState<boolean>(false) initial value
  const alts: RageRoute[] = [];

  for (let i = 0; i < 3; i++) {
    assert.strictEqual(
      computeShowSpinner(i, alts, loadingAlternatives),
      false,
      `tab ${i} should not spin before any fetch starts`,
    );
  }
});

// ─── 9. setLoadingAlternatives(false) called exactly once on resolve ──────────

test('setLoadingAlternatives(false) called exactly once after resolve', async () => {
  let setFalseCalls = 0;
  let loading = true;

  const setLoadingAlternatives = (v: boolean) => {
    if (!v) setFalseCalls++;
    loading = v;
  };

  const fetchPromise = Promise.resolve([makeRoute(600, 5000), makeRoute(720, 6000)]);

  // Exact pattern from map.tsx
  await fetchPromise
    .then((result) => { if (result.length > 1) { /* setRouteAlternatives(alts) */ } })
    .catch(() => {})
    .finally(() => setLoadingAlternatives(false));

  assert.strictEqual(setFalseCalls, 1, 'setLoadingAlternatives(false) should fire exactly once');
  assert.strictEqual(loading, false, 'loading should be false after finally');
});

// ─── 10. setLoadingAlternatives(false) called exactly once on rejection ───────

test('setLoadingAlternatives(false) called exactly once after rejection', async () => {
  let setFalseCalls = 0;
  let loading = true;

  const setLoadingAlternatives = (v: boolean) => {
    if (!v) setFalseCalls++;
    loading = v;
  };

  const fetchPromise = Promise.reject(new Error('Routing failed 500'));

  await fetchPromise
    .then(() => { /* setRouteAlternatives */ })
    .catch(() => {})
    .finally(() => setLoadingAlternatives(false));

  assert.strictEqual(setFalseCalls, 1, 'setLoadingAlternatives(false) should fire exactly once after rejection');
  assert.strictEqual(loading, false, 'loading should be false after finally on rejection');
});

// ─── 11. fetchRouteAlternatives integration: real delayed settle ───────────────

test('fetchRouteAlternatives resolves and loading clears correctly (network mock)', async () => {
  const routes = [makeRoute(600, 5000), makeRoute(720, 6000), makeRoute(900, 7500)];
  mockFetchImpl = async () =>
    new Response(JSON.stringify({ routes }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  let loading = true;
  const setLoadingAlternatives = (v: boolean) => { loading = v; };
  let resolvedAlts: RageRoute[] = [];

  setLoadingAlternatives(true);

  await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  ).then((alts) => {
    if (alts.length > 1) resolvedAlts = alts;
  }).catch(() => {}).finally(() => setLoadingAlternatives(false));

  assert.strictEqual(loading, false, 'loadingAlternatives must be false after fetch resolves');
  assert.strictEqual(resolvedAlts.length, 3, 'alternatives should be populated');

  // Verify spinner is gone for all tabs after loading clears
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(
      computeShowSpinner(i, resolvedAlts, loading),
      false,
      `tab ${i} spinner should be gone after alternatives load`,
    );
  }
});

test('fetchRouteAlternatives rejects and loading clears correctly (network mock)', async () => {
  mockFetchImpl = async () => new Response('', { status: 500 });

  let loading = true;
  const setLoadingAlternatives = (v: boolean) => { loading = v; };
  let resolvedAlts: RageRoute[] = [];

  setLoadingAlternatives(true);

  await fetchRouteAlternatives(
    { lat: 37.7749, lon: -122.4194 },
    { lat: 37.85, lon: -122.45 },
    1,
  ).then((alts) => {
    if (alts.length > 1) resolvedAlts = alts;
  }).catch(() => {}).finally(() => setLoadingAlternatives(false));

  assert.strictEqual(loading, false, 'loadingAlternatives must be false after fetch rejects');
  assert.strictEqual(resolvedAlts.length, 0, 'no alternatives should be set after rejection');

  // Spinner gone despite tabs still being disabled
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(
      computeShowSpinner(i, resolvedAlts, loading),
      false,
      `tab ${i} spinner must be gone after rejection (no crash)`,
    );
  }
});

// ─── 11. Overlap race: stale request must not clear the spinner early ─────────

describe('overlap race — stale request settling before the latest', () => {
  test('spinner stays true when a stale request resolves before the in-flight one', async () => {
    /**
     * Simulates the generation-counter pattern from map.tsx:
     *   const gen = ++altsFetchGenRef.current;
     *   fetch().finally(() => { if (gen === altsFetchGenRef.current) setLoading(false); })
     */
    let currentGen = 0;
    let loading = false;

    const setLoadingAlternatives = (v: boolean) => { loading = v; };

    function startFetch(fetchPromise: Promise<RageRoute[]>): Promise<void> {
      setLoadingAlternatives(true);
      const gen = ++currentGen;
      return fetchPromise
        .then(() => {})
        .catch(() => {})
        .finally(() => {
          if (gen === currentGen) setLoadingAlternatives(false);
        });
    }

    let resolveFirst!: (v: RageRoute[]) => void;
    let resolveSecond!: (v: RageRoute[]) => void;
    const first  = new Promise<RageRoute[]>((res) => { resolveFirst  = res; });
    const second = new Promise<RageRoute[]>((res) => { resolveSecond = res; });

    // Start request A (gen=1) — spinner is true
    const p1 = startFetch(first);
    assert.strictEqual(loading, true, 'loading must be true after first fetch starts');

    // Start request B (gen=2) before A settles — B is now the current request
    const p2 = startFetch(second);
    assert.strictEqual(loading, true, 'loading must still be true after second fetch starts');

    // Resolve A (the stale request) — must NOT clear the spinner
    resolveFirst([makeRoute(600, 5000)]);
    await p1;

    assert.strictEqual(loading, true,
      'loading must remain true after stale request (A) settles — B is still in-flight');
    assert.strictEqual(
      computeShowSpinner(1, [], loading),
      true,
      'disabled tabs must still show spinner while B is in-flight',
    );

    // Now resolve B (the current request) — spinner should clear
    resolveSecond([makeRoute(600, 5000), makeRoute(720, 6000), makeRoute(900, 7500)]);
    await p2;

    assert.strictEqual(loading, false,
      'loading must be false once the current (latest) request settles');
  });

  test('spinner stays true when a stale request rejects before the latest resolves', async () => {
    let currentGen = 0;
    let loading = false;

    const setLoadingAlternatives = (v: boolean) => { loading = v; };

    function startFetch(fetchPromise: Promise<RageRoute[]>): Promise<void> {
      setLoadingAlternatives(true);
      const gen = ++currentGen;
      return fetchPromise
        .then(() => {})
        .catch(() => {})
        .finally(() => {
          if (gen === currentGen) setLoadingAlternatives(false);
        });
    }

    let resolveSecond!: (v: RageRoute[]) => void;
    const first  = Promise.reject<RageRoute[]>(new Error('NoRoute'));
    const second = new Promise<RageRoute[]>((res) => { resolveSecond = res; });

    // Start request A (gen=1)
    const p1 = startFetch(first);

    // Start request B (gen=2) while A is still pending
    const p2 = startFetch(second);

    // A rejects — must NOT clear loading because B (gen=2) is still in-flight
    await p1;
    assert.strictEqual(loading, true,
      'loading must remain true after stale rejection — newer request still pending');

    // B resolves — now clear
    resolveSecond([makeRoute(600, 5000), makeRoute(720, 6000)]);
    await p2;

    assert.strictEqual(loading, false,
      'loading must clear when the current (latest) request settles');
  });

  test('three overlapping requests: only the last one clears the spinner', async () => {
    let currentGen = 0;
    let loading = false;

    const setLoadingAlternatives = (v: boolean) => { loading = v; };

    function startFetch(fetchPromise: Promise<RageRoute[]>): Promise<void> {
      setLoadingAlternatives(true);
      const gen = ++currentGen;
      return fetchPromise
        .then(() => {})
        .catch(() => {})
        .finally(() => {
          if (gen === currentGen) setLoadingAlternatives(false);
        });
    }

    let resolveThird!: (v: RageRoute[]) => void;
    const p1 = startFetch(Promise.resolve([makeRoute(600, 5000)]));
    const p2 = startFetch(Promise.reject<RageRoute[]>(new Error('err')));
    const p3 = startFetch(new Promise<RageRoute[]>((res) => { resolveThird = res; }));

    await p1;
    assert.strictEqual(loading, true, 'still loading after gen-1 resolves');
    await p2;
    assert.strictEqual(loading, true, 'still loading after gen-2 rejects');

    resolveThird([makeRoute(500, 4000), makeRoute(700, 6000)]);
    await p3;
    assert.strictEqual(loading, false, 'loading clears only after gen-3 (latest) resolves');
  });
});

// ─── 12–14. Source-level: all fetchRouteAlternatives call sites wrap loading ──

/**
 * Extract every block of map.tsx source around a fetchRouteAlternatives(
 * call site. The import line uses `{ fetchRouteAlternatives }` (no `(`), so
 * every occurrence of `fetchRouteAlternatives(` is a genuine call site.
 * Each block includes enough lead-up to find setLoadingAlternatives(true) and
 * the faster-route exemption, plus enough tail to find timeout cleanup.
 */
function getAllAlternativesCallBlocks(): string[] {
  const marker = 'fetchRouteAlternatives(';
  const callBlocks: string[] = [];
  let searchFrom = mapSrc.indexOf(marker);

  while (searchFrom !== -1) {
    const leadStart = Math.max(0, searchFrom - 700);
    // The post-reroute reload also realigns the selected tab by route identity,
    // so its guarded catch/finally cleanup sits farther from the call than the
    // shorter destination-picker requests.
    const tailEnd = Math.min(mapSrc.length, searchFrom + 2000);
    callBlocks.push(mapSrc.slice(leadStart, tailEnd));
    searchFrom = mapSrc.indexOf(marker, searchFrom + marker.length);
  }
  return callBlocks;
}

function getAlternativesCallBlocks(): string[] {
  // The live-ETA-refresh faster-route hunt (#google-parity) is a BACKGROUND
  // fetch mid-drive: the route tabs sheet is closed, so it must NOT touch the
  // spinner flag. Exempt it from the spinner-wrapping requirements.
  return getAllAlternativesCallBlocks().filter((b) => !b.includes('Faster-route hunt'));
}

describe('source-level: every fetchRouteAlternatives call site wraps loadingAlternatives', () => {
  test('map.tsx has exactly eight spinner-backed fetchRouteAlternatives call sites', () => {
    // The import uses `{ fetchRouteAlternatives }` (no parenthesis), so every
    // occurrence of `fetchRouteAlternatives(` is a genuine call site.
    const marker = 'fetchRouteAlternatives(';
    let count = 0;
    let idx = mapSrc.indexOf(marker);
    while (idx !== -1) {
      count++;
      idx = mapSrc.indexOf(marker, idx + marker.length);
    }
    // 8 spinner-wrapped call sites (including the post-reroute reload) +
    // 1 background live-ETA-refresh hunt
    // (#google-parity) that intentionally bypasses the spinner.
    assert.strictEqual(count, 9, 'expected exactly 9 fetchRouteAlternatives( call sites in map.tsx');
  });

  test('every call site sets loadingAlternatives(true) immediately before calling fetchRouteAlternatives', () => {
    const blocks = getAlternativesCallBlocks();
    assert.strictEqual(blocks.length, 8, 'should find 8 call-site blocks');

    for (let i = 0; i < blocks.length; i++) {
      assert.ok(
        blocks[i]!.includes('setLoadingAlternatives(true)'),
        `call site ${i + 1}: expected setLoadingAlternatives(true) in the lead-up before fetchRouteAlternatives`,
      );
    }
  });

  test('every call site clears loadingAlternatives(false) in a generation-guarded .finally()', () => {
    const blocks = getAlternativesCallBlocks();
    assert.strictEqual(blocks.length, 8, 'should find 8 call-site blocks');

    for (let i = 0; i < blocks.length; i++) {
      // The guarded form: .finally(() => { if (gen === altsFetchGenRef.current) setLoadingAlternatives(false); })
      const hasGuardedFinally =
        blocks[i]!.includes('altsFetchGenRef.current') &&
        blocks[i]!.includes('setLoadingAlternatives(false)') &&
        blocks[i]!.includes('.finally(');
      assert.ok(
        hasGuardedFinally,
        `call site ${i + 1}: expected generation-guarded .finally() that checks altsFetchGenRef.current before calling setLoadingAlternatives(false)`,
      );
    }
  });

  test('every alternatives request has a caller-owned 10-second abort timeout', () => {
    const blocks = getAllAlternativesCallBlocks();
    assert.strictEqual(blocks.length, 9, 'should find all 9 alternatives request blocks');

    for (let i = 0; i < blocks.length; i++) {
      assert.ok(
        blocks[i]!.includes('new AbortController()') &&
        blocks[i]!.includes('setTimeout(') &&
        blocks[i]!.includes('.abort(), 10_000)') &&
        blocks[i]!.includes('.signal') &&
        blocks[i]!.includes('clearTimeout('),
        `call site ${i + 1}: expected a 10-second AbortController deadline with timer cleanup`,
      );
    }
  });

  test('every spinner-backed request clears loading in its catch branch', () => {
    const blocks = getAlternativesCallBlocks();
    assert.strictEqual(blocks.length, 8, 'should find 8 spinner-backed request blocks');

    for (let i = 0; i < blocks.length; i++) {
      const catchIdx = blocks[i]!.indexOf('.catch(');
      const finallyIdx = blocks[i]!.indexOf('.finally(', catchIdx);
      assert.ok(catchIdx !== -1 && finallyIdx !== -1, `call site ${i + 1}: expected catch and finally handlers`);
      assert.ok(
        blocks[i]!.slice(catchIdx, finallyIdx).includes('setLoadingAlternatives(false)'),
        `call site ${i + 1}: expected catch to release the alternatives spinner after a timeout`,
      );
    }
  });

  test('voice-destination path (navigateVoiceDest) sets loadingAlternatives(true) before its fetch', () => {
    // The voice-destination callback contains geocode() — use that as a landmark
    const geocodeIdx = mapSrc.indexOf('const places = await geocode(query');
    assert.ok(geocodeIdx !== -1, 'geocode call not found — navigateVoiceDest may have moved');

    // Find the fetchRouteAlternatives call after that landmark
    const fetchIdx = mapSrc.indexOf('fetchRouteAlternatives(', geocodeIdx);
    assert.ok(fetchIdx !== -1, 'fetchRouteAlternatives not found after geocode in navigateVoiceDest');

    // Look for setLoadingAlternatives(true) between geocode and fetchRouteAlternatives
    const between = mapSrc.slice(geocodeIdx, fetchIdx);
    assert.ok(
      between.includes('setLoadingAlternatives(true)'),
      'navigateVoiceDest must call setLoadingAlternatives(true) before fetchRouteAlternatives',
    );
  });

  test('voice-destination path (navigateVoiceDest) clears loadingAlternatives via generation-guarded .finally()', () => {
    const geocodeIdx = mapSrc.indexOf('const places = await geocode(query');
    assert.ok(geocodeIdx !== -1, 'geocode call not found — navigateVoiceDest may have moved');

    const fetchIdx = mapSrc.indexOf('fetchRouteAlternatives(', geocodeIdx);
    assert.ok(fetchIdx !== -1, 'fetchRouteAlternatives not found after geocode in navigateVoiceDest');

    // The generation-guarded finally follows the request's timeout and catch wiring.
    const afterFetch = mapSrc.slice(fetchIdx, fetchIdx + 1000);
    assert.ok(
      afterFetch.includes('altsFetchGenRef.current') &&
      afterFetch.includes('setLoadingAlternatives(false)') &&
      afterFetch.includes('.finally('),
      'navigateVoiceDest must chain a generation-guarded .finally() that checks altsFetchGenRef.current',
    );
  });

  test('map.tsx declares altsFetchGenRef as a number ref initialised to 0', () => {
    assert.ok(
      mapSrc.includes('altsFetchGenRef') && mapSrc.includes('useRef<number>(0)'),
      'altsFetchGenRef should be declared as useRef<number>(0) in map.tsx',
    );
  });

  test('loadingAlternatives state is declared with useState<boolean>(false)', () => {
    assert.ok(
      mapSrc.includes('useState<boolean>(false)'),
      'loadingAlternatives should be initialised to false via useState<boolean>(false)',
    );
  });

  test('loadingAlternatives is passed to RouteBottomSheet as a prop', () => {
    assert.ok(
      mapSrc.includes('loadingAlternatives={loadingAlternatives}'),
      'loadingAlternatives prop must be forwarded to RouteBottomSheet',
    );
  });
});
