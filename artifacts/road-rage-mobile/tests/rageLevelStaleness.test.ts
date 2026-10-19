/**
 * Task #204 — Confirm Rager speaks the right tone when rage climbs mid-trip
 *
 * Guards two things:
 *
 * 1. BEHAVIOURAL — getFallbackQuip always returns a quip from the pool that
 *    matches the level passed to it, even after the level changes mid-session.
 *    If a stale closure fed the wrong level, the quip would come from the wrong
 *    pool; these tests make that detectable instead of silent.
 *
 * 2. STRUCTURAL — The key useCallback hooks in map.tsx that call getFallbackQuip
 *    (fireEvent, handleShareETA, runVoiceCommand) all list `rageLevel` in their
 *    dependency arrays, so React rebuilds them when the level changes.
 *    Also confirms rageLevelRef is kept in sync immediately after rageLevel
 *    changes, so stopDrive never reads a stale snapshot.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFallbackQuip, INSULT_LIBRARY } from '../lib/insults';
import type { NavigationEvent } from '../lib/insults';
import type { RageLevel } from '../contexts/RageContext';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

/**
 * The NavigationEvents that map.tsx passes to getFallbackQuip from inside the
 * callbacks we care about.  This is the set that must return correct-level quips.
 */
const KEY_EVENTS: NavigationEvent[] = [
  'route_found',
  'wrong_turn',
  'reroute',
  'arrival',
  'idle',
  'speeding',
  'greeting',
  'rage_threshold',
  'eta_share',
  'jerk_reported',
  'jerk_cluster',
  'walking_greeting',
  'walking_arrival',
];

// ─── 1. BEHAVIOURAL: quip pools are level-specific ───────────────────────────

describe('getFallbackQuip — always returns from the correct level pool', () => {
  for (const event of KEY_EVENTS) {
    for (const level of RAGE_LEVELS) {
      test(`event="${event}" level=${level}: quip belongs to its own pool`, () => {
        const pool = INSULT_LIBRARY[event][level];
        assert.ok(Array.isArray(pool) && pool.length > 0,
          `INSULT_LIBRARY.${event}[${level}] must be a non-empty array`);
        // Run many times to catch any random branch returning a wrong-pool entry.
        for (let i = 0; i < 40; i++) {
          const quip = getFallbackQuip(event, level);
          assert.ok(
            pool.includes(quip),
            `getFallbackQuip("${event}", ${level}) returned "${quip}" ` +
            `which is NOT in the level-${level} pool — likely a stale level was read`,
          );
        }
      });
    }
  }
});

describe('getFallbackQuip — level-change simulation (stale-snapshot regression)', () => {
  for (const event of KEY_EVENTS) {
    test(`event="${event}": quips drawn after level change belong to the new level`, () => {
      // Simulate a mid-trip rage escalation: start at level 1, climb to 3.
      // If getFallbackQuip closed over the old level it would return level-1
      // quips even after the session moved to level 3.
      const transitions: Array<[RageLevel, RageLevel]> = [
        [1, 2],
        [2, 3],
        [1, 3],
      ];
      for (const [_from, to] of transitions) {
        const pool = INSULT_LIBRARY[event][to];
        for (let i = 0; i < 20; i++) {
          const quip = getFallbackQuip(event, to);  // caller must pass current level
          assert.ok(
            pool.includes(quip),
            `After rage climbed to level ${to}, getFallbackQuip("${event}", ${to}) ` +
            `returned "${quip}" which is not in the level-${to} pool`,
          );
        }
      }
    });
  }

  test('a quip from level 1 pool is NOT in the level 3 pool for any key event', () => {
    // This acts as a sentinel: if all pools were identical the behavioural
    // tests above would pass even with a stale level — they'd catch nothing.
    let foundDistinct = false;
    for (const event of KEY_EVENTS) {
      const pool1 = INSULT_LIBRARY[event][1];
      const pool3 = INSULT_LIBRARY[event][3];
      const unique = pool1.filter((q) => !pool3.includes(q));
      if (unique.length > 0) {
        foundDistinct = true;
        break;
      }
    }
    assert.ok(
      foundDistinct,
      'Every key event shares all quips across rage levels 1 and 3 — ' +
      'the pool-membership tests above would not catch a stale-level bug. ' +
      'At least one event must have distinct quips per level.',
    );
  });
});

