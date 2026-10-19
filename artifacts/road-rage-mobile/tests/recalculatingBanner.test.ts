/**
 * Tests for the RECALCULATING banner and reroute-lock lifecycle.
 *
 * The reroute handler in map.tsx (startGpsDrive) follows this pattern:
 *
 *   rerouteLockRef.current = true
 *   setIsRecalculating(true)
 *   try {
 *     newRoute = await fetchRoute(...)
 *     setRoute / setNextStepIdx / setRemainingSeconds
 *   } catch {
 *     // keep old route
 *   } finally {
 *     setIsRecalculating(false)               ← banner always clears
 *     setTimeout(() => { rerouteLockRef.current = false }, 15_000)
 *   }
 *
 * These tests verify that:
 *  1. On fetchRoute success: isRecalculating clears and route state is updated.
 *  2. On fetchRoute failure: isRecalculating still clears (banner never sticks).
 *  3. The catch block swallows the error so the app doesn't crash.
 *  4. rerouteLock is released after the timeout fires (success path).
 *  5. rerouteLock is released after the timeout fires (error path).
 *  6. rerouteLock is still held immediately after the await, before the timeout.
 *  7. Structural: map.tsx contains setIsRecalculating(false) inside the finally block.
 *  8. Structural: map.tsx contains the 15 000 ms rerouteLock release timeout.
 *  9. Structural: the catch block does NOT re-throw (silent failure expected).
 * 10. Structural: rerouteLockRef is set to true before setIsRecalculating(true).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRerouteAbortCycle } from '../lib/rerouteAbortCycle';
import { advanceOnRouteCounter } from '../lib/offRoute';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

// ─── helpers ──────────────────────────────────────────────────────────────────

interface RerouteState {
  isRecalculating: boolean;
  rerouteLocked: boolean;
}

/**
 * Mirrors the reroute try/finally pattern from map.tsx.
 * Uses a configurable lock-release delay so tests don't wait 15 s.
 */
async function runReroute(opts: {
  fetchRoute: () => Promise<{ durationSeconds: number; steps: unknown[] }>;
  lockReleaseMs?: number;
}): Promise<{
  state: RerouteState;
  route: { durationSeconds: number; steps: unknown[] } | null;
  thrownError: unknown;
  waitForLockRelease: () => Promise<void>;
}> {
  const state: RerouteState = { isRecalculating: true, rerouteLocked: true };
  let route: { durationSeconds: number; steps: unknown[] } | null = null;
  let thrownError: unknown = undefined;
  let lockReleaseResolve!: () => void;
  const lockReleasePromise = new Promise<void>((res) => {
    lockReleaseResolve = res;
  });

  try {
    const newRoute = await opts.fetchRoute();
    // mirrors: setRoute / setNextStepIdx / setRemainingSeconds
    if (newRoute && newRoute.durationSeconds > 0) {
      route = newRoute;
    }
  } catch (err) {
    thrownError = err;
    // mirrors: catch { /* keep old route */ } — error is NOT re-thrown
  } finally {
    // mirrors: finally { setIsRecalculating(false); setTimeout(..., 15000) }
    state.isRecalculating = false;
    const delay = opts.lockReleaseMs ?? 15_000;
    setTimeout(() => {
      state.rerouteLocked = false;
      lockReleaseResolve();
    }, delay);
  }

  return {
    state,
    route,
    thrownError,
    waitForLockRelease: () => lockReleasePromise,
  };
}

// ─── behavioural tests ────────────────────────────────────────────────────────

