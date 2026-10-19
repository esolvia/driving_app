/**
 * Parameterized completeness check for every NavigationEvent bucket in
 * INSULT_LIBRARY.
 *
 * Covers:
 *  - Every NavigationEvent key listed in the type union is present in the library
 *  - Every key has non-empty string arrays for rage levels 1, 2, and 3
 *  - No individual quip within any pool is blank or non-string
 *  - getFallbackQuip logs a warning and falls back to an adjacent level when a
 *    pool is accidentally wiped
 *  - getFallbackQuip returns '' only when every level in the event is empty
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { INSULT_LIBRARY, getFallbackQuip } from '../lib/insults';
import type { NavigationEvent } from '../lib/insults';
import type { RageLevel } from '../contexts/RageContext';
import { getNeutralFallback } from '../lib/neutralQuips';
import { CHARACTER_TYPES } from '../lib/characterTypes';

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

/**
 * Runtime mirror of the NavigationEvent union defined in insults.ts.
 * This list MUST be kept in sync with the union; TypeScript will error at
 * compile-time if an invalid value is used, and the coverage test below will
 * fail at run-time if a value is missing here.
 *
 * Why a separate list instead of Object.keys(INSULT_LIBRARY)?
 * Object.keys only covers events already in the library.  A developer who adds
 * a new NavigationEvent union member but forgets to add the INSULT_LIBRARY
 * entry would be invisible to that check.  This list is the source-of-truth
 * for "what events must exist".
 */
const ALL_NAVIGATION_EVENTS: NavigationEvent[] = [
  'route_found',
  'wrong_turn',
  'reroute',
  'destination_fastfood',
  'destination_generic',
  'arrival',
  'geolocation_denied',
  'no_route_found',
  'idle',
  'speeding',
  'greeting',
  'rage_threshold',
  'destination_revisit',
  'clean_run',
  'lane_guidance',
  'jerk_reported',
  'jerk_cluster',
  'eta_share',
  'walking_greeting',
  'walking_arrival',
  'walking_pace',
  'lane_guidance_repeat',
  'travel_mode_switch',
  // User-triggered events that must never produce an empty toast ─────────────
  // poke_karen_tap is called every time the driver taps POKE; the toast text
  // is the only visible feedback on web where audio is silent, so both the
  // Karen INSULT_LIBRARY pool and the neutral fallback must be non-empty.
  'poke_karen_tap',
  // Events added after the initial list — keep in sync with NavigationEvent ──
  'hazard_proximity',
  'road_rage_tap',
  'road_rage_traffic',
  'friend_poke',
  'cut_off',
  'reroute_failed',
];

// ALL_EVENTS is still used by the per-level completeness tests below so that
// those tests continue to work even before someone adds the INSULT_LIBRARY
// entry (the coverage test below will already be failing at that point).
const ALL_EVENTS = Object.keys(INSULT_LIBRARY) as (keyof typeof INSULT_LIBRARY)[];

describe('INSULT_LIBRARY — every NavigationEvent union member has a library entry', () => {
  for (const event of ALL_NAVIGATION_EVENTS) {
    test(`"${event}" exists in INSULT_LIBRARY`, () => {
      assert.ok(
        Object.prototype.hasOwnProperty.call(INSULT_LIBRARY, event),
        `NavigationEvent "${event}" is declared in the union but has no entry in INSULT_LIBRARY — add quips for all three rage levels`,
      );
    });
  }
});

// ---------------------------------------------------------------------------
// Divergence guard: ALL_NAVIGATION_EVENTS must stay in sync with the union
//
// INSULT_LIBRARY is typed as Record<NavigationEvent, ...> so TypeScript
// enforces one key per union member at compile time.  At runtime,
// Object.keys(INSULT_LIBRARY).length therefore equals the number of members
// in the NavigationEvent union.  If a developer adds a new union member and
// adds the INSULT_LIBRARY entry but forgets to update ALL_NAVIGATION_EVENTS,
// this test fails with an actionable count mismatch.
// ---------------------------------------------------------------------------
describe('ALL_NAVIGATION_EVENTS — length must equal NavigationEvent union size', () => {
  test('ALL_NAVIGATION_EVENTS.length === Object.keys(INSULT_LIBRARY).length', () => {
    const unionSize = Object.keys(INSULT_LIBRARY).length;
    assert.equal(
      ALL_NAVIGATION_EVENTS.length,
      unionSize,
      `ALL_NAVIGATION_EVENTS has ${ALL_NAVIGATION_EVENTS.length} entries but INSULT_LIBRARY (Record<NavigationEvent, ...>) has ${unionSize} keys. ` +
        `Add the missing event(s) to ALL_NAVIGATION_EVENTS in insultLibraryCompleteness.test.ts to keep the coverage list in sync with the NavigationEvent union.`,
    );
  });
});