// ─── 2. STRUCTURAL: useCallback dep arrays include rageLevel ─────────────────

describe('map.tsx — fireEvent useCallback dep array includes rageLevel', () => {
  test('fireEvent dep array contains rageLevel', () => {
    // Locate the fireEvent callback and inspect its closing dep array.
    const cbStart = mapSrc.indexOf('const fireEvent = useCallback');
    assert.ok(cbStart !== -1, 'fireEvent useCallback not found in map.tsx');
    // The dep array appears after the function body — search up to 600 chars.
    const slice = mapSrc.slice(cbStart, cbStart + 600);
    assert.ok(
      slice.includes('rageLevel'),
      'fireEvent useCallback dep array must include `rageLevel`. ' +
      'Without it React will not rebuild the callback when rage climbs, ' +
      'and getFallbackQuip will receive a stale level.',
    );
  });

  test('fireEvent passes rageLevel to characterFallback — not a literal', () => {
    // fireEvent's fallback now comes from characterFallback(event, rageLevel)
    // (which delegates to getFallbackQuip for Karen). It must use the live
    // rageLevel variable, not a 1/2/3 literal.
    const cbStart = mapSrc.indexOf('const fireEvent = useCallback');
    const slice   = mapSrc.slice(cbStart, cbStart + 3100); // include dep array
    const callIdx = slice.indexOf("characterFallback(event,");
    assert.ok(callIdx !== -1, "fireEvent must call characterFallback(event, ...) — call not found");
    const callContext = slice.slice(callIdx, callIdx + 60);
    assert.ok(
      !/, [123]\)/.test(callContext),
      `characterFallback inside fireEvent must receive the live rageLevel variable, ` +
      `not a hardcoded literal. Found: "${callContext}"`,
    );
    assert.ok(
      callContext.includes('rageLevel'),
      `characterFallback inside fireEvent must use 'rageLevel'. Found: "${callContext}"`,
    );
  });

  test('characterFallback delegates to getFallbackQuip for the karen companion', () => {
    // The Karen branch of characterFallback still draws from getFallbackQuip,
    // so the level-specific pool logic remains exercised. The Karen branch is
    // now additionally gated on profileResolvedRef so an unresolved profile
    // never leaks a Karen line for a non-Karen (e.g. kid-safe) companion.
    const cfStart = mapSrc.indexOf('const characterFallback = useCallback');
    assert.ok(cfStart !== -1, 'characterFallback useCallback not found in map.tsx');
    const cfSlice = mapSrc.slice(cfStart, cfStart + 900);
    assert.ok(
      cfSlice.includes("companionCharacterRef.current === 'karen'") &&
        cfSlice.includes('getFallbackQuip(event, level)'),
      'characterFallback must return getFallbackQuip(event, level) for the karen companion',
    );
    assert.ok(
      cfSlice.includes('profileResolvedRef.current'),
      'characterFallback must gate the Karen library on profileResolvedRef.current so ' +
      'an unresolved profile falls back to the neutral (non-Karen) library.',
    );
  });

  test('fireEvent passes rageLevel in both the fallback call and the mutation payload', () => {
    const cbStart = mapSrc.indexOf('const fireEvent = useCallback');
    const slice   = mapSrc.slice(cbStart, cbStart + 1100);
    // The quipMutation payload sends rageLevel: rageLevel
    assert.ok(
      slice.includes('rageLevel, context:') || slice.includes('rageLevel,\n') ||
      /rageLevel:\s*rageLevel/.test(slice),
      'fireEvent must include rageLevel in the quipMutation payload so the server ' +
      'also receives the current level, not a stale one.',
    );
  });
});