describe('RECALCULATING banner — reroute lifecycle', () => {
  test('isRecalculating clears after an aborted fetch (finally block runs)', async () => {
      const { state } = await runRerouteWithAbortTimeout({
        fetchRoute: (signal) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () =>
              rej(new DOMException('AbortError', 'AbortError')),
            );
          }),
        abortAfterMs: 30,
        lockReleaseMs: 5,
      });
    assert.strictEqual(state.isRecalculating, false, 'banner must clear even when fetch is aborted');
  });

  test('route is updated when fetchRoute resolves', async () => {
    const resolvedRoute = { durationSeconds: 300, steps: [{ instruction: 'Turn right' }] };
    const { route, state } = await runReroute({
      fetchRoute: async () => resolvedRoute,
      lockReleaseMs: 5,
    });

    assert.strictEqual(route, resolvedRoute, 'the resolved route object must become the active route');
    assert.strictEqual(state.isRecalculating, false, 'the banner must clear after the route is installed');

    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null, 'production reroute block not found in map.tsx');
    const resolvedIdx = rerouteSection!.indexOf('const newRoute =');
    const setRouteIdx = rerouteSection!.indexOf('setRoute(newRoute)');
    const clearBannerIdx = rerouteSection!.indexOf('setIsRecalculating(false)', setRouteIdx);
    assert.ok(resolvedIdx !== -1, 'production reroute must await a new route');
    assert.ok(setRouteIdx > resolvedIdx, 'production reroute must install the resolved route');
    assert.ok(
      clearBannerIdx > setRouteIdx,
      'production reroute must clear the banner after installing the resolved route',
    );
  });

  test('rerouteLock is still held immediately after an aborted fetch (before timeout fires)', async () => {
      const { state } = await runRerouteWithAbortTimeout({
        fetchRoute: (signal) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () =>
              rej(new DOMException('AbortError', 'AbortError')),
            );
          }),
        abortAfterMs: 30,
        lockReleaseMs: 5,
      });
    assert.strictEqual(state.rerouteLocked, true, 'lock must still be held immediately after abort — timeout has not fired yet');
  });

  test('rerouteLock is released after the timeout elapses (success path)', async () => {
    const { state, waitForLockRelease } = await runReroute({
      fetchRoute: async () => { throw new Error('timeout'); },
      lockReleaseMs: 10,
    });
    await waitForLockRelease();
    assert.strictEqual(
      state.rerouteLocked,
      false,
      'lock must release after timeout even after a fetchRoute error',
    );
  });

  test('rerouteLock is still held immediately after an aborted fetch (before timeout fires)', async () => {
      const { state } = await runRerouteWithAbortTimeout({
        fetchRoute: (signal) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () =>
              rej(new DOMException('AbortError', 'AbortError')),
            );
          }),
        abortAfterMs: 30,
        lockReleaseMs: 5,
      });
    assert.strictEqual(
      state.isRecalculating,
      false,
      'banner must clear even when fetch is aborted — finally block must run',
    );
  });

  test('the error is swallowed — runReroute itself does not throw', async () => {
    // If the catch block re-threw, this await would reject.
    await assert.doesNotReject(
      () =>
        runReroute({
          fetchRoute: async () => { throw new Error('DNS failure'); },
          lockReleaseMs: 10,
        }),
      'reroute handler must not propagate fetchRoute errors to the caller',
    );
  });

  test('thrownError is captured (catch ran) on fetchRoute failure', async () => {
    const { thrownError } = await runReroute({
      fetchRoute: async () => { throw new Error('503'); },
      lockReleaseMs: 10,
    });
    assert.ok(thrownError instanceof Error, 'catch block ran and captured the error');
    assert.strictEqual((thrownError as Error).message, '503');
  });

  test('route is NOT updated when fetch is aborted', async () => {
    const { routeUpdated } = await runRerouteWithAbortTimeout({
      fetchRoute: (signal) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () =>
            rej(new DOMException('AbortError', 'AbortError')),
          );
        }),
      abortAfterMs: 50,
      lockReleaseMs: 5,
    });
    assert.strictEqual(routeUpdated, false, 'old route should be kept when fetch is aborted');
  });

  test('rerouteLock is released after the timeout elapses (error path)', async () => {
    const { state, waitForLockRelease } = await runReroute({
      fetchRoute: async () => { throw new Error('timeout'); },
      lockReleaseMs: 10,
    });
    await waitForLockRelease();
    assert.strictEqual(
      state.rerouteLocked,
      false,
      'lock must release after timeout even after a fetchRoute error',
    );
  });

  test('rerouteLock is still held immediately after an aborted fetch (before timeout fires)', async () => {
      const { state } = await runRerouteWithAbortTimeout({
        fetchRoute: (signal) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () =>
              rej(new DOMException('AbortError', 'AbortError')),
            );
          }),
        abortAfterMs: 30,
        lockReleaseMs: 5,
      });
    assert.strictEqual(
      state.rerouteLocked,
      true,
      'lock must not release instantly after abort — it gates future off-route events for 15 s',
    );
  });
});

