/**
 * Tests for the driverName → fireEvent wiring in map.tsx.
 *
 * Covers:
 *   1. Source-level: `driverName` is in the fireEvent useCallback dep array,
 *      so new events use the current name.
 *   2. Source-level: `speakResult` and every fallback path read
 *      `driverNameRef.current` when an in-flight request resolves, so no
 *      playback path can interpolate a stale {name}.
 *   3. Source-level: the greeting + walking_greeting INSULT_LIBRARY entries
 *      contain {name} placeholders — the name can actually appear in quips.
 *   4. Behavioral: interpolateName with the empty string (pre-name-entry)
 *      vs a real name (post-name-entry) — the greeting text updates correctly
 *      once the driver types their name.
 *   5. Behavioral: a rapid name change is reflected in the next interpolated
 *      quip — no stale value from a previous call survives.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interpolateName, INSULT_LIBRARY } from '../lib/insults';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── 1. Source-level: driverName in fireEvent dep array ──────────────────────

describe('fireEvent useCallback — driverName dep array (regression guard)', () => {
  /**
   * This is the primary regression guard.
   * If driverName is ever dropped from the dep array the closure goes stale and
   * Karen keeps greeting the driver by the empty fallback for the rest of the trip.
   */
  test('fireEvent dep array contains driverName', () => {
    // The exact dep array from map.tsx — any removal causes this to fail loudly.
    assert.ok(
      mapSrc.includes('[rageLevel, speak, addRageEvent, driverName, badDayMode, grudgeLevel]'),
      'Expected fireEvent useCallback dep array to be ' +
      '[rageLevel, speak, addRageEvent, driverName, badDayMode, grudgeLevel].\n' +
      'Removing driverName from the dep array causes a stale closure: Karen ' +
      'will greet the driver by the empty-name fallback even after they set their name.',
    );
  });

  test('driverName appears before the closing bracket — not just in a comment', () => {
    // Locate the fireEvent callback block and check the dep array line.
    const fireEventIdx = mapSrc.indexOf('const fireEvent = useCallback(');
    assert.ok(fireEventIdx !== -1, 'Expected const fireEvent = useCallback( to exist in map.tsx');

    // Grab from the callback start to ~200 chars past its dep array comment
    const block = mapSrc.slice(fireEventIdx, fireEventIdx + 5000);
    const depLineMatch = block.match(/\[\s*rageLevel[^\]]+\]/);
    assert.ok(depLineMatch, 'Expected a dep array after fireEvent useCallback(');
    assert.ok(
      depLineMatch[0].includes('driverName'),
      `driverName missing from fireEvent dep array. Found: ${depLineMatch[0]}`,
    );
  });
});

// ─── 2. Source-level: interpolateName called with driverName inside fireEvent ─

describe('fireEvent body — interpolateName wiring', () => {
  test('fireEvent preserves the fallback quip as a raw template', () => {
    assert.ok(
      mapSrc.includes('const fallback = characterFallback(event, rageLevel)'),
      'Expected the fallback to remain a raw template until playback.\n' +
      'Interpolating it when the request starts would preserve a stale name after a profile edit.',
    );
    // characterFallback delegates to getFallbackQuip for the Karen companion,
    // so the personalised fallback pool logic is still exercised.
    const cfStart = mapSrc.indexOf('const characterFallback = useCallback');
    assert.ok(cfStart !== -1, 'characterFallback useCallback not found in map.tsx');
    assert.ok(
      mapSrc.slice(cfStart, cfStart + 900).includes('getFallbackQuip(event, level)'),
      'characterFallback must delegate to getFallbackQuip(event, level) for the karen companion',
    );
  });

  test('fireEvent calls enrichContextWithName with driverName for the AI prompt', () => {
    assert.ok(
      mapSrc.includes('enrichContextWithName(driverName, context)'),
      'Expected: enrichContextWithName(driverName, context) inside fireEvent.\n' +
      'The AI context must include the driver name so Karen uses it in generated quips.',
    );
  });

  test('in-flight AI responses interpolate with the latest driverName ref', () => {
    const fireEventIdx = mapSrc.indexOf('const fireEvent = useCallback(');
    assert.ok(fireEventIdx !== -1, 'Expected const fireEvent = useCallback( to exist in map.tsx');
    const block = mapSrc.slice(fireEventIdx, fireEventIdx + 5000);

    assert.match(
      mapSrc,
      /const driverNameRef = useRef\(driverName\);\s*driverNameRef\.current = driverName;/,
      'Expected driverNameRef to mirror the current profile name on every render.',
    );
    assert.match(
      block,
      /const speakResult[\s\S]*?interpolateName\(template, driverNameRef\.current\)/,
      'Expected speakResult to interpolate from driverNameRef.current at playback time. ' +
      'Using the fireEvent closure here lets a response started before a name edit speak the old name.',
    );
    assert.match(
      block,
      /const speakFallback = \(\) => speakGuarded\(interpolateName\(fallback, driverNameRef\.current\)\)/,
      'Expected all fallback speech to interpolate from driverNameRef.current at playback time.',
    );
  });
});