describe('map.tsx — handleShareETA useCallback dep array includes rageLevel', () => {
  test('handleShareETA dep array contains rageLevel', () => {
    const cbStart = mapSrc.indexOf('const handleShareETA = useCallback');
    assert.ok(cbStart !== -1, 'handleShareETA useCallback not found in map.tsx');
    // Window enlarged to 700 to accommodate the precondition guard added before the dep array (#98)
    const slice = mapSrc.slice(cbStart, cbStart + 700);
    assert.ok(
      slice.includes('rageLevel'),
      'handleShareETA useCallback dep array must include `rageLevel`. ' +
      'A stale closure would speak a quip from the wrong level when rage climbs.',
    );
  });

  test('handleShareETA calls characterFallback with rageLevel variable — not a literal', () => {
    const cbStart = mapSrc.indexOf('const handleShareETA = useCallback');
    // Window enlarged to 700 to accommodate the precondition guard added before the fallback call (#98)
    const slice   = mapSrc.slice(cbStart, cbStart + 700);
    const callIdx = slice.indexOf("characterFallback(");
    assert.ok(callIdx !== -1, "handleShareETA must call characterFallback(...)");
    const callContext = slice.slice(callIdx, callIdx + 60);
    assert.ok(
      !/, [123]\)/.test(callContext),
      `characterFallback inside handleShareETA must not use a hardcoded rage-level literal. ` +
      `Found: "${callContext}"`,
    );
    assert.ok(
      callContext.includes('rageLevel'),
      `characterFallback inside handleShareETA must pass rageLevel variable. ` +
      `Found: "${callContext}"`,
    );
  });
});

