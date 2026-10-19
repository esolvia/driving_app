/**
 * Reconnect-loop face restoration test (#550) — runs the REAL
 * hooks/useAvatarReconnect.ts against a mocked 'react' (minimal hook runtime)
 * and a mocked lib/avatarApi.
 *
 * What a regression here means: after a poll-dead → reconnect cycle the app
 * would call createAvatarSession(undefined) and the server would hand back
 * its default face (Anastasia) instead of the driver's chosen companion.
 *
 * Requires node's module mocking, so it is run via:
 *   node --experimental-test-module-mocks --import tsx --test <this file>
 * The wrapper in avatarReconnectFace.test.ts spawns that command, keeping the
 * standard `tsx --test tests/*.test.ts` runner working unchanged.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// ── minimal React hook runtime ───────────────────────────────────────────────
// Just enough to drive useAvatarReconnect: useReducer / useEffect / useRef /
// useCallback with dependency-diffed effects and synchronous re-render loops.

type Cell =
  | { kind: 'ref'; ref: { current: unknown } }
  | { kind: 'reducer'; state: unknown; dispatch: (a: unknown) => void }
  | { kind: 'effect'; deps: unknown[] | undefined; cleanup: (() => void) | void }
  | { kind: 'callback'; fn: unknown };

let cells: Cell[] = [];
let cursor = 0;
let needsRender = false;
let pendingEffects: (() => void)[] = [];

function useRef(init: unknown) {
  const i = cursor++;
  if (!cells[i]) cells[i] = { kind: 'ref', ref: { current: init } };
  return (cells[i] as Extract<Cell, { kind: 'ref' }>).ref;
}

function useReducer(reducer: (s: unknown, a: unknown) => unknown, init: unknown) {
  const i = cursor++;
  if (!cells[i]) {
    const cell: Extract<Cell, { kind: 'reducer' }> = {
      kind: 'reducer',
      state: init,
      dispatch: (action: unknown) => {
        cell.state = reducer(cell.state, action);
        needsRender = true;
      },
    };
    cells[i] = cell;
  }
  const cell = cells[i] as Extract<Cell, { kind: 'reducer' }>;
  return [cell.state, cell.dispatch];
}

function depsChanged(a: unknown[] | undefined, b: unknown[] | undefined): boolean {
  if (a === undefined || b === undefined) return true;
  if (a.length !== b.length) return true;
  return a.some((v, i) => !Object.is(v, b[i]));
}

function useEffect(fn: () => void | (() => void), deps?: unknown[]) {
  const i = cursor++;
  const prev = cells[i] as Extract<Cell, { kind: 'effect' }> | undefined;
  if (!prev || depsChanged(prev.deps, deps)) {
    const cell: Extract<Cell, { kind: 'effect' }> = {
      kind: 'effect',
      deps,
      cleanup: prev?.cleanup,
    };
    cells[i] = cell;
    pendingEffects.push(() => {
      if (typeof cell.cleanup === 'function') cell.cleanup();
      cell.cleanup = fn();
    });
  }
}

function useCallback(fn: unknown, _deps?: unknown[]) {
  const i = cursor++;
  if (!cells[i]) cells[i] = { kind: 'callback', fn };
  else (cells[i] as Extract<Cell, { kind: 'callback' }>).fn = fn;
  return (cells[i] as Extract<Cell, { kind: 'callback' }>).fn;
}

mock.module('react', {
  namedExports: { useRef, useReducer, useEffect, useCallback },
  defaultExport: { useRef, useReducer, useEffect, useCallback },
});

// ── avatarApi mock ───────────────────────────────────────────────────────────

const createCalls: unknown[] = [];
let aliveResponse = true;
let reconnectSessionCounter = 0;

mock.module('../lib/avatarApi', {
  namedExports: {
    getAvatarStatus: async (_sessionId: string) => aliveResponse,
    createAvatarSession: async (avatarId?: string) => {
      createCalls.push(avatarId);
      reconnectSessionCounter += 1;
      return {
        sessionId: `sess-reconnect-${reconnectSessionCounter}`,
        viewerUrl: `https://example.test/viewer?n=${reconnectSessionCounter}`,
      };
    },
    stopAvatarSession: async (_sessionId: string) => {},
  },
});

// No top-level await (tsx transforms this file to CJS); resolve inside tests.
const hookPromise = import('../hooks/useAvatarReconnect');
const reconnectLibPromise = import('../lib/avatarReconnect');

// ── harness ──────────────────────────────────────────────────────────────────

let hookResult: any;
let renderFn: (() => void) | null = null;

/** Render (and re-render while dispatches are pending). */
function render(component: () => unknown): void {
  // Fresh hook instance per render() call (each test mounts its own hook).
  cells = [];
  needsRender = false;
  renderFn = () => {
    let guard = 0;
    do {
      if (++guard > 50) throw new Error('render loop did not settle');
      needsRender = false;
      cursor = 0;
      pendingEffects = [];
      hookResult = component();
      const effects = pendingEffects;
      pendingEffects = [];
      for (const e of effects) e();
    } while (needsRender);
  };
  renderFn();
}