describe('other async speech gateways — latest driverName wiring', () => {
  test('speakAiLine defers AI and fallback interpolation until playback', () => {
    const start = mapSrc.indexOf('const speakAiLine = useCallback');
    const end = mapSrc.indexOf('// ── ETA share', start);
    const block = mapSrc.slice(start, end);

    assert.ok(start !== -1 && end > start, 'Expected speakAiLine block in map.tsx');
    assert.match(
      block,
      /const text = interpolateName\(template, driverNameRef\.current\)/,
      'speakAiLine success must interpolate the selected template with the live name.',
    );
    assert.match(
      block,
      /const fallback = interpolateName\(fallbackText, driverNameRef\.current\)/,
      'speakAiLine failure must interpolate its fallback with the live name.',
    );
    assert.doesNotMatch(
      block,
      /const interpolatedFallback = interpolateName\(fallbackText, driverName\)/,
      'speakAiLine must not freeze a fallback name when the request starts.',
    );
  });

  test('proactive check-ins read the latest name after the request resolves', () => {
    const start = mapSrc.indexOf('const proactiveCheckIn = useCallback');
    const end = mapSrc.indexOf('proactiveCheckInRef.current = proactiveCheckIn', start);
    const block = mapSrc.slice(start, end);

    assert.ok(start !== -1 && end > start, 'Expected proactiveCheckIn block in map.tsx');
    assert.match(
      block,
      /interpolateName\(res\.text, driverNameRef\.current\)/,
      'Proactive AI text must interpolate with the live name.',
    );
    assert.match(
      block,
      /pickCheckInFallback\(driverNameRef\.current\)/,
      'Proactive canned questions must be created with the live name.',
    );
  });
});

// ─── 3. greeting library: {name} placeholders exist ──────────────────────────

describe('greeting INSULT_LIBRARY — {name} placeholder guard', () => {
  const RAGE_LEVELS = [1, 2, 3] as const;

  for (const level of RAGE_LEVELS) {
    test(`greeting level ${level} has at least one quip containing {name}`, () => {
      const pool = INSULT_LIBRARY['greeting'][level];
      const hasNameQuip = pool.some((q) => q.includes('{name}'));
      assert.ok(
        hasNameQuip,
        `Expected at least one greeting quip at level ${level} to contain {name}.\n` +
        `Pool: ${JSON.stringify(pool)}`,
      );
    });

    test(`walking_greeting level ${level} has at least one quip containing {name}`, () => {
      const pool = INSULT_LIBRARY['walking_greeting'][level];
      const hasNameQuip = pool.some((q) => q.includes('{name}'));
      assert.ok(
        hasNameQuip,
        `Expected at least one walking_greeting quip at level ${level} to contain {name}.\n` +
        `Pool: ${JSON.stringify(pool)}`,
      );
    });
  }
});

// ─── 4. Behavioral: name absent → name set ───────────────────────────────────

describe('interpolateName — empty-to-name transition (simulates name set after mount)', () => {
  const TEMPLATE = "Alright, {name}. Let's get this over with.";

  test('before name is set (empty string) the placeholder is stripped cleanly', () => {
    const result = interpolateName(TEMPLATE, '');
    assert.ok(
      !result.includes('{name}'),
      `{name} still present when name is empty — got: "${result}"`,
    );
    assert.ok(
      !/  /.test(result),
      `Double-space after placeholder removal — got: "${result}"`,
    );
    assert.ok(result.trim().length > 0, 'Result must not be completely empty');
  });

  test('after name is entered the placeholder is replaced with the driver name', () => {
    const result = interpolateName(TEMPLATE, 'Jordan');
    assert.strictEqual(
      result,
      "Alright, Jordan. Let's get this over with.",
    );
  });

  test('switching from no name to a name on the same template produces different output', () => {
    const withoutName = interpolateName(TEMPLATE, '');
    const withName = interpolateName(TEMPLATE, 'Sam');
    assert.notEqual(
      withName,
      withoutName,
      'Expected the name-set quip to differ from the empty-name quip — ' +
      'a stale closure would return the same empty-name string for both.',
    );
    assert.ok(withName.includes('Sam'), `Expected "Sam" in the personalised quip — got: "${withName}"`);
  });
});

// ─── 5. Behavioral: rapid name change always reflects the latest value ────────

describe('interpolateName — name update latency (rapid change guard)', () => {
  const TEMPLATE = 'Ready to embarrass yourself, {name}? Let\'s go.';

  test('first name produces correct output', () => {
    assert.ok(interpolateName(TEMPLATE, 'Alex').includes('Alex'));
  });

  test('second (updated) name produces correct output — no stale first value', () => {
    // Simulate the closure being rebuilt with the new driverName after the
    // user updates their name mid-session.
    const first = interpolateName(TEMPLATE, 'Alex');
    const second = interpolateName(TEMPLATE, 'Morgan');
    assert.ok(second.includes('Morgan'), `Expected "Morgan" — got: "${second}"`);
    assert.ok(!second.includes('Alex'), `Stale name "Alex" leaked into updated quip: "${second}"`);
    assert.notEqual(first, second, 'Name change must produce a different quip');
  });

  test('empty → name → empty round-trip each produce the correct variant', () => {
    const empty1 = interpolateName(TEMPLATE, '');
    const named  = interpolateName(TEMPLATE, 'Riley');
    const empty2 = interpolateName(TEMPLATE, '');

    assert.ok(!empty1.includes('{name}'), 'First empty: {name} not removed');
    assert.ok(named.includes('Riley'), 'Named: "Riley" missing');
    assert.ok(!empty2.includes('{name}'), 'Second empty: {name} not removed');
    // Both empty variants should be identical — same template, same empty name
    assert.strictEqual(empty1, empty2, 'Empty-name output should be deterministic');
  });

  test('a fallback template resolving after a rename uses the new name', () => {
    const rawFallback = 'This is going badly, {name}.';
    const nameAtRequest = 'Alex';
    const nameAtPlayback = 'Morgan';
    const requestTimeFallback = interpolateName(rawFallback, nameAtRequest);
    const playbackFallback = interpolateName(rawFallback, nameAtPlayback);

    assert.ok(playbackFallback.includes(nameAtPlayback));
    assert.ok(!playbackFallback.includes(nameAtRequest));
    assert.notEqual(
      requestTimeFallback,
      playbackFallback,
      'A fallback must be interpolated when it is spoken, not when its request starts.',
    );
  });
});