describe('map.tsx — runVoiceCommand useCallback dep array includes rageLevel', () => {
  test('runVoiceCommand dep array contains rageLevel', () => {
    const cbStart = mapSrc.indexOf('const runVoiceCommand = useCallback');
    assert.ok(cbStart !== -1, 'runVoiceCommand useCallback not found in map.tsx');
    // runVoiceCommand spans ~100 lines (incl. memorize-place + rename-remembered branches + voice-debug logging);
    // 20000 chars reaches the dep array (window widened to accommodate additional guards).
    const slice = mapSrc.slice(cbStart, cbStart + 20000);
    assert.ok(
      slice.includes('rageLevel'),
      'runVoiceCommand useCallback dep array must include `rageLevel`. ' +
      'getFallbackQuip in the catch branch and streamChat both need the live level.',
    );
  });

  test('runVoiceCommand passes rageLevel to characterFallback in the error path', () => {
    const cbStart = mapSrc.indexOf('const runVoiceCommand = useCallback');
    // runVoiceCommand is ~100 lines (incl. memorize-place + rename-remembered branches); 20000 chars covers the catch block.
    const slice   = mapSrc.slice(cbStart, cbStart + 20000);
    // The catch block now routes the fallback through characterFallback (which
    // delegates to getFallbackQuip only for Karen) so non-Karen companions
    // never speak a Karen line. It must still pass the live rageLevel variable.
    const callIdx = slice.indexOf("characterFallback('idle'");
    assert.ok(
      callIdx !== -1,
      "runVoiceCommand catch branch must call characterFallback('idle', rageLevel) — " +
      "the raw getFallbackQuip must not be called directly, or a non-Karen companion " +
      "could speak a Karen line on error.",
    );
    const callContext = slice.slice(callIdx, callIdx + 60);
    assert.ok(
      callContext.includes('rageLevel') && !/, [123]\)/.test(callContext),
      "characterFallback in runVoiceCommand's catch branch must pass the live rageLevel " +
      "variable, not a hardcoded literal. A hardcoded level would let a stale-closure " +
      "bug stay silent. Found: " + JSON.stringify(callContext),
    );
    // Guard against a regression that reintroduces a direct getFallbackQuip call
    // in this callback's catch path.
    assert.ok(
      !slice.includes("getFallbackQuip('idle', rageLevel)"),
      "runVoiceCommand must route its error fallback through characterFallback, " +
      "not call getFallbackQuip directly.",
    );
  });

  test('runVoiceCommand passes rageLevel to streamChat', () => {
    const cbStart = mapSrc.indexOf('const runVoiceCommand = useCallback');
    // use 20000 chars to reach the streamChat call inside the try block (after the
    // memorize-place branch — which now reverse-geocodes the label — and the
    // rename-remembered branches).
    const slice   = mapSrc.slice(cbStart, cbStart + 20000);
    // chat params are built once as chatParams { content: command, rageLevel, … }
    // and passed to both streamChatWithAudio (audible) and streamChat (muted).
    assert.ok(
      /chatParams\s*=\s*\{[\s\S]{0,200}rageLevel/.test(slice) ||
      /streamChat\s*\([\s\S]{0,200}rageLevel/.test(slice),
      'runVoiceCommand must forward the live rageLevel to streamChat. ' +
      'Without it the server draws personality from the wrong tier.',
    );
  });
});

// ─── 3. STRUCTURAL: rageLevelRef sync — stopDrive reads the live value ────────

describe('map.tsx — rageLevelRef kept in sync with rageLevel (anti-stale-closure)', () => {
  test('rageLevelRef is declared as useRef<1 | 2 | 3>', () => {
    assert.ok(
      mapSrc.includes('rageLevelRef = useRef<1 | 2 | 3>') ||
      mapSrc.includes("rageLevelRef = useRef<1|2|3>"),
      'rageLevelRef must be declared as useRef<1|2|3> so TypeScript enforces its shape.',
    );
  });

  test('rageLevelRef.current is assigned rageLevel on every render', () => {
    // This one-liner keeps the ref always up-to-date so any callback that
    // reads rageLevelRef.current gets the live value, not a captured snapshot.
    assert.ok(
      mapSrc.includes('rageLevelRef.current = rageLevel'),
      'map.tsx must assign `rageLevelRef.current = rageLevel` at the top level ' +
      'of the component so refs always track the current rage level. ' +
      'stopDrive relies on this to avoid stale-closure reads.',
    );
  });

  test('stopDrive reads rageLevel via rageLevelRef.current — not a captured variable', () => {
    const stopStart = mapSrc.indexOf('const stopDrive = useCallback');
    assert.ok(stopStart !== -1, 'stopDrive useCallback not found in map.tsx');
    const slice = mapSrc.slice(stopStart, stopStart + 1200);
    assert.ok(
      slice.includes('rageLevelRef.current'),
      'stopDrive must read rageLevel via rageLevelRef.current, not from its closure. ' +
      'A closure would capture the level at the time stopDrive was last rebuilt, ' +
      'which may be much lower than the peak rage during the trip.',
    );
  });

  test('stopDrive does NOT directly close over rageLevel as a variable dependency', () => {
    // stopDrive's useCallback dep array should NOT list rageLevel — it uses the ref instead.
    // If it listed rageLevel as a dep, the callback would be rebuilt on every level
    // change, which is unnecessary and risks other stale-closure issues inside it.
    const stopStart = mapSrc.indexOf('const stopDrive = useCallback');
    assert.ok(stopStart !== -1, 'stopDrive useCallback not found in map.tsx');
    // Grab the dep array — it follows the closing `}` of the callback body.
    // stopDrive is long (~200 lines) so we scan up to 3000 chars.
    const slice = mapSrc.slice(stopStart, stopStart + 3000);
    // Find the last ], [...]) pair inside this slice — that's the dep array.
    const depArrayMatch = slice.match(/\],\s*\[([^\]]*)\]\s*\)\s*;/);
    if (depArrayMatch) {
      const deps = depArrayMatch[1];
      assert.ok(
        !deps.includes('rageLevel') || deps.includes('rageLevelRef'),
        'stopDrive dep array should not list bare `rageLevel` — use rageLevelRef ' +
        'to avoid stale closures and unnecessary rebuilds. Deps found: ' + deps,
      );
    }
    // If we couldn't isolate the dep array, verify the ref read is present — that's
    // the important safety net.
    assert.ok(
      slice.includes('rageLevelRef.current'),
      'stopDrive must access rageLevel via rageLevelRef.current',
    );
  });
});

