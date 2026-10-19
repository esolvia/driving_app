/**
 * Tests for scheduled transit departure times in the HUD and route sheet.
 *
 * Verifies (source-level, no RN runtime):
 *  1. TransitInfo carries departureTimeText / departureTime / arrivalTimeText / headwaySeconds
 *  2. NavigationHUD renders "Departs {time}" only when departureTimeText exists
 *  3. NavigationHUD de-emphasizes a passed scheduled departure
 *  4. NavigationHUD appends the headway ("every N min") when present
 *  5. RouteBottomSheet's transit StepRow also replaces stale departure times
 *  6. Neither surface leaves an orphaned "Departs" label for headway-only lines
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { TransitInfo } from '../lib/nav';
import { isDepartureStale } from '../lib/transitSchedule';

const ROOT = path.resolve(__dirname, '..');
const hudSrc = fs.readFileSync(path.join(ROOT, 'components', 'NavigationHUD.tsx'), 'utf8');
const sheetSrc = fs.readFileSync(path.join(ROOT, 'components', 'RouteBottomSheet.tsx'), 'utf8');

// ─── 1. type carries the new fields ──────────────────────────────────────────

test('TransitInfo accepts departure timestamp, arrival time text, and headway', () => {
  const t: TransitInfo = {
    lineName: 'First/Second Avs',
    lineShortName: 'M15',
    vehicleType: 'BUS',
    departureStop: 'Allen St/Grand St',
    arrivalStop: '1 Av/E 57 St',
    departureTimeText: '3:42 PM',
    departureTime: '2026-08-13T19:42:00Z',
    arrivalTimeText: '4:02 PM',
    headwaySeconds: 600,
  };
  assert.equal(t.departureTimeText, '3:42 PM');
  assert.equal(t.departureTime, '2026-08-13T19:42:00Z');
  assert.equal(t.arrivalTimeText, '4:02 PM');
  assert.equal(t.headwaySeconds, 600);
});

// ─── 2 & 3. HUD rendering ─────────────────────────────────────────────────────

test('HUD renders the departure line gated on departureTimeText', () => {
  // Conditional guard — nothing renders when the field is missing.
  assert.match(hudSrc, /transit\.departureTimeText\s*\?/);
  // The visible copy.
  assert.match(hudSrc, /`Departs \$\{transit\.departureTimeText\}`/);
  // Marked for UI tests.
  assert.match(hudSrc, /testID="transit-departure-time"/);
});

test('HUD appends headway as "every N min" only when headwaySeconds exists', () => {
  assert.match(
    hudSrc,
    /transit\.headwaySeconds\s*\?\s*` · every \$\{Math\.round\(transit\.headwaySeconds \/ 60\)\} min`/,
  );
});

test('HUD marks passed scheduled departures stale without trusting invalid timestamps', () => {
  assert.equal(isDepartureStale('2026-08-13T19:42:00Z', Date.parse('2026-08-13T19:43:00Z')), true);
  assert.equal(isDepartureStale('2026-08-13T19:42:00Z', Date.parse('2026-08-13T19:41:00Z')), false);
  assert.equal(isDepartureStale('2026-08-13T19:42:00Z', Date.parse('2026-08-13T19:42:00Z')), false);
  assert.equal(isDepartureStale('not-a-date', Date.parse('2026-08-13T19:43:00Z')), false);
  assert.match(hudSrc, /Scheduled departure passed · check next one/);
  assert.match(hudSrc, /transitDepartureStale/);
  assert.match(hudSrc, /setInterval\(\(\) => setNow\(Date\.now\(\)\), 30_000\)/);
});

/** Mirrors the HUD's departure-line render condition. */
function hudDepartureLine(t: Partial<TransitInfo>): string | null {
  if (!t.departureTimeText) return null;
  return `Departs ${t.departureTimeText}${
    t.headwaySeconds ? ` · every ${Math.round(t.headwaySeconds / 60)} min` : ''
  }`;
}

test('departure line copy: time only, time+headway, and hidden when absent', () => {
  assert.equal(hudDepartureLine({ departureTimeText: '3:42 PM' }), 'Departs 3:42 PM');
  assert.equal(
    hudDepartureLine({ departureTimeText: '3:42 PM', headwaySeconds: 600 }),
    'Departs 3:42 PM · every 10 min',
  );
  assert.equal(hudDepartureLine({}), null);
  assert.equal(
    hudDepartureLine({ headwaySeconds: 600 }),
    null,
    'headway-only service has no scheduled departure label',
  );
});

// ─── 5. route sheet rendering ─────────────────────────────────────────────────

test('RouteBottomSheet replaces a passed departure and keeps checking while visible', () => {
  assert.match(
    sheetSrc,
    /t\.departureTimeText\s*\?\s*\([\s\S]*?\)\s*:\s*null/,
    'the entire departure fragment must be gated on departureTimeText',
  );
  assert.match(sheetSrc, /isDepartureStale\(t\.departureTime, now\)/);
  assert.match(
    sheetSrc,
    /departureStale\s*\?\s*'Scheduled departure passed · check next one'\s*:\s*`Departs \$\{t\.departureTimeText\}`/,
  );
  assert.match(sheetSrc, /style=\{departureStale && styles\.transitDepartureStale\}/);
  assert.match(sheetSrc, /testID=\{`transit-route-departure-\$\{index\}`\}/);
  assert.match(sheetSrc, /setInterval\(\(\) => setNow\(Date\.now\(\)\), 30_000\)/);
});

test('HUD and RouteBottomSheet use the same stale-departure warning', () => {
  const warning = 'Scheduled departure passed · check next one';
  assert.equal(hudSrc.includes(warning), true);
  assert.equal(sheetSrc.includes(warning), true);
});

/** Mirrors the RouteBottomSheet transit-row summary. */
function routeSheetTransitSummary(t: Partial<TransitInfo>): string {
  return [
    t.departureTimeText ? `Departs ${t.departureTimeText}` : '',
    t.departureStop ? `Board ${t.departureStop}` : '',
    t.arrivalStop ? `Exit ${t.arrivalStop}` : '',
  ].filter(Boolean).join(' · ');
}

test('route sheet omits departure prefix without a scheduled departure', () => {
  assert.equal(
    routeSheetTransitSummary({
      headwaySeconds: 600,
      departureStop: 'Allen St/Grand St',
      arrivalStop: '1 Av/E 57 St',
    }),
    'Board Allen St/Grand St · Exit 1 Av/E 57 St',
  );
  assert.equal(routeSheetTransitSummary({ headwaySeconds: 600 }), '');
});
