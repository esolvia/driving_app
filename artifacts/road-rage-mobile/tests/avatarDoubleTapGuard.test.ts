/**
 * Task #530 — rapid double-tap on the same character must NOT open two
 * overlapping avatar sessions.
 *
 * The old guard relied only on the `avatarStarting` React state, which may
 * not have flushed between two rapid taps: both closures see
 * avatarStarting === false, both proceed, and two createAvatarSession()
 * calls hit the server (only the second's sessionId tracked for cleanup —
 * the first is stopped only via the stale-generation path, after having
 * been created).
 *
 * The fix is a synchronous ref (`avatarStartingRef`) set to true BEFORE any
 * await, so the second tap is fully dropped and never calls the server.
 *
 * Two layers tested:
 *   1. Source-level wiring — asserts the map.tsx lines implementing the
 *      synchronous guard exist and are ordered correctly:
 *        • avatarStartingRef = useRef<boolean>(false)
 *        • guard checks avatarStartingRef.current before proceeding
 *        • ref set true before the createAvatarSession await
 *        • ref cleared in the finally block (gen-guarded) and in close()
 *   2. Behavioral mirror — reproduces handleAvatarOpen's guard/await shape
 *      with a fake createAvatarSession, proving a state-only guard admits a
 *      double-tap while the ref guard drops it (exactly one server call).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── source-level wiring assertions ───────────────────────────────────────────

test('map.tsx declares avatarStartingRef as a boolean ref initialised to false', () => {
  assert.ok(
    mapSrc.includes('avatarStartingRef = useRef<boolean>(false)'),
    'Expected: avatarStartingRef = useRef<boolean>(false) in map.tsx',
  );
});

test('handleAvatarOpen guard checks avatarStartingRef.current synchronously', () => {
  assert.ok(
    /if\s*\(avatarStartingRef\.current\s*\|\|\s*avatarStarting\)\s*return;/.test(mapSrc),
    'Expected guard: if (avatarStartingRef.current || avatarStarting) return; — ' +
      'the ref must be part of the in-flight check, not just React state',
  );
});

test('avatarStartingRef is set true before the createAvatarSession await', () => {
  const setTrue = mapSrc.indexOf('avatarStartingRef.current = true;');
  const awaitCall = mapSrc.indexOf('await createAvatarSession(');
  assert.ok(setTrue !== -1, 'Expected: avatarStartingRef.current = true; in handleAvatarOpen');
  assert.ok(awaitCall !== -1, 'Expected: await createAvatarSession( in handleAvatarOpen');
  assert.ok(
    setTrue < awaitCall,
    'avatarStartingRef.current = true must be set BEFORE awaiting createAvatarSession — ' +
      'otherwise a second tap during the await still passes the guard',
  );
});

test('avatarStartingRef is cleared in the gen-guarded finally block', () => {
  assert.ok(
    /if\s*\(avatarOpenGenRef\.current === gen\)\s*\{\s*\n\s*avatarStartingRef\.current = false;/.test(
      mapSrc,
    ),
    'Expected the finally block to clear avatarStartingRef.current = false under ' +
      'the avatarOpenGenRef.current === gen guard',
  );
});

test('handleAvatarClose clears avatarStartingRef so a fresh open is not blocked', () => {
  const closeStart = mapSrc.indexOf('const handleAvatarClose = useCallback');
  assert.ok(closeStart !== -1, 'handleAvatarClose must exist');
  const closeBody = mapSrc.slice(closeStart, closeStart + 800);
  assert.ok(
    closeBody.includes('avatarStartingRef.current = false;'),
    'handleAvatarClose must reset avatarStartingRef.current = false',
  );
});

// ── behavioral mirror ────────────────────────────────────────────────────────
// Mirrors handleAvatarOpen's guard/await shape. `stateStarting` models React
// state that has NOT flushed between two same-tick taps (stays false for both).

function makeHarness() {
  let serverSessions = 0;
  let stopped = 0;
  const createAvatarSession = async () => {
    serverSessions += 1;
    await new Promise((r) => setTimeout(r, 10)); // simulate network
    return { sessionId: `s${serverSessions}` };
  };
  const stopAvatarSession = async (_sid: string) => {
    stopped += 1;
  };
  return {
    counts: () => ({ serverSessions, stopped }),
    createAvatarSession,
    stopAvatarSession,
  };
}

test('state-only guard admits a rapid double-tap (documents the bug)', async () => {
  const h = makeHarness();
  const stateStarting = false; // React state not yet flushed for either tap
  let gen = 0;
  const open = async () => {
    if (stateStarting) return; // old guard — both taps pass
    const myGen = ++gen;
    const session = await h.createAvatarSession();
    if (gen !== myGen) {
      await h.stopAvatarSession(session.sessionId);
      return;
    }
  };
  await Promise.all([open(), open()]);
  const { serverSessions } = h.counts();
  assert.equal(
    serverSessions,
    2,
    'Without the ref guard, both taps reach the server — this is the race the ref fixes',
  );
});

test('ref guard fully drops the second tap — exactly one server session', async () => {
  const h = makeHarness();
  const startingRef = { current: false };
  const stateStarting = false;
  let gen = 0;
  const open = async () => {
    if (startingRef.current || stateStarting) return; // fixed guard
    const myGen = ++gen;
    startingRef.current = true;
    try {
      const session = await h.createAvatarSession();
      if (gen !== myGen) {
        await h.stopAvatarSession(session.sessionId);
        return;
      }
    } finally {
      if (gen === myGen) startingRef.current = false;
    }
  };
  await Promise.all([open(), open()]);
  const { serverSessions, stopped } = h.counts();
  assert.equal(serverSessions, 1, 'Second tap must be fully dropped — one server session only');
  assert.equal(stopped, 0, 'No orphan cleanup needed — the second call never started');
});

test('ref guard clears after completion so a later deliberate open works', async () => {
  const h = makeHarness();
  const startingRef = { current: false };
  let gen = 0;
  const open = async () => {
    if (startingRef.current) return;
    const myGen = ++gen;
    startingRef.current = true;
    try {
      await h.createAvatarSession();
    } finally {
      if (gen === myGen) startingRef.current = false;
    }
  };
  await open();
  assert.equal(startingRef.current, false, 'guard must clear after the open completes');
  await open();
  assert.equal(h.counts().serverSessions, 2, 'a sequential second open must still succeed');
});

test('ref guard clears even when createAvatarSession rejects', async () => {
  const startingRef = { current: false };
  let gen = 0;
  const open = async () => {
    if (startingRef.current) return;
    const myGen = ++gen;
    startingRef.current = true;
    try {
      await Promise.reject(new Error('offline'));
    } catch {
      // speak(AVATAR_OFFLINE_QUIP) path
    } finally {
      if (gen === myGen) startingRef.current = false;
    }
  };
  await open();
  assert.equal(startingRef.current, false, 'a failed open must not wedge the guard shut');
});