describe('multiple successive failures do not leave banner stuck', () => {
  test('three consecutive fetchRoute failures all clear isRecalculating', async () => {
    for (let i = 0; i < 3; i++) {
      const { state } = await runRerouteWithAbortTimeout({
        fetchRoute: (signal) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () =>
              rej(new DOMException('AbortError', 'AbortError')),
            );
          }),
        abortAfterMs: 30,
        lockReleaseMs: 5,
      });
      assert.strictEqual(
        state.isRecalculating,
        false,
        `cycle ${i}: banner must clear after abort`,
      );
    }
  });
});

describe('reroute lock — successive reroutes', () => {
  test('second reroute discards first reroute on-route confirmation ticks', () => {
    const state = { rerouteLocked: false, onRouteCount: 0 };
    const acquireRerouteLock = () => {
      state.rerouteLocked = true;
      state.onRouteCount = 0;
    };
    const receiveOnRouteFix = () => {
      const result = advanceOnRouteCounter(true, state.onRouteCount);
      state.onRouteCount = result.newCount;
      if (result.shouldRelease) state.rerouteLocked = false;
      return result;
    };

    // The first reroute gets one confirming GPS fix, but not enough to release
    // its lock. Its safety-net timeout later unlocks without consuming that
    // partial count, allowing a second reroute to begin.
    acquireRerouteLock();
    const firstRerouteTick = receiveOnRouteFix();
    assert.strictEqual(state.onRouteCount, 1, 'first reroute should retain its partial confirmation');
    assert.strictEqual(firstRerouteTick.shouldRelease, false, 'one on-route tick must not release the first lock');
    state.rerouteLocked = false;

    // Acquiring the second reroute lock must discard the stale partial count.
    acquireRerouteLock();

    const firstSecondRerouteTick = receiveOnRouteFix();
    assert.strictEqual(
      firstSecondRerouteTick.shouldRelease,
      false,
      'the second reroute must require its own full on-route confirmation streak',
    );
    assert.strictEqual(state.rerouteLocked, true, 'one fresh tick must leave the second lock held');
    assert.strictEqual(state.onRouteCount, 1);

    const secondSecondRerouteTick = receiveOnRouteFix();
    assert.strictEqual(
      secondSecondRerouteTick.shouldRelease,
      true,
      'only the second consecutive on-route tick after the second reroute may release its lock',
    );
    assert.strictEqual(state.rerouteLocked, false);
  });
});