/** Drain microtasks and re-render until the machine settles. */
async function settle(rounds = 10): Promise<void> {
  for (let r = 0; r < rounds; r++) {
    await new Promise((res) => setImmediate(res));
    if (needsRender) renderFn!();
  }
}

// ── the test ─────────────────────────────────────────────────────────────────

test('poll-dead → reconnect calls createAvatarSession with the SAME avatar id, not undefined', async (t) => {
  const { useAvatarReconnect } = await hookPromise;
  const { POLL_INTERVAL_MS } = await reconnectLibPromise;

  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });

  const CHOSEN_AVATAR_ID = 'avatar-buddy-concrete-id';
  const avatarIdRef = { current: CHOSEN_AVATAR_ID };
  const sessionUpdates: Array<{ viewerUrl: string; sessionId: string }> = [];
  let offlineFired = 0;

  render(() =>
    useAvatarReconnect({
      onOffline: () => {
        offlineFired += 1;
      },
      onSessionUpdate: (viewerUrl: string, sessionId: string) => {
        sessionUpdates.push({ viewerUrl, sessionId });
      },
      avatarIdRef,
    }),
  );

  assert.strictEqual(hookResult.phase, 'idle');

  // Open with the initial session (created outside the hook).
  hookResult.open('sess-initial');
  renderFn!();
  assert.strictEqual(hookResult.phase, 'polling');
  assert.strictEqual(createCalls.length, 0, 'opening must not create a session');

  // First poll: still alive.
  aliveResponse = true;
  t.mock.timers.tick(POLL_INTERVAL_MS);
  await settle();
  assert.strictEqual(hookResult.phase, 'polling');

  // Next poll: server says the session is dead → reconnect fires.
  aliveResponse = false;
  t.mock.timers.tick(POLL_INTERVAL_MS);
  await settle();

  assert.strictEqual(createCalls.length, 1, 'reconnect must call createAvatarSession once');
  assert.notStrictEqual(
    createCalls[0],
    undefined,
    'reconnect must NOT call createAvatarSession(undefined) — that restores the server default face (Anastasia)',
  );
  assert.strictEqual(
    createCalls[0],
    CHOSEN_AVATAR_ID,
    'reconnect must reuse the exact avatar id from avatarIdRef so the same face comes back',
  );

  // And the machine recovered with the new session.
  assert.strictEqual(hookResult.phase, 'polling', 'reconnect_ok must return to polling');
  assert.strictEqual(hookResult.sessionId, 'sess-reconnect-1');
  assert.deepStrictEqual(sessionUpdates, [
    { viewerUrl: 'https://example.test/viewer?n=1', sessionId: 'sess-reconnect-1' },
  ]);
  assert.strictEqual(offlineFired, 0, 'a successful reconnect must not fire onOffline');
});

test('reconnect reads avatarIdRef LIVE — a mid-session face change is honored on the next reconnect', async (t) => {
  const { useAvatarReconnect } = await hookPromise;
  const { POLL_INTERVAL_MS } = await reconnectLibPromise;

  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });

  const avatarIdRef = { current: 'avatar-first-face' };
  render(() =>
    useAvatarReconnect({
      onOffline: () => {},
      onSessionUpdate: () => {},
      avatarIdRef,
    }),
  );

  const before = createCalls.length;
  hookResult.open('sess-2');
  renderFn!();

  // Face changes mid-session (ref updated by the caller).
  avatarIdRef.current = 'avatar-second-face';

  aliveResponse = false;
  t.mock.timers.tick(POLL_INTERVAL_MS);
  await settle();

  assert.strictEqual(createCalls.length, before + 1);
  assert.strictEqual(
    createCalls[before],
    'avatar-second-face',
    'the reconnect must read the CURRENT ref value, not a value frozen at hook mount',
  );
});