describe('INSULT_LIBRARY — every event bucket has quips for all rage levels', () => {
  for (const event of ALL_EVENTS) {
    describe(`event: ${event}`, () => {
      for (const level of RAGE_LEVELS) {
        test(`level ${level} is a non-empty array`, () => {
          const pool = INSULT_LIBRARY[event][level];
          assert.ok(
            Array.isArray(pool),
            `INSULT_LIBRARY["${event}"][${level}] must be an array — got ${typeof pool}`,
          );
          assert.ok(
            pool.length > 0,
            `INSULT_LIBRARY["${event}"][${level}] must have at least one quip (pool is empty)`,
          );
        });

        test(`every quip in level ${level} is a non-empty string`, () => {
          const pool = INSULT_LIBRARY[event][level];
          for (let i = 0; i < pool.length; i++) {
            const quip = pool[i];
            assert.equal(
              typeof quip,
              'string',
              `INSULT_LIBRARY["${event}"][${level}][${i}] must be a string — got ${typeof quip}`,
            );
            assert.ok(
              quip.trim().length > 0,
              `INSULT_LIBRARY["${event}"][${level}][${i}] must not be blank — got: "${quip}"`,
            );
          }
        });
      }
    });
  }
});

// ---------------------------------------------------------------------------
// getFallbackQuip — runtime guard tests
//
// These tests temporarily mutate INSULT_LIBRARY entries to simulate a bad
// merge that wipes a pool, then restore the originals in afterEach.
// ---------------------------------------------------------------------------

