// ---------------------------------------------------------------------------
// Turn-callout tier decision (#city-callouts) — lib/calloutTiers.ts.
//
// Field failure this guards against: on city streets the old window-membership
// checks let a 1-second GPS cadence skip whole bands (silence until the car
// was AT the corner), and far/near/action all spoke essentially the same
// instruction back-to-back on short blocks (triple announcements). Passed
// turns could also still speak a stale instruction.
// ---------------------------------------------------------------------------
import { describe, test } from 'node:test';
import assert from 'node:assert';
import { decideCalloutTier, RECEDE_SLACK_METERS } from '../lib/calloutTiers';

const CITY = { actionBoundary: 90, nearMax: 250 };
const unfired = { farFired: false, nearFired: false, actionFired: false };
// Most cases model the ACTIVE upcoming step, where passed-turn retirement applies.
const active = { allowPassedRetire: true };

describe('decideCalloutTier (#city-callouts)', () => {
  test('far speaks only inside the honest half-mile band', () => {
    const d = decideCalloutTier({ dist: 800, minDistSoFar: undefined, ...CITY, ...unfired, ...active });
    assert.equal(d.speak, 'far');
    assert.deepEqual(d.retire, []);
  });

  test('beyond 1000 m stays silent', () => {
    const d = decideCalloutTier({ dist: 1400, minDistSoFar: undefined, ...CITY, ...unfired, ...active });
    assert.equal(d.speak, null);
    assert.deepEqual(d.retire, []);
  });

  test('near speaks even when the [near, nearMax] band was skipped between fixes', () => {
    // First-ever fix for this step already at 180 m (car crossed 250 m between fixes)
    const d = decideCalloutTier({ dist: 180, minDistSoFar: undefined, ...CITY, ...unfired, ...active });
    assert.equal(d.speak, 'near');
    // The half-mile heads-up is a lie now — retire it silently.
    assert.deepEqual(d.retire, ['far']);
  });

  test('action collapses skipped far+near — ONE announcement at the corner, not three', () => {
    const d = decideCalloutTier({ dist: 60, minDistSoFar: undefined, ...CITY, ...unfired, ...active });
    assert.equal(d.speak, 'action');
    assert.deepEqual(d.retire, ['far', 'near']);
  });

  test('already-fired tiers never re-speak', () => {
    const d = decideCalloutTier({
      dist: 60, minDistSoFar: 70, ...CITY, ...active,
      farFired: true, nearFired: true, actionFired: true,
    });
    assert.equal(d.speak, null);
    assert.deepEqual(d.retire, []);
  });

  test('passed turn retires everything silently — no stale instruction after the corner', () => {
    // Closest approach was 40 m; now 40 + slack + 5 m past it.
    const d = decideCalloutTier({
      dist: 40 + RECEDE_SLACK_METERS + 5, minDistSoFar: 40, ...CITY, ...unfired, ...active,
    });
    assert.equal(d.speak, null);
    assert.deepEqual(d.retire.sort(), ['action', 'far', 'near']);
  });

  test('GPS noise within the slack does NOT retire an approaching turn', () => {
    // minDist 200, now 230 (30 m of noise, < slack) — still eligible to speak near.
    const d = decideCalloutTier({ dist: 230, minDistSoFar: 200, ...CITY, ...unfired, ...active });
    assert.equal(d.speak, 'near');
  });

  test('recede check only applies once the car got within earshot (nearMax)', () => {
    // Closest approach 400 m (never near the turn) then distance grows — this is
    // a far-away future step, not a passed one; do not retire its tiers.
    const d = decideCalloutTier({ dist: 700, minDistSoFar: 400, ...CITY, ...unfired, ...active });
    assert.equal(d.speak, 'far');
    assert.deepEqual(d.retire, []);
  });

  test('highway boundaries still fire the shifted near tier', () => {
    // 29 m/s → actionBoundary ~174, nearMax ~334 (per map.tsx formula)
    const d = decideCalloutTier({
      dist: 300, minDistSoFar: undefined, actionBoundary: 174, nearMax: 334, ...unfired, ...active,
    });
    assert.equal(d.speak, 'near');
  });

  test('near already fired → approaching closer stays quiet until action range', () => {
    const d = decideCalloutTier({
      dist: 120, minDistSoFar: 150, ...CITY, ...active,
      farFired: true, nearFired: true, actionFired: false,
    });
    assert.equal(d.speak, null);
    assert.deepEqual(d.retire, []);
  });

  test('U-shaped route: a FUTURE step that got close then receded is NOT retired', () => {
    // Driver on an earlier leg passed within 100 m of a future maneuver point,
    // now 300 m away — allowPassedRetire=false because route progression says
    // this step is still ahead. It must stay fully announceable.
    const d = decideCalloutTier({
      dist: 300, minDistSoFar: 100, ...CITY, ...unfired, allowPassedRetire: false,
    });
    // No retirement at all — and when the driver actually approaches later
    // (dist back inside nearMax), the near tier still speaks.
    assert.deepEqual(d.retire, []);
    assert.equal(d.speak, null);
    const later = decideCalloutTier({
      dist: 200, minDistSoFar: 100, ...CITY, ...unfired, allowPassedRetire: false,
    });
    assert.equal(later.speak, 'near');
  });

  test('future step within action range still collapses outer tiers but never passed-retires', () => {
    const d = decideCalloutTier({
      dist: 60, minDistSoFar: 50, ...CITY, ...unfired, allowPassedRetire: false,
    });
    // Not receding-retired: it speaks the action call when reached.
    assert.equal(d.speak, 'action');
  });
});
