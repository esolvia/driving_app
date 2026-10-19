/**
 * Tests for task #622 — the deferred route quip plays EXACTLY ONCE after a
 * voice turn ends.
 *
 * Task #386 added pendingRouteQuipRef so a route quip deferred during an
 * active voice turn plays when the turn ends. These tests confirm the drain
 * semantics behaviorally, via a harness that mirrors map.tsx exactly:
 *
 *  - handleSelectRoute: when voiceTurnBusyRef is true, the quip is written to
 *    pendingRouteQuipRef (unconditional overwrite — newest wins); otherwise it
 *    is spoken immediately.
 *  - the voice-turn finally block: clears the busy flag, reads the pending
 *    quip, clears the ref BEFORE speaking, and speaks only when non-empty.
 *
 * Scenarios:
 *  1. Two rapid tab switches during one voice turn → only the SECOND quip
 *     plays on drain (newest wins), and it plays exactly once.
 *  2. A quip already spoken before the turn started (speak() path) is never
 *     replayed by the drain — the ref stays empty, so the drain is silent.
 *  3. A second turn ending after the drain does not replay the quip
 *     (read-then-clear leaves nothing behind).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRouteQuip } from '../lib/nav';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Harness mirroring map.tsx semantics ─────────────────────────────────────

function makeHarness() {
  const voiceTurnBusyRef = { current: false };
  const pendingRouteQuipRef = { current: '' };
  const spoken: string[] = [];
  const speak = (text: string) => spoken.push(text);

  /** Mirrors handleSelectRoute's quip branch (map.tsx, karen/driving path). */
  const selectRoute = (idx: number) => {
    if (voiceTurnBusyRef.current) {
      // Unconditional overwrite — newest tab switch wins (#386).
      pendingRouteQuipRef.current = getRouteQuip(idx);
    } else {
      speak(getRouteQuip(idx));
    }
  };

  /** Mirrors the handleVoiceTurn / startManualTurn finally-block drain. */
  const endVoiceTurn = () => {
    voiceTurnBusyRef.current = false;
    const pendingQuip = pendingRouteQuipRef.current;
    if (pendingQuip) {
      pendingRouteQuipRef.current = ''; // clear BEFORE speaking — no double-play
      speak(pendingQuip);
    }
  };

  const startVoiceTurn = () => {
    if (voiceTurnBusyRef.current) return false;
    voiceTurnBusyRef.current = true;
    return true;
  };

  return { voiceTurnBusyRef, pendingRouteQuipRef, spoken, selectRoute, endVoiceTurn, startVoiceTurn };
}

// ─── Scenario 1: two rapid switches during one turn — newest wins, once ─────

test('two route switches during one voice turn drain as ONE quip — the newest', () => {
  const h = makeHarness();
  assert.ok(h.startVoiceTurn(), 'voice turn must start');

  h.selectRoute(0); // deferred
  h.selectRoute(1); // deferred, overwrites the first
  assert.equal(h.spoken.length, 0, 'nothing may play while the turn is busy');
  assert.equal(h.pendingRouteQuipRef.current, getRouteQuip(1), 'ref must hold the NEWEST quip');

  h.endVoiceTurn();
  assert.deepEqual(h.spoken, [getRouteQuip(1)], 'exactly the second quip plays, once — not both');
  assert.equal(h.pendingRouteQuipRef.current, '', 'ref must be cleared by the drain');
});

// ─── Scenario 2: quip spoken BEFORE the turn started is never replayed ──────

test('a quip already spoken before the turn started does not replay on drain', () => {
  const h = makeHarness();

  h.selectRoute(2); // no turn active — speaks immediately
  assert.deepEqual(h.spoken, [getRouteQuip(2)]);

  assert.ok(h.startVoiceTurn());
  h.endVoiceTurn(); // turn ends with nothing deferred

  assert.deepEqual(h.spoken, [getRouteQuip(2)], 'drain must be silent — the quip was already spoken');
});

// ─── Scenario 3: a later turn cannot replay an already-drained quip ─────────

test('the drain fires exactly once — a second turn ending replays nothing', () => {
  const h = makeHarness();
  h.startVoiceTurn();
  h.selectRoute(1);
  h.endVoiceTurn();
  assert.equal(h.spoken.length, 1);

  h.startVoiceTurn();
  h.endVoiceTurn(); // second turn, no new switch

  assert.equal(h.spoken.length, 1, 'the drained quip must never play a second time');
});

// ─── Source guards: the harness must stay faithful to map.tsx ────────────────

test('map.tsx busy branch overwrites pendingRouteQuipRef unconditionally (newest wins)', () => {
  const idx = mapSrc.indexOf('if (voiceTurnBusyRef.current) {\n      pendingRouteQuipRef.current =');
  assert.ok(idx !== -1, 'handleSelectRoute must defer the quip when a voice turn is busy');
  const before = mapSrc.slice(Math.max(0, idx - 120), idx);
  assert.ok(
    !before.includes('pendingRouteQuipRef.current)'),
    'the deferral must not be guarded on the ref being empty — newest must win',
  );
});

test('both finally blocks in map.tsx clear the ref before speak(pendingQuip)', () => {
  const drains = mapSrc.match(
    /const pendingQuip = pendingRouteQuipRef\.current;\s*\n\s*if \(pendingQuip\) \{\s*\n\s*pendingRouteQuipRef\.current = '';\s*\n\s*speak\(pendingQuip\);/g,
  );
  assert.ok(
    (drains ?? []).length >= 2,
    `both handleVoiceTurn and startManualTurn must read → clear → speak; found ${(drains ?? []).length}`,
  );
});