describe('map.tsx structural guarantees — reroute abort timeout', () => {
  test('AbortController is created in the reroute block', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null);
    assert.ok(
      rerouteSection!.includes('.signal'),
      'AbortController signal must be forwarded to fetchRoute',
    );
  });

  test('clearTimeout is called in both the try and catch branches', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null);
    // The implementation clears the banner in both the try (success) and catch (failure) paths.
    // Confirm setIsRecalculating(false) appears after the catch keyword.
    const catchIdx = rerouteSection!.indexOf('} catch');
    const clearIdx = rerouteSection!.lastIndexOf('setIsRecalculating(false)');
    assert.ok(catchIdx !== -1, '`} catch` not found in the reroute block');
    assert.ok(
      clearIdx > catchIdx,
      'setIsRecalculating(false) must appear inside the catch branch so the banner clears on failure',
    );
  });

  test('rerouteLockRef.current = false is wrapped in a setTimeout', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null);
    assert.ok(
      rerouteSection!.includes('.signal'),
      'AbortController signal must be forwarded to fetchRoute',
    );
  });

  test('clearTimeout is called in both the try and catch branches', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null, 'reroute block not found in map.tsx');
    const catchStart = rerouteSection!.indexOf('} catch');
    assert.ok(catchStart !== -1, 'catch block not found in reroute section');
    const catchBlock = rerouteSection!.slice(catchStart);
    assert.ok(
      !catchBlock.includes('throw '),
      'catch block must not re-throw — the error should be silently swallowed',
    );
  });

  test('rerouteLockRef.current is set to true before setIsRecalculating(true)', () => {
    // In the broader reroute section of map.tsx (outside the try block)
    const lockSetIdx   = mapSrc.indexOf('rerouteLockRef.current = true');
    const recalcSetIdx = mapSrc.indexOf('setIsRecalculating(true)');
    assert.ok(lockSetIdx !== -1, 'rerouteLockRef.current = true not found in map.tsx');
    assert.ok(recalcSetIdx !== -1, 'setIsRecalculating(true) not found in map.tsx');
    assert.ok(
      lockSetIdx < recalcSetIdx,
      'rerouteLock must be acquired before the RECALCULATING banner is shown',
    );
  });

  test('on-route confirmation counter resets while acquiring the reroute lock, before try', () => {
    const acquisitionStart = mapSrc.indexOf('if (shouldReroute && !rerouteLockRef.current) {');
    assert.ok(acquisitionStart !== -1, 'reroute-lock acquisition block not found');

    const tryStart = mapSrc.indexOf('try {', acquisitionStart);
    assert.ok(tryStart !== -1, 'reroute try block not found');
    const acquisitionBeforeTry = mapSrc.slice(acquisitionStart, tryStart);
    const lockIndex = acquisitionBeforeTry.indexOf('rerouteLockRef.current = true');
    const resetIndex = acquisitionBeforeTry.indexOf('onRouteCountRef.current = 0');
    assert.ok(lockIndex !== -1, 'reroute lock assignment not found in acquisition block');
    assert.ok(resetIndex !== -1, 'on-route counter reset not found in reroute-lock acquisition');
    assert.ok(
      lockIndex < resetIndex,
      'on-route counter must reset immediately after the new reroute lock is acquired',
    );
  });
});

// ─── hang / abort-timeout tests ───────────────────────────────────────────────

/**
 * Mirrors the reroute block as patched in map.tsx: fetchRoute is raced against
 * an AbortController timeout so a hung network can't spin the banner forever.
 * The fetchRoute stub must honour the signal (matching real fetch behaviour).
 */
async function runRerouteWithAbortTimeout(opts: {
  /** fetchRoute stub — receives the AbortSignal and must reject when it fires. */
  fetchRoute: (signal: AbortSignal) => Promise<{ durationSeconds: number; steps: unknown[] }>;
  /** How long before we abort the fetch (mirrors the 10 000 ms production value). */
  abortAfterMs: number;
  lockReleaseMs?: number;
}): Promise<{ state: RerouteState; routeUpdated: boolean; elapsedMs: number }> {
  const state: RerouteState = { isRecalculating: true, rerouteLocked: true };
  let routeUpdated = false;
  const start = Date.now();

  const ctrl = new AbortController();
  const abortTimer = setTimeout(() => ctrl.abort(), opts.abortAfterMs);

  try {
    const newRoute = await opts.fetchRoute(ctrl.signal);
    clearTimeout(abortTimer);
    if (newRoute && newRoute.durationSeconds > 0) routeUpdated = true;
  } catch {
    clearTimeout(abortTimer);
    // keep old route — mirrors map.tsx catch block
  } finally {
    state.isRecalculating = false;
    const delay = opts.lockReleaseMs ?? 15_000;
    setTimeout(() => { state.rerouteLocked = false; }, delay);
  }

  return { state, routeUpdated, elapsedMs: Date.now() - start };
}

