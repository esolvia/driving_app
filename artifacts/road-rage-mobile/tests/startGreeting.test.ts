/**
 * Tests for the deterministic trip-start greeting (#voice-nav).
 *
 * The greeting is spoken verbatim through the nav channel the moment the
 * driver presses Start — it must include the driver's name, destination,
 * spoken ETA, and the route's first instruction, and must never depend on
 * the AI quip endpoint.
 *
 * Source-level wiring asserts map.tsx passes an openingLine built by
 * buildStartGreeting at both drive starts, and that GPS mode now has the
 * <60 m action callout that speaks the actual turn.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStartGreeting, formatSpokenDuration, buildDepartureLeadIn, compassName } from '../lib/startGreeting';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('greeting includes name, destination, ETA, seatbelt, and first instruction', () => {
  const g = buildStartGreeting({
    name: 'John',
    destinationName: "McDonald's on Highway 53",
    durationSeconds: 25 * 60,
    firstInstruction: 'turn left as you exit the parking lot',
    travelMode: 'driving',
  });
  assert.ok(g.startsWith('Ok John, '), g);
  assert.ok(g.includes("heading to McDonald's on Highway 53"), g);
  assert.ok(g.includes('about 25 minutes'), g);
  assert.ok(g.includes('seat belt'), g);
  assert.ok(g.includes("let's get started"), g);
  assert.ok(g.endsWith('Turn left as you exit the parking lot.'), g);
});

test('greeting degrades gracefully with missing pieces', () => {
  const g = buildStartGreeting({ travelMode: 'driving' });
  assert.ok(g.startsWith('Ok,'), g);
  assert.ok(!g.includes('undefined'), g);
  const walk = buildStartGreeting({
    destinationName: 'the park',
    durationSeconds: 600,
    travelMode: 'walking',
  });
  assert.ok(walk.includes('this walk should take'), walk);
  assert.ok(!walk.includes('seat belt'), walk); // no seatbelt on foot
});

test('formatSpokenDuration handles minutes and hours', () => {
  assert.equal(formatSpokenDuration(45), 'about a minute');
  assert.equal(formatSpokenDuration(25 * 60), 'about 25 minutes');
  assert.equal(formatSpokenDuration(60 * 60), 'about 1 hour');
  assert.equal(formatSpokenDuration(70 * 60), 'about 1 hour 10 minutes');
});

// ── source-level wiring ───────────────────────────────────────────────────────

test('both drive starts pass an openingLine built by buildStartGreeting', () => {
  const count = (mapSrc.match(/openingLine: buildStartGreeting\(/g) ?? []).length;
  assert.ok(count >= 2, `expected both startSimulatedDrive and startGpsDrive to pass openingLine (found ${count})`);
});

test('fireEvent speaks the openingLine verbatim through the nav channel', () => {
  assert.ok(
    mapSrc.includes("speak(opts.openingLine, 'nav')"),
    'fireEvent must speak opts.openingLine directly — never via the AI quip path',
  );
});

test('GPS mode has the <60 m action callout that speaks the actual turn', () => {
  assert.ok(
    mapSrc.includes('`${idx}:action`'),
    'GPS tick loop must have the `${idx}:action` <60 m callout so real drives hear the turn itself',
  );
});

// ── Parking-lot departure lead-in (#lot-guidance) ───────────────────────────
test('buildDepartureLeadIn: null when basically on the route', () => {
  assert.equal(buildDepartureLeadIn({ bearingDeg: 90, distanceMeters: 30 }), null);
});

test('buildDepartureLeadIn: feet phrase with compass direction', () => {
  assert.equal(
    buildDepartureLeadIn({ bearingDeg: 45, distanceMeters: 120 }),
    'First, head northeast for about 400 feet to reach the road',
  );
});

test('buildDepartureLeadIn: long gap switches to miles', () => {
  const s = buildDepartureLeadIn({ bearingDeg: 180, distanceMeters: 800 });
  assert.equal(s, 'First, head south for about 0.5 miles to reach the road');
});

test('compassName wraps and rounds to 8 cardinals', () => {
  assert.equal(compassName(0), 'north');
  assert.equal(compassName(359), 'north');
  assert.equal(compassName(-45), 'northwest');
  assert.equal(compassName(210), 'southwest');
});
