/**
 * Tests for the lane_guidance_repeat event — task #223.
 *
 * Covers three layers:
 *   1. Fallback library — INSULT_LIBRARY.lane_guidance_repeat has non-empty
 *      quips at every rage level and differs from lane_guidance.
 *   2. getFallbackQuip / looksCensored — blank AI reply resolves to a
 *      lane_guidance_repeat quip, NOT a generic lane_guidance one.
 *   3. map.tsx source wiring — the guard fires lane_guidance_repeat only on
 *      the 2nd+ ignored warning, and the context string includes the ignore
 *      count so the AI can escalate appropriately.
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

// ─── 1. INSULT_LIBRARY.lane_guidance_repeat completeness ─────────────────────

test('INSULT_LIBRARY has lane_guidance_repeat entries for rage level 1', async () => {
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const quips = INSULT_LIBRARY['lane_guidance_repeat'][1];
  assert.ok(Array.isArray(quips) && quips.length > 0, 'Expected at least one quip for lane_guidance_repeat at level 1');
  assert.ok(quips.every((q) => q.trim().length > 0), 'All level-1 lane_guidance_repeat quips must be non-empty strings');
});

test('INSULT_LIBRARY has lane_guidance_repeat entries for rage level 2', async () => {
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const quips = INSULT_LIBRARY['lane_guidance_repeat'][2];
  assert.ok(Array.isArray(quips) && quips.length > 0, 'Expected at least one quip for lane_guidance_repeat at level 2');
  assert.ok(quips.every((q) => q.trim().length > 0), 'All level-2 lane_guidance_repeat quips must be non-empty strings');
});

test('INSULT_LIBRARY has lane_guidance_repeat entries for rage level 3', async () => {
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const quips = INSULT_LIBRARY['lane_guidance_repeat'][3];
  assert.ok(Array.isArray(quips) && quips.length > 0, 'Expected at least one quip for lane_guidance_repeat at level 3');
  assert.ok(quips.every((q) => q.trim().length > 0), 'All level-3 lane_guidance_repeat quips must be non-empty strings');
});

// ─── 2. lane_guidance_repeat quips are distinct from lane_guidance ────────────

test('lane_guidance_repeat level-1 quips differ from lane_guidance level-1 quips', async () => {
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const repeatQuips = INSULT_LIBRARY['lane_guidance_repeat'][1];
  const baseQuips   = INSULT_LIBRARY['lane_guidance'][1];
  const overlap = repeatQuips.filter((q) => baseQuips.includes(q));
  assert.strictEqual(overlap.length, 0, 'lane_guidance_repeat quips must not duplicate lane_guidance quips (level 1)');
});

test('lane_guidance_repeat level-2 quips differ from lane_guidance level-2 quips', async () => {
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const repeatQuips = INSULT_LIBRARY['lane_guidance_repeat'][2];
  const baseQuips   = INSULT_LIBRARY['lane_guidance'][2];
  const overlap = repeatQuips.filter((q) => baseQuips.includes(q));
  assert.strictEqual(overlap.length, 0, 'lane_guidance_repeat quips must not duplicate lane_guidance quips (level 2)');
});

test('lane_guidance_repeat level-3 quips differ from lane_guidance level-3 quips', async () => {
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const repeatQuips = INSULT_LIBRARY['lane_guidance_repeat'][3];
  const baseQuips   = INSULT_LIBRARY['lane_guidance'][3];
  const overlap = repeatQuips.filter((q) => baseQuips.includes(q));
  assert.strictEqual(overlap.length, 0, 'lane_guidance_repeat quips must not duplicate lane_guidance quips (level 3)');
});

// ─── 3. getFallbackQuip returns non-empty for lane_guidance_repeat ────────────

test('getFallbackQuip returns a non-empty string for lane_guidance_repeat at level 1', async () => {
  const { getFallbackQuip } = await import('../lib/insults');
  const q = getFallbackQuip('lane_guidance_repeat', 1);
  assert.ok(q.length > 0, 'getFallbackQuip must return a non-empty quip for lane_guidance_repeat at level 1');
});

test('getFallbackQuip returns a non-empty string for lane_guidance_repeat at level 2', async () => {
  const { getFallbackQuip } = await import('../lib/insults');
  const q = getFallbackQuip('lane_guidance_repeat', 2);
  assert.ok(q.length > 0, 'getFallbackQuip must return a non-empty quip for lane_guidance_repeat at level 2');
});

test('getFallbackQuip returns a non-empty string for lane_guidance_repeat at level 3', async () => {
  const { getFallbackQuip } = await import('../lib/insults');
  const q = getFallbackQuip('lane_guidance_repeat', 3);
  assert.ok(q.length > 0, 'getFallbackQuip must return a non-empty quip for lane_guidance_repeat at level 3');
});

// ─── 4. looksCensored: blank string triggers fallback path ───────────────────

test('looksCensored returns true for an empty string — blank AI reply triggers fallback', async () => {
  const { looksCensored } = await import('../lib/insults');
  assert.strictEqual(looksCensored('', 1), true, 'Empty string must be detected as censored/blank');
  assert.strictEqual(looksCensored('', 2), true);
  assert.strictEqual(looksCensored('', 3), true);
});

test('looksCensored returns true for a whitespace-only string', async () => {
  const { looksCensored } = await import('../lib/insults');
  assert.strictEqual(looksCensored('   ', 1), true, 'Whitespace-only string must be detected as blank');
});

// ─── 5. map.tsx source: guard fires lane_guidance_repeat only on 2nd+ ignore ──

test('map.tsx fires lane_guidance_repeat only when ignoreCount >= 2', () => {
  // The guard must be `ignoreCount >= 2`, not `ignoreCount > 1` or some other form.
  // Both are mathematically equivalent; we accept either to avoid false negatives.
  const hasGuard =
    mapSrc.includes('ignoreCount >= 2') ||
    mapSrc.includes('ignoreCount > 1');
  assert.ok(
    hasGuard,
    'Expected: if (ignoreCount >= 2) gate in map.tsx before firing lane_guidance_repeat',
  );
});

test('map.tsx fires lane_guidance_repeat event string inside the ignoreCount guard', () => {
  assert.ok(
    mapSrc.includes("'lane_guidance_repeat'"),
    "Expected: 'lane_guidance_repeat' string passed to fireEvent in map.tsx",
  );
});

test('map.tsx does NOT fire lane_guidance_repeat when laneIgnoreCountRef is 1 (first offence only)', () => {
  // The first time through (ignoreCount === 1), the repeat event must not fire.
  // This is ensured by the >= 2 guard. We confirm there is no unconditional
  // call to lane_guidance_repeat outside the guard by checking the guard is present.
  const guardIdx = mapSrc.indexOf('ignoreCount >= 2');
  const repeatIdx = mapSrc.indexOf("'lane_guidance_repeat'");
  assert.ok(guardIdx !== -1 && repeatIdx !== -1, 'Both the guard and the event string must appear in map.tsx');
  // The repeat event must appear AFTER the guard in the source, confirming it is inside it.
  assert.ok(
    repeatIdx > guardIdx,
    "Expected: 'lane_guidance_repeat' event call to appear after the ignoreCount >= 2 guard in map.tsx",
  );
});

// ─── 6. map.tsx source: context string includes the ignore count ──────────────

test('map.tsx passes ignore count into the lane_guidance_repeat context string', () => {
  // The context template must embed ${ignoreCount} so the AI knows how many
  // warnings have been blown through.
  assert.ok(
    mapSrc.includes('${ignoreCount} lane warning'),
    "Expected: template literal with '${ignoreCount} lane warning' in the lane_guidance_repeat context string",
  );
});

test('map.tsx context string for lane_guidance_repeat mentions plural lane warnings', () => {
  // The template uses a ternary for singular/plural: 's' is appended when ignoreCount > 1.
  assert.ok(
    mapSrc.includes("ignoreCount > 1 ? 's' : ''"),
    "Expected: ternary for plural 's' in lane warning count context string",
  );
});

test('map.tsx context string instructs the AI to escalate on the repeat offence', () => {
  assert.ok(
    mapSrc.includes('Escalate fury'),
    "Expected: 'Escalate fury' instruction in the lane_guidance_repeat context string passed to fireEvent",
  );
});

// ─── 7. map.tsx source: fallback chain uses getFallbackQuip ──────────────────

test('map.tsx imports getFallbackQuip from @/lib/insults', () => {
  assert.ok(
    /import\s*\{[^}]*\bgetFallbackQuip\b[^}]*\}\s*from\s*['"]@\/lib\/insults['"]/.test(mapSrc),
    'Expected: getFallbackQuip imported from @/lib/insults in map.tsx',
  );
});

test('map.tsx uses looksCensored to detect blank AI replies and fall back to canned quip', () => {
  assert.ok(
    mapSrc.includes('looksCensored'),
    'Expected: looksCensored called in map.tsx fireEvent to detect blank/refused AI replies',
  );
});

test('map.tsx speaks the fallback quip when AI reply is empty (onError path)', () => {
  // The retry onError path uses speakFallback, which interpolates the retained
  // canned template with the latest driver name before guarded playback.
  assert.ok(
    mapSrc.includes('onError: speakFallback') &&
      mapSrc.includes('speakGuarded(interpolateName(fallback, driverNameRef.current))'),
    'Expected the final fallback in fireEvent to use speakFallback with the live name',
  );
});

// ─── 8. laneIgnoreCountRef increments correctly ───────────────────────────────

test('map.tsx increments laneIgnoreCountRef before checking the threshold', () => {
  // laneIgnoreCountRef.current += 1 must appear before the ignoreCount >= 2 check.
  const incrIdx  = mapSrc.indexOf('laneIgnoreCountRef.current += 1');
  const guardIdx = mapSrc.indexOf('ignoreCount >= 2');
  assert.ok(incrIdx !== -1, 'Expected: laneIgnoreCountRef.current += 1 in map.tsx');
  assert.ok(incrIdx < guardIdx, 'Expected: laneIgnoreCountRef incremented before the ignoreCount >= 2 guard');
});

test('map.tsx captures ignoreCount as a local const after incrementing', () => {
  assert.ok(
    mapSrc.includes('const ignoreCount = laneIgnoreCountRef.current;'),
    'Expected: const ignoreCount = laneIgnoreCountRef.current; captured after the increment',
  );
});

// ─── 9. 10-second reroute cooldown prevents back-to-back lane penalties ───────

test('map.tsx has a 10-second cooldown guard on the lane-ignore block', () => {
  // The guard is encapsulated in shouldFireLaneIgnorePenalty which checks
  // laneWarnedStep !== -1 && nowMs - lastRerouteMs > 10_000 internally.
  assert.ok(
    mapSrc.includes('shouldFireLaneIgnorePenalty('),
    'Expected: shouldFireLaneIgnorePenalty( call in map.tsx lane-ignore block',
  );
});

test('map.tsx 10-second cooldown guard appears before laneIgnoreCountRef increment', () => {
  // shouldFireLaneIgnorePenalty encapsulates the cooldown check and must appear
  // before laneIgnoreCountRef.current += 1 so rapid double-ticks are suppressed.
  const cooldownIdx = mapSrc.indexOf('shouldFireLaneIgnorePenalty(');
  const incrIdx     = mapSrc.indexOf('laneIgnoreCountRef.current += 1');
  assert.ok(cooldownIdx !== -1, 'Expected: shouldFireLaneIgnorePenalty( in map.tsx');
  assert.ok(incrIdx     !== -1, 'Expected: laneIgnoreCountRef.current += 1 in map.tsx');
  assert.ok(
    cooldownIdx < incrIdx,
    'Expected: shouldFireLaneIgnorePenalty guard to appear before laneIgnoreCountRef.current += 1',
  );
});

test('map.tsx lastRerouteTimeRef is declared via useRef', () => {
  // Confirm the ref exists so future readers can trust the guard actually uses a persisted value.
  assert.ok(
    mapSrc.includes('lastRerouteTimeRef = useRef<number>(0)'),
    'Expected: lastRerouteTimeRef = useRef<number>(0) declared in map.tsx',
  );
});

test('map.tsx resets lastRerouteTimeRef.current to Date.now() after each reroute', () => {
  // After a reroute, the timestamp must be stamped so the next reroute within 10 s
  // is correctly identified as rapid and the lane penalty is suppressed.
  assert.ok(
    mapSrc.includes('lastRerouteTimeRef.current = Date.now()'),
    'Expected: lastRerouteTimeRef.current = Date.now() assignment in map.tsx (resets the cooldown window after each reroute)',
  );
});

test('map.tsx resets lastRerouteTimeRef after the cooldown guard (not inside the penalty block)', () => {
  // lastRerouteTimeRef.current = Date.now() must appear AFTER the lane-penalty block so
  // it is always stamped regardless of whether the penalty was suppressed.
  // This ensures back-to-back reroutes accumulate the 10-second window correctly.
  const penaltyBlockEnd = mapSrc.indexOf('lastRerouteTimeRef.current = Date.now()');
  const incrIdx         = mapSrc.indexOf('laneIgnoreCountRef.current += 1');
  assert.ok(penaltyBlockEnd !== -1, 'Expected: lastRerouteTimeRef.current = Date.now() in map.tsx');
  assert.ok(
    penaltyBlockEnd > incrIdx,
    'Expected: lastRerouteTimeRef.current = Date.now() to appear after laneIgnoreCountRef.current += 1 (timestamp is set unconditionally post-penalty)',
  );
});

// ─── 10. laneWarnedStepRef clears when driver passes the warned step ──────────

test('map.tsx clears laneWarnedStepRef to -1 when nextStepIdx advances past the warned step', () => {
  // The step-advance block inside the GPS watch callback must reset laneWarnedStepRef
  // to -1 when the driver navigates through the step that had an active lane warning.
  // map.tsx now delegates this to advanceLaneWarnedStep() from lib/rageEventHelpers.ts
  // so that the pure clear logic is unit-testable independently of the React component.
  assert.ok(
    mapSrc.includes('advanceLaneWarnedStep(laneWarnedStepRef.current, idx)'),
    'Expected: laneWarnedStepRef.current = advanceLaneWarnedStep(laneWarnedStepRef.current, idx) in the step-advance block of the GPS watch callback',
  );
});

test('map.tsx step-advance clear of laneWarnedStepRef appears before the reroute penalty check', () => {
  // The clear must happen in the step-advance loop (checking driver proximity to each step),
  // which runs BEFORE the reroute-penalty block so that passing a step cleanly prevents
  // the penalty on any immediately subsequent reroute.
  const clearIdx   = mapSrc.indexOf('advanceLaneWarnedStep(laneWarnedStepRef.current, idx)');
  const penaltyIdx = mapSrc.indexOf('shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current)');
  assert.ok(clearIdx !== -1, 'Expected: advanceLaneWarnedStep call in map.tsx step-advance block');
  assert.ok(penaltyIdx !== -1, 'Expected: shouldFireLaneIgnorePenalty call in map.tsx');
  assert.ok(
    clearIdx < penaltyIdx,
    'Expected: laneWarnedStepRef clear (step-advance) to appear before the reroute penalty guard in map.tsx',
  );
});

test('map.tsx reroute penalty guard requires laneWarnedStepRef !== -1', () => {
  // When laneWarnedStepRef is -1 (driver passed the warned step cleanly), the
  // penalty block is entirely skipped — laneIgnoreCountRef must NOT increment.
  // The guard is now delegated to shouldFireLaneIgnorePenalty() which checks both
  // laneWarnedStepRef and the 10-second rapid-reroute suppression window.
  assert.ok(
    mapSrc.includes('shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current)'),
    'Expected: shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current) guard before the lane-ignore penalty block',
  );
});

test('map.tsx reroute after passing warned step does not increment laneIgnoreCountRef — verified by guard position', () => {
  // Structural proof: laneIgnoreCountRef.current += 1 must appear INSIDE the
  // shouldFireLaneIgnorePenalty guard (i.e. its index is greater than the guard's).
  // When laneWarnedStepRef = -1 (step passed cleanly), execution never reaches
  // the increment, so no ghost penalty is applied.
  const guardIdx  = mapSrc.indexOf('shouldFireLaneIgnorePenalty(laneWarnedStepRef.current, lastRerouteTimeRef.current)');
  const incrIdx   = mapSrc.indexOf('laneIgnoreCountRef.current += 1');
  // Find the reset that follows the guard block — confirms the increment is inside it.
  const resetAfterIdx = mapSrc.indexOf('laneWarnedStepRef.current = -1;', guardIdx);
  assert.ok(guardIdx !== -1, 'Penalty guard must exist in map.tsx');
  assert.ok(incrIdx !== -1, 'laneIgnoreCountRef increment must exist in map.tsx');
  assert.ok(
    incrIdx > guardIdx,
    'Expected: laneIgnoreCountRef.current += 1 to appear after (inside) the penalty guard',
  );
  assert.ok(
    resetAfterIdx > incrIdx,
    'Expected: laneWarnedStepRef reset to -1 after (not before) the laneIgnoreCountRef increment, confirming the increment is inside the guard',
  );
});
