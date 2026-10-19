/**
 * Confirms that AI-generated quips containing '{name}' are interpolated before
 * being passed to speak() — preventing the driver from hearing the raw
 * placeholder if the model echoes a template string.
 *
 * Covers:
 *  1. Source-level: map.tsx wraps res.text in interpolateName() in the
 *     onSuccess handler (not just the fallback path).
 *  2. Behavioural: interpolateName() replaces '{name}' with the driver's name
 *     in an AI-style response that contains the placeholder.
 *  3. Behavioural (empty name): interpolateName() strips '{name}' cleanly from
 *     an AI response when driverName is '' — no raw placeholder is spoken.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interpolateName } from '../lib/insults';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Source-level assertions ──────────────────────────────────────────────────

describe('map.tsx onSuccess handler — source-level interpolation check', () => {
  test('onSuccess interpolates the selected template before passing it to speak()', () => {
    // The success path selects either res.text or the fallback template, then
    // interpolates with the live name immediately before guarded playback.
    assert.ok(
      mapSrc.includes('interpolateName(template, driverNameRef.current)'),
      'map.tsx onSuccess must interpolate the selected template with the live driver name',
    );
  });

  test('both onSuccess handlers (initial + retry) share the interpolating handler', () => {
    const matches = mapSrc.match(/onSuccess:\s*speakResult/g) ?? [];
    assert.ok(
      matches.length >= 2,
      `map.tsx must route both initial and retry success through speakResult — found ${matches.length} occurrence(s).`,
    );
  });

  test('onSuccess reads the live driverName ref — not a hardcoded empty string', () => {
    // which would silently strip placeholders instead of filling them with the driver's name.
    const hardcodedEmpty = /interpolateName\(template,\s*['"]{2}\s*\)/.test(mapSrc);
    assert.ok(
      !hardcodedEmpty,
      'map.tsx must not call interpolateName(template, \'\') — the second argument must be the live driverName ref',
    );
    assert.ok(
      mapSrc.includes('interpolateName(template, driverNameRef.current)'),
      'map.tsx onSuccess must use driverNameRef.current so in-flight responses use the latest name',
    );
  });

  test('interpolateName is still applied to the fallback quip as well', () => {
    assert.ok(
      mapSrc.includes('const fallback = characterFallback(event, rageLevel)') &&
        mapSrc.includes('interpolateName(fallback, driverNameRef.current)'),
      'map.tsx must retain the raw fallback and interpolate it with the live name at playback time',
    );
    // Confirm characterFallback delegates to getFallbackQuip for the karen companion,
    // so the fallback path is still ultimately anchored to getFallbackQuip.
    const cfStart = mapSrc.indexOf('const characterFallback = useCallback');
    assert.ok(cfStart !== -1, 'characterFallback useCallback not found in map.tsx');
    const cfSlice = mapSrc.slice(cfStart, cfStart + 900);
    assert.ok(
      cfSlice.includes('getFallbackQuip(event, level)'),
      'characterFallback must delegate to getFallbackQuip(event, level) for the karen companion',
    );
  });
});

// ─── Behavioural: driver name present ────────────────────────────────────────

describe('interpolateName on AI-generated text — driver name present', () => {
  const driverName = 'Marcus';

  test('replaces {name} in a realistic AI response', () => {
    const aiText = "Seriously, {name}? You missed that turn by a mile.";
    const result = interpolateName(aiText, driverName);
    assert.ok(!result.includes('{name}'), `'{name}' must not appear in output — got: "${result}"`);
    assert.ok(result.includes(driverName), `driver name "${driverName}" must appear in output — got: "${result}"`);
    assert.strictEqual(result, `Seriously, ${driverName}? You missed that turn by a mile.`);
  });

  test('replaces {name} at the start of the AI response', () => {
    const aiText = '{name}, what are you even doing right now?';
    const result = interpolateName(aiText, driverName);
    assert.ok(!result.includes('{name}'), `'{name}' must not appear in output — got: "${result}"`);
    assert.ok(result.includes(driverName), `driver name must appear — got: "${result}"`);
  });

  test('replaces multiple {name} occurrences in one AI response', () => {
    const aiText = '{name}, I warned you. I really warned you, {name}.';
    const result = interpolateName(aiText, driverName);
    assert.ok(!result.includes('{name}'), `all '{name}' tokens must be replaced — got: "${result}"`);
    const count = (result.match(new RegExp(driverName, 'g')) ?? []).length;
    assert.strictEqual(count, 2, `both occurrences should be replaced — got: "${result}"`);
  });

  test('replaces 3+ {name} tokens in a single AI response — global regex must not stop at the first match', () => {
    // The global /\{name\}/g regex in interpolateName must replace ALL occurrences.
    // A non-global replace() would stop after the first match, leaving raw placeholders
    // in the text that would be spoken aloud by Karen.
    const aiText = '{name}! Are you kidding me, {name}? Seriously, {name}, learn to drive!';
    const result = interpolateName(aiText, driverName);
    assert.ok(
      !result.includes('{name}'),
      `all three '{name}' tokens must be replaced — got: "${result}"`,
    );
    const count = (result.match(new RegExp(driverName, 'g')) ?? []).length;
    assert.strictEqual(
      count,
      3,
      `all 3 occurrences must be replaced with "${driverName}" — got ${count} replacement(s) in: "${result}"`,
    );
    assert.strictEqual(
      result,
      `${driverName}! Are you kidding me, ${driverName}? Seriously, ${driverName}, learn to drive!`,
    );
  });

  test('AI text with no placeholder is returned unchanged', () => {
    const aiText = 'Keep your eyes on the road, genius.';
    const result = interpolateName(aiText, driverName);
    assert.strictEqual(result, aiText, 'Plain AI text without {name} must not be mutated');
  });
});

// ─── Behavioural: empty driver name ──────────────────────────────────────────

describe('interpolateName on AI-generated text — empty driver name', () => {
  const noName = '';

  test('strips {name} from AI response without leaving the raw placeholder', () => {
    const aiText = "Seriously, {name}? You missed that turn by a mile.";
    const result = interpolateName(aiText, noName);
    assert.ok(!result.includes('{name}'), `'{name}' must be stripped — got: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must not be empty when other text is present');
  });

  test('strips leading {name}, cleanly — no double-space or leading whitespace', () => {
    const aiText = '{name}, what are you even doing right now?';
    const result = interpolateName(aiText, noName);
    assert.ok(!result.includes('{name}'), `'{name}' must be stripped — got: "${result}"`);
    assert.ok(!/\s{2,}/.test(result), `no double-spaces — got: "${result}"`);
    assert.strictEqual(result, result.trim(), `no leading/trailing whitespace — got: "${result}"`);
  });

  test('strips {name} from mid-sentence AI response cleanly', () => {
    const aiText = 'I cannot believe you, {name}, missed that exit.';
    const result = interpolateName(aiText, noName);
    assert.ok(!result.includes('{name}'), `'{name}' must be stripped — got: "${result}"`);
    assert.ok(result.trim().length > 0, 'Remaining content must be non-empty');
  });

  test('AI text without placeholder is unchanged even when name is empty', () => {
    const aiText = 'Eyes on the road. Always.';
    const result = interpolateName(aiText, noName);
    assert.strictEqual(result, aiText, 'Plain AI text must not be mutated when name is empty');
  });
});
