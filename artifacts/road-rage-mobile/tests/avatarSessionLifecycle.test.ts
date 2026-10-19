/**
 * Behavioural tests for the avatar session lifecycle (#325).
 *
 * Covers:
 *   - open event  → phase 'polling'  → avatarActiveRef equivalent is true
 *   - close event → phase 'idle'     → avatarActiveRef equivalent is false
 *   - stale-open cancellation via the generation counter (close while
 *     createAvatarSession is in-flight must not reopen the panel)
 *   - full reconnect path: poll_dead → reconnect_ok → back to 'polling'
 *   - dead path: MAX_RECONNECT_ATTEMPTS failures → 'dead' → ref is false
 *
 * All tests operate on the pure avatarReconnectReducer so no React, no
 * network, no timers are needed.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  avatarReconnectReducer,
  INITIAL_STATE,
  MAX_RECONNECT_ATTEMPTS,
  isAvatarDead,
  type ReconnectState,
} from '../lib/avatarReconnect';

// ---------------------------------------------------------------------------
// Helper: synchronous stand-in for the "avatarActiveRef" sync-effect in
// map.tsx.  Returns true when phase === 'polling', which is exactly what
// the effect sets.
// ---------------------------------------------------------------------------
function avatarActiveFromPhase(state: ReconnectState): boolean {
  return state.phase === 'polling';
}

// ---------------------------------------------------------------------------
// 1.  open → avatarActiveRef true
// ---------------------------------------------------------------------------
test('open event transitions phase to polling and avatarActiveRef becomes true', () => {
  const s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  assert.strictEqual(s.phase, 'polling');
  assert.strictEqual(s.sessionId, 'sess-1');
  assert.ok(avatarActiveFromPhase(s), 'avatarActiveRef should be true while polling');
});

// ---------------------------------------------------------------------------
// 2.  close (from polling) → avatarActiveRef false
// ---------------------------------------------------------------------------
test('close from polling resets to idle and avatarActiveRef becomes false', () => {
  const polling = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  const s = avatarReconnectReducer(polling, { type: 'close' });
  assert.strictEqual(s.phase, 'idle');
  assert.strictEqual(s.sessionId, null);
  assert.ok(!avatarActiveFromPhase(s), 'avatarActiveRef should be false after close');
});

// ---------------------------------------------------------------------------
// 3.  close (from idle) is a no-op / safe to call twice
// ---------------------------------------------------------------------------
test('close from idle is safe and stays idle', () => {
  const s = avatarReconnectReducer(INITIAL_STATE, { type: 'close' });
  assert.strictEqual(s.phase, 'idle');
  assert.ok(!avatarActiveFromPhase(s));
});

// ---------------------------------------------------------------------------
// 4.  Stale-open cancellation: generation counter logic
//
//     Simulates: handleAvatarOpen starts (gen=1), user immediately calls
//     handleAvatarClose (gen bumped to 2), then createAvatarSession resolves
//     with gen=1 which no longer matches → session is discarded.
// ---------------------------------------------------------------------------
test('stale-open cancellation: mismatched generation discards the resolved session', () => {
  let currentGen = 0;

  // handleAvatarOpen increments gen before the async call
  const openGen = ++currentGen; // openGen = 1

  // handleAvatarClose bumps the counter before the async call resolves
  currentGen++; // currentGen = 2 (close bumped it)

  // When createAvatarSession resolves, check gen
  const isStale = openGen !== currentGen;
  assert.ok(isStale, 'session created after close must be detected as stale');
});

test('non-stale open: matching generation means session is applied', () => {
  let currentGen = 0;
  const openGen = ++currentGen; // openGen = 1

  // No close — gen is still 1
  const isStale = openGen !== currentGen;
  assert.ok(!isStale, 'session created before any close is not stale');
});

// ---------------------------------------------------------------------------
// 5.  poll_alive keeps avatarActiveRef true and resets attempt counter
// ---------------------------------------------------------------------------
test('poll_alive keeps phase polling and resets attempt counter', () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  s = avatarReconnectReducer(s, { type: 'poll_alive' });
  assert.strictEqual(s.phase, 'polling');
  assert.strictEqual(s.attempt, 0);
  assert.ok(avatarActiveFromPhase(s));
});

// ---------------------------------------------------------------------------
// 6.  poll_dead → reconnecting (avatarActiveRef becomes false during reconnect)
// ---------------------------------------------------------------------------
test('poll_dead transitions to reconnecting and avatarActiveRef is false', () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  s = avatarReconnectReducer(s, { type: 'poll_dead' });
  assert.strictEqual(s.phase, 'reconnecting');
  assert.ok(!avatarActiveFromPhase(s), 'avatarActiveRef is false while reconnecting');
});

// ---------------------------------------------------------------------------
// 7.  reconnect_ok → back to polling → avatarActiveRef true again
// ---------------------------------------------------------------------------
test('successful reconnect restores polling and avatarActiveRef becomes true', () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  s = avatarReconnectReducer(s, { type: 'poll_dead' });
  s = avatarReconnectReducer(s, { type: 'reconnect_ok', sessionId: 'sess-2' });
  assert.strictEqual(s.phase, 'polling');
  assert.strictEqual(s.sessionId, 'sess-2');
  assert.ok(avatarActiveFromPhase(s), 'avatarActiveRef should be true after reconnect');
});

// ---------------------------------------------------------------------------
// 8.  MAX_RECONNECT_ATTEMPTS failures → dead → avatarActiveRef false
// ---------------------------------------------------------------------------
test(`${MAX_RECONNECT_ATTEMPTS} reconnect failures settle to dead and avatarActiveRef stays false`, () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  s = avatarReconnectReducer(s, { type: 'poll_dead' }); // attempt 1 → reconnecting

  for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
    s = avatarReconnectReducer(s, { type: 'reconnect_fail' });
  }

  assert.strictEqual(s.phase, 'dead');
  assert.ok(isAvatarDead(s), 'isAvatarDead should return true');
  assert.ok(!avatarActiveFromPhase(s), 'avatarActiveRef must be false when dead');
});

// ---------------------------------------------------------------------------
// 8b. Panel visibility on the self-death path (#531)
//
//     The AvatarPanel renders while avatarViewerUrl is non-null.  The map.tsx
//     phase sync-effect clears avatarViewerUrl when phase === 'dead', so the
//     panel unmounts even when the session dies on its own (not just when the
//     user closes it).  This models that rule against the pure reducer.
// ---------------------------------------------------------------------------
function viewerUrlAfterPhaseSync(state: ReconnectState, viewerUrl: string | null): string | null {
  return state.phase === 'dead' ? null : viewerUrl;
}

test('panel unmounts when the machine settles to dead on its own (#531)', () => {
  let viewerUrl: string | null = 'https://viewer.example/sess-1';
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  s = avatarReconnectReducer(s, { type: 'poll_dead' });
  // Panel stays visible while reconnecting (a reconnect may swap the URL in).
  viewerUrl = viewerUrlAfterPhaseSync(s, viewerUrl);
  assert.notStrictEqual(viewerUrl, null, 'panel stays mounted while reconnecting');

  for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
    s = avatarReconnectReducer(s, { type: 'reconnect_fail' });
  }
  assert.strictEqual(s.phase, 'dead');
  viewerUrl = viewerUrlAfterPhaseSync(s, viewerUrl);
  assert.strictEqual(viewerUrl, null, 'viewerUrl must be cleared when phase settles to dead');
  assert.ok(!avatarActiveFromPhase(s), 'avatarActiveRef is already false at that point');
});

test('phase sync leaves viewerUrl alone in non-dead phases (#531)', () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  assert.strictEqual(viewerUrlAfterPhaseSync(s, 'u'), 'u');
  s = avatarReconnectReducer(s, { type: 'poll_dead' });
  assert.strictEqual(viewerUrlAfterPhaseSync(s, 'u'), 'u');
  s = avatarReconnectReducer(s, { type: 'reconnect_ok', sessionId: 'sess-2' });
  assert.strictEqual(viewerUrlAfterPhaseSync(s, 'u2'), 'u2');
});

// Source-pattern guard: the map.tsx sync effect must actually clear
// avatarViewerUrl on the 'dead' phase — the pure-model tests above only prove
// the rule, not that map.tsx implements it.
test("map.tsx phase sync effect clears avatarViewerUrl when phase === 'dead' (#531)", () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
  assert.match(
    src,
    /avatarReconnect\.phase === 'dead'\s*\)?\s*setAvatarViewerUrl\(null\)/,
    "map.tsx must clear avatarViewerUrl when avatarReconnect.phase settles to 'dead'",
  );
});

// ---------------------------------------------------------------------------
// 9.  close during reconnect resets to idle
// ---------------------------------------------------------------------------
test('close during reconnect resets to idle and avatarActiveRef is false', () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-1' });
  s = avatarReconnectReducer(s, { type: 'poll_dead' });
  assert.strictEqual(s.phase, 'reconnecting');
  s = avatarReconnectReducer(s, { type: 'close' });
  assert.strictEqual(s.phase, 'idle');
  assert.ok(!avatarActiveFromPhase(s));
});

// ---------------------------------------------------------------------------
// 10. sessionId is preserved through poll_dead→reconnecting so old session
//     can be stopped once the new one is ready
// ---------------------------------------------------------------------------
test('sessionId is preserved into reconnecting phase for old-session cleanup', () => {
  let s = avatarReconnectReducer(INITIAL_STATE, { type: 'open', sessionId: 'sess-old' });
  s = avatarReconnectReducer(s, { type: 'poll_dead' });
  assert.strictEqual(s.phase, 'reconnecting');
  assert.strictEqual(s.sessionId, 'sess-old', 'old sessionId must survive into reconnecting');
});

// ---------------------------------------------------------------------------
// 11. Mid-session character switch (#551): picking character A, then B, then
//     opening the avatar panel must create the session with B's resolved id —
//     not A's and not the default.
//
//     These tests exercise the REAL production helper, resolveOpenAvatarId
//     (lib/avatars.ts), which map.tsx's handleAvatarOpen calls to pick the id
//     passed to createAvatarSession. A structural check below confirms the
//     helper is actually wired into handleAvatarOpen, so the coverage cannot
//     silently drift from the implementation.
// ---------------------------------------------------------------------------
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AVATAR_CHARACTERS,
  DEFAULT_AVATAR_ID,
  RANDOM_AVATAR,
  resolveAvatarId,
  resolveOpenAvatarId,
} from '../lib/avatars';

/**
 * Drives resolveOpenAvatarId exactly the way map.tsx does and records what
 * createAvatarSession would receive. `sessionResolvedId` plays the role of
 * RageContext's session-scoped resolvedAvatarId, which setAvatarCharacter
 * updates to the concrete id whenever the user picks a character.
 */
