/**
 * Unit tests for Rage Forecast — traffic heuristic, in-memory cache, and
 * gate-screen fetch-or-cache lifecycle.
 *
 * Covers:
 *  - getTrafficLevel returns the correct severity at every time window
 *  - readForecastCache returns null on a cold start (no crash, deterministic)
 *  - writeForecastCache + readForecastCache round-trips correctly
 *  - Second read within TTL returns cached value without a new API call
 *  - Cache is treated as expired after TTL has passed
 *  - Gate lifecycle: mount triggers initial fetch, cache-hit skips API call
 *  - Gate lifecycle: API throws → no crash, no state update
 *  - Gate lifecycle: API succeeds → cache written, severity set
 *  - Gate lifecycle: setInterval fires fetchForecast again at 5-minute mark
 *  - Gate lifecycle: clearInterval on unmount stops further refreshes
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  getTrafficLevel,
  readForecastCache,
  writeForecastCache,
  resetForecastCache,
  fetchForecast,
  type TrafficSeverity,
} from '../lib/rageForecast';

// ─── helpers ────────────────────────────────────────────────────────────────

/** Build a Date whose getHours() returns the given value. */
function dateAt(hour: number): Date {
  return new Date(2026, 0, 1, hour, 0, 0, 0);
}

/** A timestamp safely inside the same severity window as the real current time. */
function stableTimestampForCurrentTrafficWindow(realNow: number): number {
  const currentSeverity = getTrafficLevel(new Date(realNow)).severity;
  const stableHour: Record<TrafficSeverity, number> = {
    red: 7,
    amber: 10,
    green: 13,
  };
  const stableNow = new Date(realNow);
  stableNow.setHours(stableHour[currentSeverity], 0, 0, 0);
  return stableNow.getTime();
}

const FORECAST_REFRESH_MS = 5 * 60 * 1000; // mirrors the forecast card refresh constant

/**
 * Thin wrapper over the PRODUCTION fetchForecast helper in lib/rageForecast.ts
 * (the forecast card's fetch-or-cache path — formerly inlined in the deleted
 * gate screen). Tests mock only the HTTP boundary (mutateAsync).
 */
async function makeFetchForecast(
  mutateAsync: (data: object) => Promise<{ text: string }>,
  rageLevel: number = 1,
  moodTone: string = 'bitter',
  grudgeLevel: number = 0,
  onSeverity?: (severity: TrafficSeverity) => void,
): Promise<TrafficSeverity | null> {
  return fetchForecast(mutateAsync, { rageLevel, moodTone, grudgeLevel, onSeverity });
}

/**
 * Gate lifecycle harness — mirrors the the former gate screen useEffect for the interval:
 *   fetchForecast();
 *   const interval = setInterval(fetchForecast, FORECAST_REFRESH_MS);
 *   return () => clearInterval(interval);
 *
 * Returns an `unmount` function that clears the interval.
 */
function mountGate(
  mutateAsync: (data: object) => Promise<{ text: string }>,
): { unmount: () => void; callCounts: { api: number } } {
  const callCounts = { api: 0 };

  const wrappedMutate = async (data: object) => {
    callCounts.api++;
    return mutateAsync(data);
  };

  // initial fetch on mount
  void makeFetchForecast(wrappedMutate);

  // schedule auto-refresh
  const interval = setInterval(() => {
    void makeFetchForecast(wrappedMutate);
  }, FORECAST_REFRESH_MS);

  return {
    unmount: () => clearInterval(interval),
    callCounts,
  };
}

// ─── reset cache before every test ──────────────────────────────────────────

beforeEach(() => {
  resetForecastCache();
});

// ─── getTrafficLevel ─────────────────────────────────────────────────────────

test('rush hour AM (7 am) → red / NIGHTMARE TRAFFIC', () => {
  const level = getTrafficLevel(dateAt(7));
  assert.equal(level.severity, 'red');
  assert.equal(level.label, 'NIGHTMARE TRAFFIC');
  assert.equal(level.emoji, '🔴');
});

test('rush hour PM (17:00) → red', () => {
  assert.equal(getTrafficLevel(dateAt(17)).severity, 'red');
});

test('rush hour PM boundary (18:59) → red', () => {
  assert.equal(getTrafficLevel(dateAt(18)).severity, 'red');
});