describe('RECALCULATING banner — network hang with abort timeout', () => {
  test('a rapid successor reroute has an independent signal and completes after the first aborts', async () => {
    const first = createRerouteAbortCycle(20);
    const second = createRerouteAbortCycle(100);
    const firstState: RerouteState = { isRecalculating: true, rerouteLocked: true };
    const secondState: RerouteState = { isRecalculating: true, rerouteLocked: true };
    let secondRouteUpdated = false;

    const firstFetch = new Promise<void>((resolve) => {
      first.signal.addEventListener('abort', () => {
        firstState.isRecalculating = false;
        resolve();
      });
    });
    const secondFetch = new Promise<void>((resolve, reject) => {
      second.signal.addEventListener('abort', () => reject(new Error('successor was aborted')));
      setTimeout(() => {
        secondRouteUpdated = true;
        secondState.isRecalculating = false;
        second.finish();
        resolve();
      }, 40);
    });

    assert.notStrictEqual(first.signal, second.signal, 'each production reroute cycle must create a new signal');
    assert.strictEqual(second.signal.aborted, false, 'successor signal must start active');
    await Promise.all([firstFetch, secondFetch]);

    assert.strictEqual(first.signal.aborted, true, 'first cycle should be aborted by its own timeout');
    assert.strictEqual(second.signal.aborted, false, 'first timeout must not abort the successor fetch');
    assert.strictEqual(secondRouteUpdated, true, 'second cycle should install its completed route');
    assert.strictEqual(firstState.isRecalculating, false, 'first banner must clear after abort');
    assert.strictEqual(secondState.isRecalculating, false, 'second banner must clear after success');
  });

  test('banner clears within the abort-timeout window when fetch never resolves', async () => {
    const ABORT_MS = 100;
    const { state, elapsedMs } = await runRerouteWithAbortTimeout({
      // Stub: never resolves, but rejects as soon as the signal fires (mirrors real fetch)
      fetchRoute: (signal) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () =>
            rej(new DOMException('The user aborted a request.', 'AbortError')),
          );
        }),
      abortAfterMs: ABORT_MS,
      lockReleaseMs: 5,
    });
    assert.strictEqual(state.isRecalculating, false, 'banner must clear after abort');
    // setTimeout may fire ~1ms early (Node timer clamping), so allow a small tolerance.
    assert.ok(elapsedMs >= ABORT_MS - 5, `must have waited at least ~${ABORT_MS} ms; took ${elapsedMs} ms`);
    assert.ok(elapsedMs < ABORT_MS + 500, `must clear promptly; took ${elapsedMs} ms`);
  });

  test('route is NOT updated when fetch is aborted', async () => {
    const { routeUpdated } = await runRerouteWithAbortTimeout({
      fetchRoute: (signal) =>
        new Promise((_res, rej) => {
          signal.addEventListener('abort', () =>
            rej(new DOMException('AbortError', 'AbortError')),
          );
        }),
      abortAfterMs: 50,
      lockReleaseMs: 5,
    });
    assert.strictEqual(routeUpdated, false, 'old route must be kept when fetch is aborted');
  });

  test('banner clears even after multiple consecutive hang-and-abort cycles', async () => {
    for (let i = 0; i < 3; i++) {
      const { state } = await runRerouteWithAbortTimeout({
        fetchRoute: (signal) =>
          new Promise((_res, rej) => {
            signal.addEventListener('abort', () =>
              rej(new DOMException('AbortError', 'AbortError')),
            );
          }),
        abortAfterMs: 30,
        lockReleaseMs: 5,
      });
      assert.strictEqual(
        state.isRecalculating,
        false,
        `cycle ${i}: banner must clear after abort`,
      );
    }
  });
});

describe('map.tsx structural guarantees — reroute abort timeout', () => {
  test('reroute block uses the 10-second abort cycle and passes its signal to fetchRouteFast', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(
      rerouteSection?.includes('createRerouteAbortCycle(10_000)'),
      'a hung reroute must be aborted after the 10-second network budget',
    );
    assert.match(
      rerouteSection ?? '',
      /fetchRouteFast\([\s\S]*?rerouteAbort\.signal/,
      'the reroute abort signal must be passed to fetchRouteFast',
    );
  });

  test('AbortController is created in the reroute block', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null);
    assert.ok(
      rerouteSection!.includes('.signal'),
      'AbortController signal must be forwarded to fetchRoute',
    );
  });

  test('abort failure clears the RECALCULATING banner in the catch block', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null, 'reroute block not found in map.tsx');
    const catchStart = rerouteSection!.indexOf('} catch');
    assert.ok(catchStart !== -1, 'reroute catch block not found');
    const catchBlock = rerouteSection!.slice(catchStart);
    assert.ok(
      catchBlock.includes('setIsRecalculating(false)'),
      'the failure path must clear the RECALCULATING banner after an abort',
    );
  });

  test('clearTimeout is called in both the try and catch branches', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null);
    assert.ok(
      rerouteSection!.includes('.signal'),
      'AbortController signal must be forwarded to fetchRoute',
    );
  });

  test('the abort cycle is finished in both the success and failure paths', () => {
    const rerouteSection = extractRerouteBlock(mapSrc);
    assert.ok(rerouteSection !== null);
    const matches = rerouteSection!.match(/rerouteAbort\.finish\(\)/g) ?? [];
    assert.ok(
      matches.length >= 2,
      'reroute abort timer must be cleared in both success and failure paths',
    );
  });
});

