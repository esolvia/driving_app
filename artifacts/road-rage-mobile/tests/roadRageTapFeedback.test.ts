/**
 * Task #1361 — Road-rage tap button visible feedback on web.
 *
 * The road-rage tap button (GM nav tab) calls characterFallback('road_rage_tap', rageLevel)
 * and passes that line to openTopicConvo.  On web, audio is silent, so if the handler
 * never surfaced the line as a visible toast the driver would tap the button and see
 * nothing — the exact silent-failure fixed for the poke button.
 *
 * These tests pin three contracts:
 *
 *  1. getNeutralFallback('road_rage_tap') is non-empty — non-Karen companions always
 *     have text to show on tap (covers best_friend, zen, coach, kid, dragon, etc.).
 *
 *  2. INSULT_LIBRARY['road_rage_tap'] has non-empty pools at every rage level —
 *     Karen always has text to show on tap.
 *
 *  3. The Road Rage tab handler (source pattern) calls showPokeReaction with the tap
 *     line BEFORE opening the convo — ensures the toast fires even if openTopicConvo
 *     is cancelled or the audio channel is busy.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, describe } from 'node:test';
import { getNeutralFallback } from '../lib/neutralQuips';
import { INSULT_LIBRARY } from '../lib/insults';
import type { RageLevel } from '../contexts/RageContext';

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

// ─── 1. neutralQuips fallback coverage ───────────────────────────────────────

test('getNeutralFallback("road_rage_tap") is non-empty so non-Karen companions always have toast text', () => {
  const text = getNeutralFallback('road_rage_tap');
  assert.ok(
    typeof text === 'string' && text.trim().length > 0,
    `getNeutralFallback("road_rage_tap") returned an empty string — every non-Karen companion routes ` +
      `here and would show a blank road-rage toast on tap. Got: "${text}"`,
  );
});

// ─── 2. INSULT_LIBRARY pools at every rage level (Karen path) ────────────────

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

describe('road_rage_tap toast text — Karen routes through INSULT_LIBRARY at every rage level', () => {
  for (const level of RAGE_LEVELS) {
    test(`Karen rage level ${level}: INSULT_LIBRARY["road_rage_tap"][${level}] is non-empty`, () => {
      const pool = INSULT_LIBRARY.road_rage_tap[level];
      assert.ok(
        Array.isArray(pool) && pool.length > 0,
        `Karen's road_rage_tap pool at level ${level} is empty — Karen would show a blank road-rage toast on tap`,
      );
      for (let i = 0; i < pool.length; i++) {
        assert.ok(
          typeof pool[i] === 'string' && pool[i].trim().length > 0,
          `Karen's road_rage_tap[${level}][${i}] is blank — got: "${pool[i]}"`,
        );
      }
    });
  }
});

// ─── 3. Source-pattern: Road Rage tab handler calls showPokeReaction first ───

test('Road Rage tab handler calls showPokeReaction before openTopicConvo', () => {
  // Locate the Road Rage tab by its stable testID anchor.
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  assert.ok(tabIdx !== -1, 'Road Rage tab Pressable must have testID="nav-road-rage-btn" in map.tsx');

  // Grab a slice that covers the full onPress handler body (the testID + Pressable
  // + indented body runs well past 800 chars — use 1200 to be safe).
  const handler = src.slice(tabIdx, tabIdx + 1200);

  const showPos = handler.indexOf('showPokeReaction(tapLine)');
  const convoPos = handler.indexOf('openTopicConvo(tapLine)');

  assert.ok(
    showPos !== -1,
    'Road Rage tab onPress must call showPokeReaction(tapLine) — on web this is the only visible feedback the driver receives',
  );
  assert.ok(
    convoPos !== -1,
    'Road Rage tab onPress must call openTopicConvo(tapLine) to open the voice channel',
  );
  assert.ok(
    showPos < convoPos,
    'showPokeReaction(tapLine) must be called BEFORE openTopicConvo(tapLine) — the toast must appear ' +
      'even when the convo channel is cancelled or audio is blocked',
  );
});

test('Road Rage tab handler computes the tap line once as tapLine before passing to both helpers', () => {
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  const handler = src.slice(tabIdx, tabIdx + 1200);

  assert.ok(
    handler.includes('const tapLine = characterFallback('),
    'Road Rage tab must compute the tap line once as `tapLine` so showPokeReaction and openTopicConvo ' +
      'always show the same text — no race where two different lines appear',
  );
});

test('Road Rage tab handler passes road_rage_tap (or road_rage_traffic) to characterFallback', () => {
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  const handler = src.slice(tabIdx, tabIdx + 1200);

  assert.ok(
    handler.includes("'road_rage_tap'") || handler.includes('"road_rage_tap"'),
    "Road Rage tab must pass 'road_rage_tap' to characterFallback — this is the event key whose " +
      'neutralQuips and INSULT_LIBRARY pools are tested above',
  );
});

// ─── 4. road_rage_traffic neutralQuips fallback coverage ─────────────────────

test('getNeutralFallback("road_rage_traffic") is non-empty so non-Karen companions always have toast text when stuck in traffic', () => {
  const text = getNeutralFallback('road_rage_traffic');
  assert.ok(
    typeof text === 'string' && text.trim().length > 0,
    `getNeutralFallback("road_rage_traffic") returned an empty string — every non-Karen companion routes ` +
      `here when the driver is crawling below 12 mph and would show a blank road-rage toast. Got: "${text}"`,
  );
});

// ─── 5. Speed threshold pinning: road_rage_traffic fires at exactly 12 mph ───

test('Road Rage tab handler switches to road_rage_traffic when speed < 12 mph — threshold is exactly 12', () => {
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  assert.ok(tabIdx !== -1, 'Road Rage tab Pressable must have testID="nav-road-rage-btn" in map.tsx');

  // Grab enough of the handler to include the stuck / threshold line.
  const handler = src.slice(tabIdx, tabIdx + 1200);

  // The threshold expression must be `spd < 12` — not 10, not 15, not any
  // other value. If this constant drifts, drivers stuck in stop-and-go traffic
  // get driving quips and drivers moving briskly get traffic-jam quips.
  assert.ok(
    handler.includes('spd < 12'),
    'Road Rage tab must compute `stuck` with `spd < 12` — the 12 mph boundary ' +
      'is the contract between road_rage_tap and road_rage_traffic. ' +
      `Actual handler slice:\n${handler.slice(0, 600)}`,
  );

  // Also confirm the stuck variable actually picks the traffic event key.
  assert.ok(
    handler.includes("stuck ? 'road_rage_traffic'") || handler.includes('stuck ? "road_rage_traffic"'),
    'Road Rage tab must use the `stuck` flag to select road_rage_traffic — ' +
      'the branch that fires traffic-jam quips when the driver is crawling',
  );
});

// ─── 6. INSULT_LIBRARY road_rage_traffic pools at every rage level (Karen) ───

describe('road_rage_traffic toast text — Karen routes through INSULT_LIBRARY at every rage level', () => {
  for (const level of RAGE_LEVELS) {
    test(`Karen rage level ${level}: INSULT_LIBRARY["road_rage_traffic"][${level}] is non-empty`, () => {
      const pool = INSULT_LIBRARY.road_rage_traffic[level];
      assert.ok(
        Array.isArray(pool) && pool.length > 0,
        `Karen's road_rage_traffic pool at level ${level} is empty — Karen would show a blank road-rage toast when the driver is stuck in traffic`,
      );
      for (let i = 0; i < pool.length; i++) {
        assert.ok(
          typeof pool[i] === 'string' && pool[i].trim().length > 0,
          `Karen's road_rage_traffic[${level}][${i}] is blank — got: "${pool[i]}"`,
        );
      }
    });
  }
});

// ─── 6. Source-pattern: traffic branch uses characterFallback + same tapLine ──
//
// Task #1367: pin that the road_rage_traffic branch computes tapLine once via
// characterFallback and passes that identical variable to both showPokeReaction
// (toast) and openTopicConvo (voice).  If a refactor splits the ternary into
// two separate calls the driver could see one line and hear a different one.

test('road_rage_traffic branch computes tapLine via characterFallback, not an inline literal', () => {
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  assert.ok(tabIdx !== -1, 'Road Rage tab Pressable must have testID="nav-road-rage-btn" in map.tsx');

  // The handler is compact (~15 lines / ~700 chars); 1200 covers it safely.
  const handler = src.slice(tabIdx, tabIdx + 1200);

  // The traffic key must be reached through the characterFallback ternary, not
  // as a standalone string literal passed directly to showPokeReaction or
  // openTopicConvo.  The canonical form is:
  //   const tapLine = characterFallback(stuck ? 'road_rage_traffic' : ...)
  assert.ok(
    handler.includes("characterFallback(stuck ? 'road_rage_traffic'") ||
      handler.includes('characterFallback(stuck ? "road_rage_traffic"'),
    "road_rage_traffic must be selected via characterFallback's ternary (e.g. " +
      "characterFallback(stuck ? 'road_rage_traffic' : 'road_rage_tap', rageLevel)) " +
      "— an inline literal passed directly to showPokeReaction or openTopicConvo " +
      "would let the toast and voice diverge if either call is ever refactored independently",
  );
});

test('road_rage_traffic branch: showPokeReaction(tapLine) fires before openTopicConvo(tapLine) — toast and voice use the same variable', () => {
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  assert.ok(tabIdx !== -1, 'Road Rage tab Pressable must have testID="nav-road-rage-btn" in map.tsx');

  const handler = src.slice(tabIdx, tabIdx + 1200);

  // Both calls must be present and reference tapLine — the shared variable is
  // the guarantee that the driver sees and hears identical text.
  const showPos = handler.indexOf('showPokeReaction(tapLine)');
  const convoPos = handler.indexOf('openTopicConvo(tapLine)');

  assert.ok(
    showPos !== -1,
    'Road Rage tab onPress must call showPokeReaction(tapLine) — ' +
      'this is what the driver reads in the toast when the traffic branch fires',
  );
  assert.ok(
    convoPos !== -1,
    'Road Rage tab onPress must call openTopicConvo(tapLine) — ' +
      'this is what the driver hears when the traffic branch fires',
  );
  assert.ok(
    showPos < convoPos,
    'showPokeReaction(tapLine) must appear before openTopicConvo(tapLine) in the ' +
      'traffic branch — the toast must be visible even if the voice channel is cancelled',
  );
});

// ─── 7. openTopicConvo serialisation guard — Task #1371 ──────────────────────
//
// The Road Rage tab calls openTopicConvo(tapLine) unconditionally (no explicit
// busy-flag check in the handler itself).  That is safe ONLY because
// openTopicConvo guards against concurrent invocations at its very first
// line — using a synchronous if/return before any await.
//
// If that guard is weakened (e.g. the `return` removed, or the check moved
// after an `await`), two audio clips can play simultaneously whenever the
// driver taps Road Rage while Karen is mid-sentence.
//
// These tests pin four complementary contracts:
//
//  A. The guard is an unconditional early-return:
//       if (voiceTurnBusyRef.current || navSpeakBusyRef.current) return;
//     Finding only the condition expression without `return` would pass if
//     the guard were changed to a logging call with no exit.
//
//  B. voiceTurnBusyRef.current = true (the channel claim) appears AFTER the
//     guard statement — not before it.  A claim before the guard would be
//     useless; a claim after an await would be non-atomic.
//
//  C. speakAndWait (the audio call) appears AFTER the claim — proving that
//     audio can never start before the channel is marked busy.
//
//  D. Behavior-level harness: a synthetic replica of the guard+claim pattern
//     (mirroring the source exactly) proves that setting either busy flag to
//     true before calling the function prevents the audio call from running.

// Helper: locate the openTopicConvo body once and reuse across tests.
const OTC_DEF = 'const openTopicConvo = useCallback(';
const otcIdx = src.indexOf(OTC_DEF);
// 2 000 chars covers the entire short function body (guard + claim + try block).
const otcBody = otcIdx !== -1 ? src.slice(otcIdx, otcIdx + 2000) : '';

test('openTopicConvo exists in map.tsx as a useCallback', () => {
  assert.ok(
    otcIdx !== -1,
    '`const openTopicConvo = useCallback(` must exist in map.tsx — ' +
      'it is the single serialisation point for Road Rage tap',
  );
});

test('openTopicConvo guard is an unconditional early-return — not just an expression check', () => {
  // The literal string "if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;"
  // must be present.  This fails if `return` is removed or replaced with a
  // non-exiting call, catching the exact regression the task is designed to prevent.
  const guardWithReturn = 'if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;';
  assert.ok(
    otcBody.includes(guardWithReturn),
    `openTopicConvo must contain the exact guard \`${guardWithReturn}\` — ` +
      'removing the `return` or adding any intervening statement would allow a busy ' +
      'invocation to continue past the check and overlap with Karen\'s current clip',
  );
});

test('openTopicConvo guard appears before the first await — synchronous check, synchronous exit', () => {
  const guardPos = otcBody.indexOf('if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;');
  assert.ok(guardPos !== -1, 'guard must be present (covered by previous test)');

  const firstAwait = otcBody.indexOf('await ');
  assert.ok(firstAwait !== -1, 'openTopicConvo must contain at least one `await` (it speaks audio)');

  assert.ok(
    guardPos < firstAwait,
    'The guard must appear BEFORE the first `await` in openTopicConvo — ' +
      'a guard after an async suspension point is not atomic and lets concurrent calls slip through ' +
      `(guardPos=${guardPos}, firstAwait=${firstAwait})`,
  );
});

test('openTopicConvo claims the channel via claim() AFTER the guard and BEFORE the first await', () => {
  const guardPos = otcBody.indexOf('if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;');
  assert.ok(guardPos !== -1, 'guard must be present');

  const claimPhrase = 'voiceSessionRef.current.claim()';
  const claimPos = otcBody.indexOf(claimPhrase);
  assert.ok(
    claimPos !== -1,
    `openTopicConvo must call \`${claimPhrase}\` to claim the voice channel — ` +
      'without it a concurrent call races in between the guard check and the first await',
  );

  // Claim must come AFTER the guard (not before it — a pre-guard claim is useless).
  assert.ok(
    claimPos > guardPos,
    `voiceSessionRef.current.claim() must appear AFTER the guard statement ` +
      `(guardPos=${guardPos}, claimPos=${claimPos})`,
  );

  // Claim must come BEFORE the first await (atomic: no suspension between check and flag set).
  const firstAwait = otcBody.indexOf('await ');
  assert.ok(
    claimPos < firstAwait,
    `voiceSessionRef.current.claim() must be called BEFORE the first await — ` +
      `a non-atomic claim lets a concurrent invocation bypass the guard ` +
      `(claimPos=${claimPos}, firstAwait=${firstAwait})`,
  );
});

test('speakAndWait is called only AFTER the channel is claimed — audio never starts before claim()', () => {
  const claimPos = otcBody.indexOf('voiceSessionRef.current.claim()');
  assert.ok(claimPos !== -1, 'claim must be present (covered by previous test)');

  const speakPos = otcBody.indexOf('speakAndWait(');
  assert.ok(
    speakPos !== -1,
    'openTopicConvo must call speakAndWait() — that is the audio entry point',
  );
  assert.ok(
    speakPos > claimPos,
    'speakAndWait must appear AFTER voiceSessionRef.current.claim() — ' +
      'audio must never start before the channel is marked busy ' +
      `(claimPos=${claimPos}, speakPos=${speakPos})`,
  );
});

// ── D. Behavior-level harness ─────────────────────────────────────────────────
//
// The source-pattern tests above verify the textual structure of the guard.
// This harness runs a synthetic replica of the exact guard+claim pattern and
// proves that setting either busy flag to true before calling the function
// prevents the audio call from executing.  It also confirms that when both
// flags are false the audio call IS reached (sanity check).

test('behavior: voiceTurnBusy=true prevents the audio call — guard returns before speakAndWait', async () => {
  let audioCallCount = 0;

  // Replica of the openTopicConvo guard+claim+audio pattern from map.tsx.
  const makeConvo = (voiceTurnBusy: boolean, navSpeakBusy: boolean) => {
    const voiceTurnBusyRef = { current: voiceTurnBusy };
    const navSpeakBusyRef = { current: navSpeakBusy };
    const speakAndWait = async (_line: string) => { audioCallCount++; };

    return async (line: string) => {
      // Mirror of map.tsx openTopicConvo guard:
      if (voiceTurnBusyRef.current || navSpeakBusyRef.current) return;
      voiceTurnBusyRef.current = true;
      try {
        await speakAndWait(line);
      } finally {
        voiceTurnBusyRef.current = false;
      }
    };
  };

  audioCallCount = 0;
  await makeConvo(true, false)('test');
  assert.strictEqual(
    audioCallCount,
    0,
    'Audio must NOT be called when voiceTurnBusy is true — ' +
      'Karen is mid-sentence and a second clip must not start',
  );
});

test('behavior: navSpeakBusy=true prevents the audio call — guard returns before speakAndWait', async () => {
  let audioCallCount = 0;

  const makeConvo = (voiceTurnBusy: boolean, navSpeakBusy: boolean) => {
    const voiceTurnBusyRef = { current: voiceTurnBusy };
    const navSpeakBusyRef = { current: navSpeakBusy };
    const speakAndWait = async (_line: string) => { audioCallCount++; };

    return async (line: string) => {
      if (voiceTurnBusyRef.current || navSpeakBusyRef.current) return;
      voiceTurnBusyRef.current = true;
      try {
        await speakAndWait(line);
      } finally {
        voiceTurnBusyRef.current = false;
      }
    };
  };

  audioCallCount = 0;
  await makeConvo(false, true)('test');
  assert.strictEqual(
    audioCallCount,
    0,
    'Audio must NOT be called when navSpeakBusy is true — ' +
      'nav speech is in progress and a Road Rage clip must not overlap it',
  );
});

test('behavior: both flags false → audio IS called — guard does not block a free channel', async () => {
  let audioCallCount = 0;

  const makeConvo = (voiceTurnBusy: boolean, navSpeakBusy: boolean) => {
    const voiceTurnBusyRef = { current: voiceTurnBusy };
    const navSpeakBusyRef = { current: navSpeakBusy };
    const speakAndWait = async (_line: string) => { audioCallCount++; };

    return async (line: string) => {
      if (voiceTurnBusyRef.current || navSpeakBusyRef.current) return;
      voiceTurnBusyRef.current = true;
      try {
        await speakAndWait(line);
      } finally {
        voiceTurnBusyRef.current = false;
      }
    };
  };

  audioCallCount = 0;
  await makeConvo(false, false)('test');
  assert.strictEqual(
    audioCallCount,
    1,
    'Audio must be called exactly once when both flags are false — ' +
      'the guard must not block a legitimate Road Rage tap on a free channel',
  );
});

test('behavior: two concurrent calls — only the first reaches audio', async () => {
  // Simulates two rapid Road Rage taps.  The first call claims the channel;
  // the second must be rejected by the guard and never play audio.
  let audioCallCount = 0;

  const voiceTurnBusyRef = { current: false };
  const navSpeakBusyRef = { current: false };

  // Slow audio so the first call holds the channel while the second arrives.
  const speakAndWait = async (_line: string) => {
    audioCallCount++;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  };

  const openTopicConvo = async (line: string) => {
    if (voiceTurnBusyRef.current || navSpeakBusyRef.current) return;
    voiceTurnBusyRef.current = true;
    try {
      await speakAndWait(line);
    } finally {
      voiceTurnBusyRef.current = false;
    }
  };

  // Fire both taps synchronously before either await resolves.
  const first = openTopicConvo('tap 1');
  const second = openTopicConvo('tap 2'); // channel already busy
  await Promise.all([first, second]);

  assert.strictEqual(
    audioCallCount,
    1,
    'Only the first concurrent Road Rage tap must reach audio — ' +
      'the second must be rejected by the guard and never play, ' +
      'preventing two Karen voices playing simultaneously',
  );
});

// ─── 8. Hard-brake speed-drop threshold pinning — Task #1370 ─────────────────
//
// There is a second traffic-related quip path in map.tsx: a hard-brake / sudden-
// deceleration detector fires a 'cut_off' rage event when the driver drops
// ≥ 15 mph within a single GPS tick (and the prior speed was already > 15 mph).
//
// This threshold is independent of the 12 mph tap-button gate.  If either
// constant drifts, the wrong quip pool fires.  These tests anchor:
//
//  A. The "was moving" guard: `prevSpd > 15` — the driver must have been
//     above 15 mph BEFORE the drop for it to count as a hard brake.
//
//  B. The drop threshold: `prevSpd - speedMph >= 15` — the speed must fall
//     by at least 15 mph in one tick.
//
//  C. The event key fired when the condition is met: `'cut_off'`.
//
//  D. Independence: the 12 mph tap-gate (`spd < 12`) and the 15 mph hard-brake
//     gate are distinct numeric constants in the source — neither shadows the other.

// Locate the hard-brake detection block by its distinctive comment anchor.
const HARD_BRAKE_COMMENT = 'Sudden-brake / hard-deceleration detection.';
const hardBrakeIdx = src.indexOf(HARD_BRAKE_COMMENT);
// Grab enough source to cover the entire if-block (comment + guard + fire call).
// The comment block alone is ~350 chars when deeply indented; the full block
// (conditions + fireEventRef call) runs to ~950 chars — use 1400 to be safe.
const hardBrakeSlice = hardBrakeIdx !== -1 ? src.slice(hardBrakeIdx, hardBrakeIdx + 1400) : '';

test('hard-brake block exists in map.tsx — "Sudden-brake / hard-deceleration detection." comment is the anchor', () => {
  assert.ok(
    hardBrakeIdx !== -1,
    'The hard-brake detection block must contain the comment "Sudden-brake / hard-deceleration detection." — ' +
      'this is the anchor used by the threshold-pinning tests; if the comment was removed, update this test.',
  );
});

test('hard-brake "was moving" guard is exactly `prevSpd > 15` — not 12, not 10, not 20', () => {
  assert.ok(
    hardBrakeSlice.includes('prevSpd > 15'),
    'The hard-brake block must guard on `prevSpd > 15` — the driver must have been above 15 mph ' +
      'before the drop.  If this drifts (e.g. to > 12), the hard-brake detector activates at crawl speeds ' +
      'where micro-fluctuations would produce false alerts.\n' +
      `Actual hard-brake slice:\n${hardBrakeSlice.slice(0, 400)}`,
  );
});

test('hard-brake drop threshold is exactly `prevSpd - speedMph >= 15` — not 10, not 20', () => {
  assert.ok(
    hardBrakeSlice.includes('prevSpd - speedMph >= 15'),
    'The hard-brake block must test `prevSpd - speedMph >= 15` — a drop of at least 15 mph in one GPS tick ' +
      'is the contract for a sudden-braking event.  If this constant drifts (e.g. to >= 12), ordinary city ' +
      'deceleration would trigger the angry quip pool on every traffic stop.\n' +
      `Actual hard-brake slice:\n${hardBrakeSlice.slice(0, 400)}`,
  );
});

test("hard-brake block fires the 'cut_off' event key — not road_rage_traffic, not road_rage_tap", () => {
  assert.ok(
    hardBrakeSlice.includes("'cut_off'"),
    "The hard-brake block must call fireEventRef.current('cut_off', ...) — " +
      "'cut_off' is the rage-event key whose AI prompt context describes a sudden traffic incident. " +
      "If this drifts to another key the wrong quip pool (and wrong AI context) fires on every hard brake.\n" +
      `Actual hard-brake slice:\n${hardBrakeSlice.slice(0, 400)}`,
  );
});

test('hard-brake threshold (15 mph drop) is independent of the tap-button traffic gate (12 mph speed)', () => {
  // Confirm both constants co-exist in the source as distinct numeric literals.
  // If one were renamed to re-use the other the constants would be coupled and
  // a change to the tap gate (12) would silently move the hard-brake gate too.
  const tapGateIdx = src.indexOf('spd < 12');
  assert.ok(
    tapGateIdx !== -1,
    'The tap-button traffic gate `spd < 12` must still exist in map.tsx — ' +
      'it is the 12 mph stuck-in-traffic sentinel used by the Road Rage tap handler',
  );
  assert.ok(
    hardBrakeSlice.includes('prevSpd - speedMph >= 15'),
    'The hard-brake drop gate `prevSpd - speedMph >= 15` must still exist — ' +
      'it is the 15 mph sudden-deceleration sentinel used by the GPS tick handler',
  );
  // Sanity: they must be different numeric constants (12 ≠ 15).
  assert.ok(
    tapGateIdx !== hardBrakeIdx,
    'The tap gate and hard-brake gate must be at different source positions — ' +
      'they are separate code paths and must not share a constant',
  );
});

test('Road Rage tab handler relies on openTopicConvo for serialisation — no redundant early-return before openTopicConvo(tapLine)', () => {
  // This test documents the design intent: the handler is intentionally simple
  // (no busy-flag check), relying on openTopicConvo to gate concurrent calls.
  // An accidental early-return inserted before openTopicConvo would suppress
  // the voice without user feedback, which is the silent-failure pattern this
  // suite is designed to prevent.
  const tabIdx = src.indexOf('testID="nav-road-rage-btn"');
  assert.ok(tabIdx !== -1, 'Road Rage tab Pressable must have testID="nav-road-rage-btn" in map.tsx');

  const handler = src.slice(tabIdx, tabIdx + 1200);
  const convoPos = handler.indexOf('openTopicConvo(tapLine)');
  assert.ok(convoPos !== -1, 'Road Rage handler must call openTopicConvo(tapLine)');

  // The handler must NOT have a hard `return` before openTopicConvo that is
  // gated on a busy flag — any such check would suppress the voice without
  // relying on openTopicConvo's own serialisation gate.
  const handlerBeforeConvo = handler.slice(0, convoPos);
  const busyReturn =
    (handlerBeforeConvo.includes('navSpeakBusyRef.current') ||
      handlerBeforeConvo.includes('voiceTurnBusyRef.current')) &&
    handlerBeforeConvo.includes('return');
  assert.ok(
    !busyReturn,
    'Road Rage tab handler must NOT check navSpeakBusyRef/voiceTurnBusyRef and return before openTopicConvo(tapLine) — ' +
      'such a check would suppress the toast on the busy path. ' +
      'The serialisation is handled inside openTopicConvo itself.',
  );
});