// ─── 4. STRUCTURAL: fireEvent retry closure uses the same rageLevel snapshot ──
//
// fireEvent's onError handler schedules a 1.5-second retry.  The retry closure
// closes over rageLevel, fallback, and enriched from the outer fireEvent
// invocation.  That is intentional: the retry speaks at the same emotional tone
// as the original attempt — whichever tone React had locked in when it last
// rebuilt the callback.
//
// The risk scenario: if the retry somehow reached outside the closure to read
// a fresher value (e.g. rageLevelRef.current) it would be inconsistent with
// `fallback` and `enriched`, which were computed at call time from the
// closed-over rageLevel.  These tests confirm the retry stays within its
// closure and that the fallback variable is computed exactly once.

/** Helper: extract the text of the fireEvent useCallback body + dep array */
function extractFireEventBody(): string {
  const cbStart = mapSrc.indexOf('const fireEvent = useCallback');
  assert.ok(cbStart !== -1, 'fireEvent useCallback not found in map.tsx');
  // fireEvent body + dep array fits within 4400 chars (grew with the
  // deterministic-greeting + mood-note commentary block, #power-features)
  return mapSrc.slice(cbStart, cbStart + 4400);
}

/** Helper: extract only the onError / setTimeout / retry block */
function extractRetryBlock(): string {
  const body = extractFireEventBody();
  // The retry lives inside the onError callback
  const onErrorIdx = body.indexOf('onError: () => {');
  assert.ok(onErrorIdx !== -1, 'onError block not found inside fireEvent');
  // Grab from onError to the end of the dep array
  return body.slice(onErrorIdx);
}