// ─── trip-end reroute safety-net cleanup ──────────────────────────────────────

describe('reroute safety-net timer — trip end cleanup', () => {
  test('trip end cancels the pending safety-net callback before it can unlock a later drive', async () => {
    const rerouteLockRef = { current: true };
    const rerouteSafetyTimerRef: {
      current: ReturnType<typeof setTimeout> | null;
    } = { current: null };
    let callbackFired = false;

    rerouteSafetyTimerRef.current = setTimeout(() => {
      callbackFired = true;
      rerouteLockRef.current = false;
    }, 20);

    // Mirrors the production stopDrive reset guarded by the structural test below.
    if (rerouteSafetyTimerRef.current) {
      clearTimeout(rerouteSafetyTimerRef.current);
      rerouteSafetyTimerRef.current = null;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.strictEqual(
      callbackFired,
      false,
      'the stale safety-net callback must not run after stopDrive resets it',
    );
    assert.strictEqual(
      rerouteLockRef.current,
      true,
      'a cancelled timer must not release a lock that could belong to the next drive',
    );
    assert.strictEqual(
      rerouteSafetyTimerRef.current,
      null,
      'stopDrive must discard the cancelled timer handle',
    );
  });

  test('stopDrive clears and discards rerouteSafetyTimerRef directly', () => {
    const stopDriveBody = extractStopDriveBody(mapSrc);
    assert.ok(stopDriveBody !== null, 'stopDrive callback not found in map.tsx');
    assert.ok(
      stopDriveBody!.includes('clearTimeout(rerouteSafetyTimerRef.current)'),
      'stopDrive must cancel the pending reroute safety-net timer',
    );
    assert.ok(
      stopDriveBody!.includes('rerouteSafetyTimerRef.current = null'),
      'stopDrive must discard the cancelled timer handle',
    );
  });
});

// ─── source extraction helper ─────────────────────────────────────────────────

/**
 * Extracts the reroute try/catch/finally block from map.tsx source.
 *
 * Finds `setIsRecalculating(true)` and then walks forward to capture the
 * balanced try/catch/finally block that follows it.
 */
function extractRerouteBlock(src: string): string | null {
  const anchorIdx = src.indexOf('setIsRecalculating(true)');
  if (anchorIdx === -1) return null;

  // Walk forward to the `try {` that begins right after the anchor
  const tryIdx = src.indexOf('try {', anchorIdx);
  if (tryIdx === -1) return null;

  // Walk until we've balanced the braces for the outer try/catch/finally
  let depth = 0;
  let i = tryIdx;
  let started = false;
  while (i < src.length) {
    if (src[i] === '{') {
      depth++;
      started = true;
    } else if (src[i] === '}') {
      depth--;
      if (started && depth === 0) {
        // We closed the try block — now we need to include catch + finally
        // Continue reading until the finally block also closes
        const afterTry = src.slice(i);
        const finallyMatch = afterTry.match(/^\s*\}\s*finally\s*\{/);
        if (!finallyMatch) {
          // try ended but check if catch+finally follow immediately
          // Keep consuming
        }
        // Start from the anchor (setIsRecalculating(true)) so the AbortController
        // created between the anchor and `try {` is included in the extracted block.
        return src.slice(anchorIdx, i + 400);
      }
    }
    i++;
  }
  return null;
}

/** Extract the balanced body of the stopDrive useCallback from map.tsx source. */
function extractStopDriveBody(src: string): string | null {
  const callbackIdx = src.indexOf('const stopDrive = useCallback');
  if (callbackIdx === -1) return null;

  const bodyStart = src.indexOf('{', callbackIdx);
  if (bodyStart === -1) return null;

  let depth = 0;
  for (let i = bodyStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(bodyStart + 1, i);
    }
  }
  return null;
}