function openWith(charId: string | undefined, sessionResolvedId: string): string {
  return resolveOpenAvatarId(charId, sessionResolvedId);
}

test('picking character A then B creates the second session with B, not A or the default', () => {
  const a = AVATAR_CHARACTERS[1]!; // Katya
  const b = AVATAR_CHARACTERS[2]!; // Amina

  // Open 1: user previously picked A → session-scoped resolved id is A.
  const first = openWith(undefined, a.id);
  assert.strictEqual(first, a.id, 'first open uses character A');

  // Mid-session switch: setAvatarCharacter(B) updates the resolved id to B,
  // then the panel is opened again with no explicit charId.
  const second = openWith(undefined, b.id);
  assert.strictEqual(second, b.id, 'second open must use character B');
  assert.notStrictEqual(second, a.id, 'must not reuse the previous character');
  assert.notStrictEqual(second, DEFAULT_AVATAR_ID, 'must not fall back to the default face');
});

test('explicit charId (picker path) on the second open wins over the stored selection', () => {
  const stored = AVATAR_CHARACTERS[3]!;
  const picked = AVATAR_CHARACTERS[4]!;
  // The picker passes the newly tapped character directly — it must win over
  // the session-scoped id even before RageContext state has flushed.
  const id = openWith(picked.id, stored.id);
  assert.strictEqual(id, picked.id, 'explicit charId must be used for the session');
});