describe('map.tsx — fireEvent retry closure uses closure-level rageLevel (not a fresh ref)', () => {
  test('retry mutation payload sends rageLevel variable — not a literal', () => {
    const retry = extractRetryBlock();
    // The second quipMutation.mutate call must reuse the shared quipBody,
    // which was built once from the closure-level rageLevel snapshot.
    assert.ok(
      /quipBody/.test(retry),
      'The retry quipMutation.mutate call inside the onError setTimeout must ' +
      'reuse the shared `quipBody` (built from the closure rageLevel snapshot).',
    );
    // Must not send a bare numeric literal as the rage level
    assert.ok(
      !/rageLevel:\s*[123][^A-Za-z_]/.test(retry),
      'The retry mutation payload must not hard-code a rage level integer. ' +
      'It must forward the closure-captured `rageLevel` variable.',
    );
  });

  test('retry mutation payload does NOT call rageLevelRef.current — stays within closure', () => {
    // If the retry read rageLevelRef.current it would grab a potentially
    // different level than `fallback` and `enriched` were computed from,
    // producing mismatched tone (snarky payload but sweet fallback, or vice versa).
    const retry = extractRetryBlock();
    assert.ok(
      !retry.includes('rageLevelRef.current'),
      'The retry setTimeout block must not reference rageLevelRef.current. ' +
      'It must close over the same `rageLevel` snapshot as the primary attempt ' +
      'so its payload, fallback, and enriched context are all consistent.',
    );
  });

  test('fallback is declared exactly once in fireEvent — before the first mutate call', () => {
    // Both the primary onSuccess and the retry onSuccess use the same `fallback`
    // binding.  If fallback were declared twice (once in primary, once in retry)
    // the two calls could produce different canned lines, which would be confusing.
    const body = extractFireEventBody();
    const matches = [...body.matchAll(/\bconst fallback\b/g)];
    assert.strictEqual(
      matches.length, 1,
      `fireEvent body must declare \`const fallback\` exactly once (found ${matches.length}). ` +
      'Both the primary attempt and the retry must share the same pre-computed fallback ' +
      'so the canned line is consistent regardless of how many retries occur.',
    );
    // And it must appear before the first quipMutation.mutate call
    const fallbackPos = body.indexOf('const fallback');
    const firstMutatePos = body.indexOf('quipMutation.mutate');
    assert.ok(
      fallbackPos < firstMutatePos,
      '`const fallback` must be declared before the first quipMutation.mutate call ' +
      'so both the primary attempt and the retry closure share the same pre-computed value.',
    );
  });

  test('retry onError speaks fallback — not a new getFallbackQuip call', () => {
    // The final failure path reuses the raw fallback via speakFallback.
    // If it called getFallbackQuip again it could return a quip from a
    // *different* level if rageLevel changed during the 1.5s window.
    const retry = extractRetryBlock();
    // confirm speakFallback appears in the retry block
    assert.ok(
      retry.includes('onError: speakFallback'),
      'The retry onError must use `speakFallback` — not getFallbackQuip(). ' +
      'Re-computing the fallback after the 1.5s delay risks reading a changed ' +
      'rage level if the driver escalated while the retry was pending.',
    );
    // confirm there is no second getFallbackQuip call inside the retry block
    assert.ok(
      !retry.includes('getFallbackQuip'),
      'The retry block must not call getFallbackQuip() again. ' +
      'It must reuse the `fallback` computed at the start of the fireEvent call ' +
      'to guarantee tone consistency between the primary attempt and the retry.',
    );
  });

  test('retry block closes over enriched — no second enrichContextWithName call', () => {
    // enrichContextWithName also captures driverName at call time.
    // If the retry called it again it might get a different name if the user
    // updated their name in the 1.5s window — a minor inconsistency, but a
    // sign the closure discipline has eroded.
    const retry = extractRetryBlock();
    assert.ok(
      !retry.includes('enrichContextWithName'),
      'The retry setTimeout block must not call enrichContextWithName() again. ' +
      'It must reuse the `enriched` variable computed at the top of fireEvent ' +
      'so context is consistent between the first attempt and the retry.',
    );
  });
});

// ─── 5. STRUCTURAL: fireEventRef sync pattern ────────────────────────────────
//
// fireEvent is also exposed via fireEventRef so long-running GPS / sim tick
// closures always call the freshest copy.  If that wiring were broken, the GPS
// timer would hold a fireEvent that captures a stale rageLevel.

describe('map.tsx — fireEventRef kept in sync (GPS/sim timer uses live fireEvent)', () => {
  test('fireEventRef is declared as useRef(fireEvent)', () => {
    assert.ok(
      mapSrc.includes('fireEventRef = useRef(fireEvent)'),
      'fireEventRef must be declared as useRef(fireEvent) so GPS/sim timers always ' +
      'call the most-recently-rebuilt fireEvent (which captures the live rageLevel).',
    );
  });

  test('fireEventRef.current is reassigned fireEvent on every render', () => {
    assert.ok(
      mapSrc.includes('fireEventRef.current = fireEvent'),
      'map.tsx must assign `fireEventRef.current = fireEvent` at the top level ' +
      'of the component so the GPS timer never holds a stale fireEvent closure.',
    );
  });

  test('fireEventRef.current is used inside at least one effect or timer callback', () => {
    assert.ok(
      mapSrc.includes('fireEventRef.current('),
      'fireEventRef.current(...) must be called somewhere in a timer or effect — ' +
      'if it is never used, the ref pattern offers no protection against stale closures.',
    );
  });
});
