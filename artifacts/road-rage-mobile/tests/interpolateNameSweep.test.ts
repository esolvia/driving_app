/**
 * Data-driven sweep over EVERY INSULT_LIBRARY event bucket.
 *
 * Task #349 tested wrong_turn, reroute, and speeding explicitly. This sweep
 * dynamically finds every quip containing {name} across the whole library —
 * including events added in the future — and asserts interpolateName():
 *  - substitutes the driver's name with no literal "{name}" surviving
 *  - strips the placeholder cleanly when no name is supplied (no leftover
 *    "{name}", no double-spaces, no leading/trailing whitespace, non-empty)
 *
 * Because the quip list is discovered at runtime, a developer who adds a
 * {name} quip to a new event (e.g. lane_guidance, jerk_cluster) gets coverage
 * automatically without editing this file.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { interpolateName, INSULT_LIBRARY } from '../lib/insults';
import type { NavigationEvent } from '../lib/insults';

type Level = 1 | 2 | 3;
const LEVELS: Level[] = [1, 2, 3];

// ─── Discover every {name} quip in the entire library ────────────────────────

const allNameQuips: Array<{ event: NavigationEvent; level: Level; quip: string }> = [];

for (const event of Object.keys(INSULT_LIBRARY) as NavigationEvent[]) {
  for (const level of LEVELS) {
    for (const quip of INSULT_LIBRARY[event][level] ?? []) {
      if (quip.includes('{name}')) {
        allNameQuips.push({ event, level, quip });
      }
    }
  }
}

// ─── Sanity: the sweep actually found quips ──────────────────────────────────

test('sweep discovers {name} quips across the library (sanity check)', () => {
  assert.ok(
    allNameQuips.length > 0,
    'Expected at least one {name} quip in INSULT_LIBRARY — the sweep found none, check discovery logic',
  );
});

test('sweep covers the known {name} events from task #349 and beyond', () => {
  const events = new Set(allNameQuips.map((q) => q.event));
  for (const known of ['wrong_turn', 'reroute', 'speeding'] as NavigationEvent[]) {
    assert.ok(
      events.has(known),
      `Known {name} event "${known}" not discovered by the sweep — discovery logic may be broken`,
    );
  }
});

// ─── Per-quip assertions, grouped by event ───────────────────────────────────

const byEvent = new Map<NavigationEvent, Array<{ level: Level; quip: string }>>();
for (const { event, level, quip } of allNameQuips) {
  if (!byEvent.has(event)) byEvent.set(event, []);
  byEvent.get(event)!.push({ level, quip });
}

for (const [event, quips] of byEvent) {
  describe(`INSULT_LIBRARY.${event} — {name} quips interpolate correctly`, () => {
    for (const { level, quip } of quips) {
      test(`level ${level}: "${quip.slice(0, 50)}..." — name present`, () => {
        const result = interpolateName(quip, 'Morgan');
        assert.ok(
          !result.includes('{name}'),
          `${event} level ${level} quip "${quip}" still contains "{name}" after interpolation — got: "${result}"`,
        );
        assert.ok(
          result.includes('Morgan'),
          `driver name "Morgan" must appear in result — got: "${result}"`,
        );
      });

      test(`level ${level}: "${quip.slice(0, 50)}..." — empty name strips cleanly`, () => {
        const result = interpolateName(quip, '');
        assert.ok(
          !result.includes('{name}'),
          `${event} level ${level} quip "${quip}" still contains "{name}" with empty name — got: "${result}"`,
        );
        assert.ok(!/\s{2,}/.test(result), `double-space found — got: "${result}"`);
        assert.equal(result, result.trim(), `leading/trailing whitespace — got: "${result}"`);
        assert.ok(result.length > 0, `result must not be empty after stripping — got: ""`);
      });
    }
  });
}

// ─── Guard: no OTHER placeholder syntax sneaks in un-interpolated ────────────
// If someone adds {driver} or {username} etc., interpolateName won't handle it.

test('no unrecognized {placeholder} tokens exist in any quip', () => {
  for (const event of Object.keys(INSULT_LIBRARY) as NavigationEvent[]) {
    for (const level of LEVELS) {
      for (const quip of INSULT_LIBRARY[event][level] ?? []) {
        const tokens = quip.match(/\{[^}]*\}/g) ?? [];
        for (const token of tokens) {
          assert.equal(
            token,
            '{name}',
            `INSULT_LIBRARY.${event}[${level}] quip "${quip}" contains unsupported placeholder "${token}" — interpolateName only handles {name}`,
          );
        }
      }
    }
  }
});