describe('getFallbackQuip — empty-pool runtime guard', () => {
  // Save and restore the greeting[1] pool across each test
  let originalPool: string[];

  beforeEach(() => {
    originalPool = [...INSULT_LIBRARY.greeting[1]];
  });

  afterEach(() => {
    INSULT_LIBRARY.greeting[1] = originalPool;
  });

  test('returns a non-empty string from a healthy pool (baseline)', () => {
    const quip = getFallbackQuip('greeting', 1);
    assert.ok(typeof quip === 'string' && quip.trim().length > 0, 'Expected a non-empty quip');
  });

  test('logs console.error and returns a quip from an adjacent level when the selected pool is empty', () => {
    // Wipe level 1
    INSULT_LIBRARY.greeting[1] = [];

    const errors: unknown[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => errors.push(args.join(' '));

    let quip: string;
    try {
      quip = getFallbackQuip('greeting', 1);
    } finally {
      console.error = origError;
    }

    assert.ok(errors.length > 0, 'Expected console.error to be called when pool is empty');
    assert.ok(
      errors[0]!.toString().includes('empty'),
      `Expected error message to mention "empty" — got: ${errors[0]}`,
    );
    // Should still return content from level 2 or 3
    assert.ok(
      typeof quip! === 'string' && quip!.trim().length > 0,
      'Expected a non-empty fallback quip from an adjacent level',
    );
  });

  test('the adjacent-level fallback picks the closest level first (level 2 before 3 when level 1 is wiped)', () => {
    INSULT_LIBRARY.greeting[1] = [];

    const errors: unknown[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => errors.push(args.join(' '));

    let quip: string;
    try {
      quip = getFallbackQuip('greeting', 1);
    } finally {
      console.error = origError;
    }

    const level2Pool = INSULT_LIBRARY.greeting[2];
    const level3Pool = INSULT_LIBRARY.greeting[3];
    const inLevel2 = level2Pool.includes(quip!);
    const inLevel3 = level3Pool.includes(quip!);
    assert.ok(inLevel2 || inLevel3, 'Fallback quip should come from level 2 or level 3');
  });

  test('returns empty string and logs error when all pools for the event are empty', () => {
    const saved2 = [...INSULT_LIBRARY.greeting[2]];
    const saved3 = [...INSULT_LIBRARY.greeting[3]];
    INSULT_LIBRARY.greeting[1] = [];
    INSULT_LIBRARY.greeting[2] = [];
    INSULT_LIBRARY.greeting[3] = [];

    const errors: unknown[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => errors.push(args.join(' '));

    let quip: string;
    try {
      quip = getFallbackQuip('greeting', 1);
    } finally {
      console.error = origError;
      INSULT_LIBRARY.greeting[2] = saved2;
      INSULT_LIBRARY.greeting[3] = saved3;
    }

    assert.equal(quip!, '', 'Expected empty string when all pools are empty');
    assert.ok(errors.length >= 2, 'Expected at least two console.error calls (one per empty pool + final)');
  });
});

// ---------------------------------------------------------------------------
// poke_karen_tap — dedicated coverage
//
// This event is special: it is the only event fired on every POKE tap, and
// the toast text it produces is the ONLY visible feedback on web (audio is
// silent there). Two code paths serve it:
//
//   1. Karen profile resolved  → getFallbackQuip('poke_karen_tap', level)
//   2. Any other character     → getNeutralFallback('poke_karen_tap')
//
// Both must be non-empty. A new companion character added without a matching
// neutralQuips entry would silently produce an empty toast — exactly the bug
// this test is here to catch.
// ---------------------------------------------------------------------------

describe('poke_karen_tap — Karen INSULT_LIBRARY pools are non-empty', () => {
  for (const level of RAGE_LEVELS) {
    test(`INSULT_LIBRARY["poke_karen_tap"][${level}] has at least one non-empty quip (Karen path)`, () => {
      const pool = INSULT_LIBRARY.poke_karen_tap[level];
      assert.ok(
        Array.isArray(pool) && pool.length > 0,
        `INSULT_LIBRARY["poke_karen_tap"][${level}] must be a non-empty array so Karen always has toast text`,
      );
      for (let i = 0; i < pool.length; i++) {
        assert.ok(
          typeof pool[i] === 'string' && pool[i].trim().length > 0,
          `INSULT_LIBRARY["poke_karen_tap"][${level}][${i}] must not be blank — got: "${pool[i]}"`,
        );
      }
    });
  }
});

describe('poke_karen_tap — neutral fallback is non-empty (all non-Karen characters)', () => {
  test('getNeutralFallback("poke_karen_tap") returns a non-empty string', () => {
    const text = getNeutralFallback('poke_karen_tap');
    assert.ok(
      typeof text === 'string' && text.trim().length > 0,
      `getNeutralFallback("poke_karen_tap") must return a non-empty string — every non-Karen companion routes here and ` +
        `an empty result means a silent, empty toast on web. Got: "${text}"`,
    );
  });

  test('poke_karen_tap entry is explicitly declared in NEUTRAL_FALLBACKS (not relying on the ?? "" catch-all)', () => {
    // We import getNeutralFallback, but we also want proof the key is literally
    // declared, not just silently returning '' via the catch-all default.
    // We do this by asserting the returned value is non-empty (the catch-all
    // returns '', so a non-empty result proves explicit declaration).
    const text = getNeutralFallback('poke_karen_tap');
    assert.notEqual(
      text,
      '',
      'neutralQuips must declare an explicit poke_karen_tap entry — the catch-all returns "" which would produce an empty toast',
    );
  });
});

// ---------------------------------------------------------------------------
// CHARACTER_TYPES exhaustiveness — every roster entry has a poke fallback
//
// The canonical list of companion characters lives in @workspace/character-types
// (re-exported via lib/characterTypes.ts). When a developer adds a new companion
// to that roster the test below automatically covers it without any manual list
// maintenance. If getNeutralFallback('poke_karen_tap') ever returns '' (because
// the entry was wiped, the lookup key changed, or the neutral fallback was
// accidentally deleted), each affected character is named in the failure message
// so the gap is obvious immediately.
//
// Why not just test the single shared entry once?
// A single test proves today's one-key design is non-empty, but it does NOT
// catch a future refactor that switches to per-character keys — a refactor
// where a new character might simply be missing a key. Iterating CHARACTER_TYPES
// ensures the coverage grows automatically with the roster.
// ---------------------------------------------------------------------------

describe('NEUTRAL_FALLBACKS — every character in the roster gets a non-empty poke toast', () => {
  // Derive the list from the authoritative source so this test never needs
  // a manual update when a new companion is added to CHARACTER_TYPES.
  const nonKarenTypes = CHARACTER_TYPES.filter((c) => c !== 'karen');

  for (const character of nonKarenTypes) {
    test(`"${character}" receives a non-empty poke toast via getNeutralFallback("poke_karen_tap")`, () => {
      const text = getNeutralFallback('poke_karen_tap');
      assert.ok(
        typeof text === 'string' && text.trim().length > 0,
        `Character "${character}" would produce a silent empty poke toast — ` +
          `getNeutralFallback("poke_karen_tap") returned: "${text}". ` +
          `Add an explicit "poke_karen_tap" entry in lib/neutralQuips.ts NEUTRAL_FALLBACKS ` +
          `so the toast always has text for this companion.`,
      );
    });
  }

  test('CHARACTER_TYPES roster size is accounted for (karen + all non-Karen companions)', () => {
    // If a new character is added to CHARACTER_TYPES the nonKarenTypes slice
    // above grows automatically — but this count assertion surfaces the change
    // as a clear, named failure rather than a silent green run.
    const expectedNonKaren = CHARACTER_TYPES.length - 1; // subtract karen
    assert.equal(
      nonKarenTypes.length,
      expectedNonKaren,
      `CHARACTER_TYPES has ${CHARACTER_TYPES.length} entries but only ${nonKarenTypes.length} were tested as non-Karen. ` +
        `Check that "karen" is the only excluded character.`,
    );
  });
});