test('shoulder hour AM (10 am) → amber / MODERATE PAIN', () => {
  const level = getTrafficLevel(dateAt(10));
  assert.equal(level.severity, 'amber');
  assert.equal(level.label, 'MODERATE PAIN');
});

test('shoulder hour evening (20:00) → amber', () => {
  assert.equal(getTrafficLevel(dateAt(20)).severity, 'amber');
});

test('early morning pre-rush (5 am) → amber', () => {
  assert.equal(getTrafficLevel(dateAt(5)).severity, 'amber');
});

test('late night (2 am) → green / SURPRISINGLY BEARABLE', () => {
  const level = getTrafficLevel(dateAt(2));
  assert.equal(level.severity, 'green');
  assert.equal(level.label, 'SURPRISINGLY BEARABLE');
  assert.equal(level.emoji, '🟢');
});

test('midday (13:00) → green', () => {
  assert.equal(getTrafficLevel(dateAt(13)).severity, 'green');
});

test('getTrafficLevel defaults to current time without crashing', () => {
  const level = getTrafficLevel();
  assert.ok(['green', 'amber', 'red'].includes(level.severity),
    `severity "${level.severity}" must be one of green/amber/red`);
  assert.ok(level.label.length > 0, 'label must be non-empty');
  assert.match(level.color, /^#[0-9a-fA-F]{6}$/, 'color must be a hex string');
});

test('getTrafficLevel boundary: hour 6 is rush hour start → red', () => {
  assert.equal(getTrafficLevel(dateAt(6)).severity, 'red');
});

test('getTrafficLevel boundary: hour 9 exits rush → amber', () => {
  assert.equal(getTrafficLevel(dateAt(9)).severity, 'amber');
});

test('getTrafficLevel boundary: hour 16 is PM rush start → red', () => {
  assert.equal(getTrafficLevel(dateAt(16)).severity, 'red');
});

test('getTrafficLevel boundary: hour 19 exits PM rush → amber', () => {
  assert.equal(getTrafficLevel(dateAt(19)).severity, 'amber');
});

test('getTrafficLevel boundary: hour 21 starts late-night → green', () => {
  assert.equal(getTrafficLevel(dateAt(21)).severity, 'green');
});

test('each severity level has a valid hex color', () => {
  for (const hour of [2, 7, 10]) {
    const { color } = getTrafficLevel(dateAt(hour));
    assert.match(color, /^#[0-9a-fA-F]{6}$/, `hour ${hour}: color must be hex`);
  }
});

// ─── readForecastCache — cold start ──────────────────────────────────────────

test('readForecastCache returns null on cold start (beforeEach reset)', () => {
  // resetForecastCache() called in beforeEach — cache is definitively null here
  const result = readForecastCache();
  assert.equal(result, null, 'cache must be null after resetForecastCache()');
});

// ─── writeForecastCache + readForecastCache ──────────────────────────────────

test('writeForecastCache → readForecastCache returns written entry', () => {
  writeForecastCache('You are going to have a terrible time.', 'red');
  const cached = readForecastCache();
  assert.ok(cached !== null, 'cache must not be null after write');
  assert.equal(cached.text, 'You are going to have a terrible time.');
  assert.equal(cached.severity, 'red');
  assert.ok(typeof cached.fetchedAt === 'number', 'fetchedAt must be a number');
});

test('writeForecastCache stores green severity correctly', () => {
  writeForecastCache('Surprisingly calm.', 'green');
  const cached = readForecastCache();
  assert.ok(cached !== null);
  assert.equal(cached.severity, 'green');
});

test('writeForecastCache overwrites previous entry', () => {
  writeForecastCache('First forecast.', 'green');
  writeForecastCache('Second forecast.', 'amber');
  const cached = readForecastCache();
  assert.ok(cached !== null);
  assert.equal(cached.text, 'Second forecast.');
  assert.equal(cached.severity, 'amber');
});

test('readForecastCache returns the same values on repeated calls within TTL', () => {
  writeForecastCache('Stable forecast.', 'green');
  const first = readForecastCache();
  const second = readForecastCache();
  assert.ok(first !== null && second !== null);
  assert.equal(first.text, second.text);
  assert.equal(first.fetchedAt, second.fetchedAt);
});

// ─── Cache expiry ─────────────────────────────────────────────────────────────

test('readForecastCache returns null when fetchedAt is older than 5 minutes', () => {
  writeForecastCache('Old forecast.', 'green');

  const realDateNow = Date.now;
  try {
    Date.now = () => realDateNow() + 6 * 60 * 1000; // advance 6 minutes
    const expired = readForecastCache();
    assert.equal(expired, null, 'cache must be null after TTL expires');
  } finally {
    Date.now = realDateNow;
  }
});

test('readForecastCache is still valid at 4 minutes 59 seconds', () => {
  writeForecastCache('Still fresh.', 'amber');

  const realDateNow = Date.now;
  try {
    Date.now = () => realDateNow() + (5 * 60 * 1000 - 1000); // 4 min 59 s
    const still = readForecastCache();
    assert.ok(still !== null, 'cache must still be valid at 4:59');
    assert.equal(still.text, 'Still fresh.');
  } finally {
    Date.now = realDateNow;
  }
});

// ─── Gate lifecycle: initial fetch ───────────────────────────────────────────

test('initial fetch: cold cache → API called, severity set, cache written', async () => {
  // cache is null (beforeEach reset)
  const mockApi = async () => ({ text: 'Traffic is hellish today.' });
  const severity = await makeFetchForecast(mockApi);

  // severity must be one of the valid values from getTrafficLevel()
  assert.ok(
    severity === 'green' || severity === 'amber' || severity === 'red',
    `severity must be a valid TrafficSeverity, got: ${severity}`,
  );

  // cache must now be populated
  const cached = readForecastCache();
  assert.ok(cached !== null, 'cache must be populated after successful fetch');
  assert.equal(cached.text, 'Traffic is hellish today.');
  assert.equal(cached.severity, severity!);
});

test('initial fetch: cache hit → API never called', async () => {
  writeForecastCache('Cached verdict.', 'red');

  let apiCalled = false;
  const mockApi = async () => { apiCalled = true; return { text: 'New verdict.' }; };

  const severity = await makeFetchForecast(mockApi);

  assert.equal(apiCalled, false, 'API must not be called on cache hit');
  assert.equal(severity, 'red', 'severity must come from cache');
});

test('loading state: loading placeholder represented by null severity before fetch resolves', async () => {
  // Before fetchForecast is awaited the cache is null → severity starts as null
  // This is the "loading" state the former gate screen initialises with (forecastSeverity: 0 / null).
  const beforeFetch = readForecastCache();
  assert.equal(beforeFetch, null, 'severity is null (loading) before fetch resolves');

  // After fetch resolves, severity is populated
  const mockApi = async () => ({ text: 'Forecast text.' });
  await makeFetchForecast(mockApi);
  const afterFetch = readForecastCache();
  assert.ok(afterFetch !== null, 'severity is set once fetch resolves');
});

// ─── Gate lifecycle: API failure → no crash ───────────────────────────────────

test('API throws → no crash, returns null, cache stays empty', async () => {
  const throwingApi = async (): Promise<{ text: string }> => {
    throw new Error('Network error');
  };

  let threw = false;
  let severity: TrafficSeverity | null | undefined;
  try {
    severity = await makeFetchForecast(throwingApi);
  } catch {
    threw = true;
  }

  assert.equal(threw, false, 'fetchForecast must not propagate API errors');
  assert.equal(severity, null, 'severity must remain null when API fails');
  assert.equal(readForecastCache(), null, 'cache must stay empty after API error');
});

test('API returns empty text → cache not written, severity null', async () => {
  const emptyApi = async () => ({ text: '' });
  const severity = await makeFetchForecast(emptyApi);
  assert.equal(severity, null, 'empty text must not update severity');
  assert.equal(readForecastCache(), null, 'cache must not be written for empty text');
});

test('API throws on first call, succeeds on second → cache populated, no crash', async () => {
  let callCount = 0;
  const flakyApi = async () => {
    callCount++;
    if (callCount === 1) throw new Error('Transient error');
    return { text: 'Recovered forecast.' };
  };

  // First call fails silently
  const first = await makeFetchForecast(flakyApi);
  assert.equal(first, null);
  assert.equal(readForecastCache(), null);

  // Second call succeeds (cache still cold)
  const second = await makeFetchForecast(flakyApi);
  assert.ok(second !== null);
  const cached = readForecastCache();
  assert.ok(cached !== null);
  assert.equal(cached.text, 'Recovered forecast.');
});

// ─── Gate lifecycle: auto-refresh via setInterval ────────────────────────────

test('auto-refresh: setInterval fires fetchForecast again after 5 minutes', async () => {
  const realDateNow = Date.now;
  try {
    let virtualNow = stableTimestampForCurrentTrafficWindow(realDateNow());
    Date.now = () => virtualNow;

    // Track how many times the API was called
    let apiCallCount = 0;
    const trackingApi = async () => {
      apiCallCount++;
      return { text: `Forecast call #${apiCallCount}` };
    };

    // 1. Mount (fires initial fetch, cache is cold → API call #1)
    await makeFetchForecast(trackingApi);
    assert.equal(apiCallCount, 1, 'mount must trigger initial API call');

    // 2. Simulate 5 min passing — expire the cache without crossing into a
    // different traffic-severity window.
    virtualNow += FORECAST_REFRESH_MS + 1;

    // 3. The interval fires — cache is now expired so API is called again (#2)
    const severity = await makeFetchForecast(trackingApi);
    assert.equal(apiCallCount, 2, 'interval tick must trigger another API call after cache expires');
    assert.ok(severity !== null, 'second fetch must succeed');

    // Verify cache is updated with the new response
    const cached = readForecastCache();
    assert.ok(cached !== null);
    assert.equal(cached.text, 'Forecast call #2');
  } finally {
    Date.now = realDateNow;
  }
});

test('auto-refresh: cache hit during interval tick → no extra API call', async () => {
  let apiCallCount = 0;
  const trackingApi = async () => {
    apiCallCount++;
    return { text: `Forecast call #${apiCallCount}` };
  };

  // Initial fetch populates cache
  const firstSeverity = await makeFetchForecast(trackingApi);
  assert.equal(apiCallCount, 1);
  assert.ok(firstSeverity !== null, 'first fetch must return a severity');

  // Interval fires BEFORE TTL expires — cache is still hot
  const second = await makeFetchForecast(trackingApi);
  assert.equal(apiCallCount, 1, 'API must NOT be called again when cache is still hot');
  assert.equal(second, firstSeverity, 'second call must return same severity from cache');
});

test('auto-refresh: cache hit during interval → severity from cache, not API', async () => {
  writeForecastCache('Pre-cached verdict.', 'green');

  let apiCallCount = 0;
  const trackingApi = async () => { apiCallCount++; return { text: 'Fresh verdict.' }; };

  const severity = await makeFetchForecast(trackingApi);

  assert.equal(apiCallCount, 0, 'API must not be called when cache is hot');
  assert.equal(severity, 'green');
});

// ─── Gate lifecycle: unmount clears interval ──────────────────────────────────

test('unmount: clearInterval stops further refresh calls', (_, done) => {
  let apiCallCount = 0;
  const trackingApi = async () => {
    apiCallCount++;
    return { text: `Forecast #${apiCallCount}` };
  };

  // Use a short interval for the test
  const SHORT_INTERVAL = 20; // ms

  // initial fetch
  void makeFetchForecast(trackingApi);

  // schedule refresh
  const intervalId = setInterval(() => {
    resetForecastCache(); // ensure cache expires so API would be called
    void makeFetchForecast(trackingApi);
  }, SHORT_INTERVAL);

  // unmount after one tick is expected to have fired
  setTimeout(() => {
    clearInterval(intervalId); // <-- mirrors the former gate screen cleanup
    const countAtUnmount = apiCallCount;

    // wait another interval period and confirm count hasn't grown
    setTimeout(() => {
      assert.equal(
        apiCallCount,
        countAtUnmount,
        'no further API calls after interval is cleared',
      );
      done!();
    }, SHORT_INTERVAL * 2);
  }, SHORT_INTERVAL + 5);
});

// ─── Gate screen card always visible (no crash path) ─────────────────────────

test('card remains visible on API failure: severity stays at previous cached value', async () => {
  // Simulate: first fetch succeeds, populates cache
  writeForecastCache('Initial forecast.', 'amber');

  // Expire the cache
  const realDateNow = Date.now;
  const now = realDateNow();
  Date.now = () => now + 6 * 60 * 1000;

  try {
    // API now throws — card must not crash (severity returns null, not throws)
    const throwingApi = async (): Promise<{ text: string }> => {
      throw new Error('API down');
    };

    let didThrow = false;
    let severity: TrafficSeverity | null | undefined;
    try {
      severity = await makeFetchForecast(throwingApi);
    } catch {
      didThrow = true;
    }

    assert.equal(didThrow, false, 'screen must not crash when API fails');
    assert.equal(severity, null, 'severity is null when API fails — card stays rendered');
  } finally {
    Date.now = realDateNow;
  }
});

// ─── Forecast dot rendering — gate screen dot colour logic ────────────────────
//
// the former gate screen renders three dots:
//   dot 1: always trafficLevel.color
//   dot 2: forecastSeverity >= 2 ? trafficLevel.color : c.border
//   dot 3: forecastSeverity >= 3 ? trafficLevel.color : c.border
//
// forecastSeverity is initialised from the cache via:
//   severityLevel(cached.severity) → red=3, amber=2, green=1
//   cold cache (null) → 0
//
// These tests verify the numeric mapping from cached severity to the dot
// visibility gates used by the component.

/** Mirrors the former gate screen's severityLevel() — not exported so replicated here. */
function severityLevel(s: TrafficSeverity): number {
  return s === 'red' ? 3 : s === 'amber' ? 2 : 1;
}

/**
 * Mirrors the former gate screen's forecastSeverity initialiser:
 *   useState(() => { const cached = readForecastCache(); return cached ? severityLevel(cached.severity) : 0; })
 */
function readInitialForecastSeverity(): number {
  const cached = readForecastCache();
  return cached ? severityLevel(cached.severity) : 0;
}

test('dot rendering — red cache: all three dots use traffic colour (forecastSeverity === 3)', () => {
  writeForecastCache('Nightmare ahead.', 'red');

  const fs = readInitialForecastSeverity();
  assert.equal(fs, 3, 'red cache must yield forecastSeverity 3');

  // dot 1 always lit (no gate)
  // dot 2: fs >= 2 → true
  assert.equal(fs >= 2, true, 'dot 2 must be lit when severity is red');
  // dot 3: fs >= 3 → true
  assert.equal(fs >= 3, true, 'dot 3 must be lit when severity is red');
});

test('dot rendering — green cache: only dot 1 lit (forecastSeverity === 1)', () => {
  writeForecastCache('Bearable.', 'green');

  const fs = readInitialForecastSeverity();
  assert.equal(fs, 1, 'green cache must yield forecastSeverity 1');
  assert.equal(fs >= 2, false, 'dot 2 must use border colour when severity is green');
  assert.equal(fs >= 3, false, 'dot 3 must use border colour when severity is green');
});

test('dot rendering — amber cache: only first two dots lit (forecastSeverity === 2)', () => {
  writeForecastCache('Moderate pain ahead.', 'amber');

  const fs = readInitialForecastSeverity();
  assert.equal(fs, 2, 'amber cache must yield forecastSeverity 2');

  // dot 2: fs >= 2 → true
  assert.equal(fs >= 2, true, 'dot 2 must be lit when severity is amber');
  // dot 3: fs >= 3 → false → border colour
  assert.equal(fs >= 3, false, 'dot 3 must use border colour when severity is amber');
});

test('dot rendering — cold cache: dots 2 and 3 default to border colour (forecastSeverity === 0)', () => {
  // cache was reset in beforeEach — no write here
  const fs = readInitialForecastSeverity();
  assert.equal(fs, 0, 'cold cache must yield forecastSeverity 0');

  // dot 2: 0 >= 2 → false → border colour
  assert.equal(fs >= 2, false, 'dot 2 must use border colour on cold cache');
  // dot 3: 0 >= 3 → false → border colour
  assert.equal(fs >= 3, false, 'dot 3 must use border colour on cold cache');
});

// ─── Lockstep: returned severity vs cached severity ──────────────────────────
//
// The production fetchForecast (lib/rageForecast.ts) invokes onSeverity — the
// state setter driving the forecast dots — in the same tick it writes the
// cache. These tests pin that contract: the severity the state setter receives
// AND the returned severity must be identical to what ends up IN the cache —
// on the first response and again after TTL expiry.

test('lockstep: first API response — returned, notified, and cached severity all equal', async () => {
  const mockApi = async () => ({ text: 'First verdict.' });
  const notified: (TrafficSeverity | null)[] = [];
  const returned = await makeFetchForecast(mockApi, 1, 'bitter', 0, (s) => notified.push(s));

  assert.ok(returned !== null, 'first fetch must return a severity');
  const cached = readForecastCache();
  assert.ok(cached !== null, 'cache must be written by the first fetch');
  assert.equal(
    cached.severity,
    returned,
    'cached severity must be identical to the severity returned to the caller',
  );
  assert.deepEqual(
    notified,
    [returned],
    'the state setter (onSeverity) must be called exactly once, with the cached severity',
  );
  assert.equal(cached.text, 'First verdict.');
});

test('lockstep: second API response after TTL expiry updates return value and cache together', async () => {
  // First fetch populates the cache
  const firstApi = async () => ({ text: 'First verdict.' });
  const firstReturned = await makeFetchForecast(firstApi);
  assert.ok(firstReturned !== null);
  const firstCached = readForecastCache();
  assert.ok(firstCached !== null);
  assert.equal(firstCached.severity, firstReturned, 'first response: return and cache in lockstep');

  // Expire the TTL, and shift the mocked clock to a DIFFERENT traffic window
  // (2 am → green) so a stale value would be detectably wrong.
  const realDateNow = Date.now;
  const RealDate = Date;
  // Tomorrow at 2 am local time — guaranteed AFTER fetchedAt (so TTL expires)
  // and in the green traffic window.
  const tomorrow2am = new RealDate(realDateNow() + 24 * 60 * 60 * 1000);
  tomorrow2am.setHours(2, 0, 0, 0);
  const lateNight = tomorrow2am.getTime() + 24 * 60 * 60 * 1000; // +1 more day for safety

  // Minimal Date shim for deterministic getHours() at the mocked instant.
  const MockDate = function (this: Date, ...args: unknown[]) {
    if (args.length === 0) return new RealDate(lateNight);
    return new (RealDate as unknown as new (...a: unknown[]) => Date)(...args);
  } as unknown as DateConstructor;
  MockDate.now = () => lateNight;
  // eslint-disable-next-line no-global-assign
  (globalThis as { Date: DateConstructor }).Date = MockDate;

  try {
    // Cache must read as expired now
    assert.equal(readForecastCache(), null, 'cache must be expired before the second fetch');

    const secondApi = async () => ({ text: 'Second verdict.' });
    const notified: (TrafficSeverity | null)[] = [];
    const secondReturned = await makeFetchForecast(secondApi, 1, 'bitter', 0, (s) => notified.push(s));

    assert.equal(secondReturned, 'green', 'second fetch must return the fresh 2 am severity');
    const secondCached = readForecastCache();
    assert.ok(secondCached !== null, 'cache must be rewritten by the second fetch');
    assert.equal(
      secondCached.severity,
      secondReturned,
      'second response: cached severity must update in lockstep with the returned severity',
    );
    assert.deepEqual(
      notified,
      [secondReturned],
      'second response: the state setter must receive the fresh severity in the same tick',
    );
    assert.equal(secondCached.text, 'Second verdict.', 'cached text must be from the second response');
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    Date.now = realDateNow;
  }
});

test('dot rendering — fetch updates severity: dots reflect new cached severity after successful fetch', async () => {
  // Cache is cold at mount → forecastSeverity starts at 0
  assert.equal(readInitialForecastSeverity(), 0, 'forecastSeverity must start at 0 on cold cache');

  // Fetch succeeds and writes to cache
  const mockApi = async () => ({ text: 'Brutal day ahead.' });
  const fetchedSeverity = await makeFetchForecast(mockApi);
  assert.ok(fetchedSeverity !== null, 'fetch must return a severity');

  // After fetch, reading the cache yields the new severity
  const afterFetch = readForecastCache();
  assert.ok(afterFetch !== null, 'cache must be populated after fetch');

  // The severity level derived from the cache must match what the fetch returned
  const newFs = severityLevel(afterFetch.severity);
  assert.equal(afterFetch.severity, fetchedSeverity, 'cached severity must equal what fetch returned');

  // Dot visibility gates must reflect the new severity
  const dot2Lit = newFs >= 2;
  const dot3Lit = newFs >= 3;

  if (fetchedSeverity === 'red') {
    assert.equal(dot2Lit, true, 'dot 2 must be lit after fetch returns red');
    assert.equal(dot3Lit, true, 'dot 3 must be lit after fetch returns red');
  } else if (fetchedSeverity === 'amber') {
    assert.equal(dot2Lit, true, 'dot 2 must be lit after fetch returns amber');
    assert.equal(dot3Lit, false, 'dot 3 must use border colour after fetch returns amber');
  } else {
    // green → forecastSeverity 1
    assert.equal(dot2Lit, false, 'dot 2 must use border colour after fetch returns green');
    assert.equal(dot3Lit, false, 'dot 3 must use border colour after fetch returns green');
  }
});

// ─── TTL guard at the lib level: two full cycles, expiry at the exact boundary ─
//
// The auto-refresh interval fires at exactly CACHE_TTL_MS, so readForecastCache
// must treat `now - fetchedAt === TTL` as expired (`>=`), or the first tick of
// every cycle would serve a stale forecast and skip the refetch.

test('cache expires at the exact TTL boundary (>= comparison), not one tick later', async () => {
  const realDateNow = Date.now;
  try {
    let virtualNow = realDateNow();
    Date.now = () => virtualNow;

    await makeFetchForecast(async () => ({ text: 'Boundary check.' }));
    assert.ok(readForecastCache() !== null, 'cache hot immediately after write');

    virtualNow += FORECAST_REFRESH_MS - 1;
    assert.ok(readForecastCache() !== null, 'cache still hot 1 ms before the TTL boundary');

    virtualNow += 1; // exactly TTL
    assert.equal(readForecastCache(), null, 'cache must count as expired at exactly TTL');
  } finally {
    Date.now = realDateNow;
  }
});

test('two full TTL cycles → exactly one API call per expired window, timestamp refreshed each cycle', async () => {
  const realDateNow = Date.now;
  try {
    // Keep all three writes inside one traffic-severity window. Starting from
    // the real current minute makes this test fail whenever its two 5-minute
    // advances cross a severity boundary (for example 4:52 → 5:02), because
    // production correctly invalidates cache entries from a different window.
    let virtualNow = stableTimestampForCurrentTrafficWindow(realDateNow());
    Date.now = () => virtualNow;

    let apiCallCount = 0;
    const trackingApi = async () => {
      apiCallCount++;
      return { text: `Forecast call #${apiCallCount}` };
    };

    // Mount: cold cache → one API call.
    await makeFetchForecast(trackingApi);
    assert.equal(apiCallCount, 1, 'mount fetch hits the API once');
    const afterMount = readForecastCache();
    assert.ok(afterMount !== null);
    assert.equal(afterMount.fetchedAt, virtualNow, 'fetchedAt stamped at mount time');

    // A mid-cycle tick must be served from cache — no extra API call.
    virtualNow += Math.floor(FORECAST_REFRESH_MS / 2);
    await makeFetchForecast(trackingApi);
    assert.equal(apiCallCount, 1, 'mid-cycle tick must be a cache hit');

    // Cycle 1: advance to a full TTL past the WRITE time → expired → refetch.
    virtualNow = afterMount.fetchedAt + FORECAST_REFRESH_MS;
    await makeFetchForecast(trackingApi);
    assert.equal(apiCallCount, 2, 'first expired window triggers exactly one refetch');
    const afterTick1 = readForecastCache();
    assert.ok(afterTick1 !== null);
    assert.equal(afterTick1.text, 'Forecast call #2', 'cycle 1 caches the fresh response');
    assert.equal(afterTick1.fetchedAt, virtualNow, 'cycle 1 refreshes the timestamp');

    // Cycle 2: another full TTL → expired again → exactly one more call.
    virtualNow = afterTick1.fetchedAt + FORECAST_REFRESH_MS;
    await makeFetchForecast(trackingApi);
    assert.equal(apiCallCount, 3, 'second expired window triggers exactly one refetch');
    const afterTick2 = readForecastCache();
    assert.ok(afterTick2 !== null);
    assert.equal(afterTick2.text, 'Forecast call #3', 'cycle 2 caches the fresh response');
    assert.equal(afterTick2.fetchedAt, virtualNow, 'cycle 2 refreshes the timestamp');
  } finally {
    Date.now = realDateNow;
  }
});