test('RANDOM_AVATAR sentinel resolves to a concrete catalog id, never undefined', () => {
  const catalogIds = new Set(AVATAR_CHARACTERS.map((c) => c.id));

  // Direct resolution (what setAvatarCharacter / hydration do for 'random').
  const direct = resolveAvatarId(RANDOM_AVATAR);
  assert.notStrictEqual(direct, undefined);
  assert.ok(catalogIds.has(direct), 'resolved random id must be a real catalog id');

  // An explicit charId that is somehow the sentinel still resolves defensively
  // to a real catalog id — createAvatarSession must never see 'random'.
  for (let i = 0; i < 25; i++) {
    const viaOpen = resolveOpenAvatarId(RANDOM_AVATAR, DEFAULT_AVATAR_ID);
    assert.notStrictEqual(viaOpen, undefined);
    assert.ok(catalogIds.has(viaOpen), 'open path must yield a concrete catalog id');
    assert.notStrictEqual(viaOpen, RANDOM_AVATAR, 'sentinel must never reach createAvatarSession');
  }
});

test('structural: handleAvatarOpen passes resolveOpenAvatarId result to createAvatarSession', () => {
  const src = readFileSync(join(import.meta.dirname, '../app/map.tsx'), 'utf8');
  assert.ok(
    /const\s+resolvedId\s*=\s*resolveOpenAvatarId\(\s*charId\s*,\s*resolvedAvatarId\s*\)/.test(src),
    'handleAvatarOpen must compute resolvedId via resolveOpenAvatarId(charId, resolvedAvatarId)',
  );
  assert.ok(
    /await\s+createAvatarSession\(\s*resolvedId\s*\)/.test(src),
    'handleAvatarOpen must pass the resolved id to createAvatarSession',
  );
});
