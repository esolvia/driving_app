/**
 * Transit line badge colors — official agency colors with readable-contrast
 * fallbacks (task: color transit line badges).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHexColor,
  contrastRatio,
  transitBadgeColors,
  transitLineTextColor,
  TRANSIT_FALLBACK_BG,
  TRANSIT_FALLBACK_FG,
  TEXT_CONTRAST_MIN,
} from '../lib/transitLineColor';

// Real published line colors — MTA (NYC), CTA (Chicago), WMATA (DC), and
// London Underground. Both contrast sweeps must cover this same agency palette.
const AGENCY_COLORS = [
  // MTA
  '#0039a6', '#ff6319', '#6cbe45', '#a7a9ac', '#996633', '#fccc0a',
  '#ee352e', '#00933c', '#b933ad', '#808183', '#00add0',
  // CTA
  '#c60c30', '#00a1de', '#009b3a', '#f9461c', '#522398', '#e27ea6',
  '#62361b', '#f9e300',
  // WMATA
  '#e51636', '#0072ce', '#ffd100', '#00b140', '#a2a4a1', '#919d9d',
  // London Underground
  '#b36305', '#e32017', '#ffd300', '#00782a', '#f3a9bb', '#a0a5a9',
  '#9b0056', '#000000', '#003688', '#0098d4', '#95cdba', '#00a4a7',
  '#ee7c0e', '#84b817',
];

test('parseHexColor handles #rrggbb, #rgb, no-hash, and rejects junk', () => {
  assert.deepEqual(parseHexColor('#ff0000'), [255, 0, 0]);
  assert.deepEqual(parseHexColor('#f00'), [255, 0, 0]);
  assert.deepEqual(parseHexColor('0039a6'), [0, 57, 166]);
  assert.equal(parseHexColor('red'), null);
  assert.equal(parseHexColor(''), null);
  assert.equal(parseHexColor(undefined), null);
});

test('contrastRatio matches WCAG reference values', () => {
  // black vs white is 21:1
  assert.ok(Math.abs(contrastRatio([0, 0, 0], [255, 255, 255]) - 21) < 0.01);
  // color vs itself is 1:1
  assert.equal(contrastRatio([50, 100, 150], [50, 100, 150]), 1);
});

test('transitBadgeColors picks the higher-contrast foreground', () => {
  // NYC A/C/E dark blue → white icon clearly wins
  const dark = transitBadgeColors('#0039a6');
  assert.equal(dark.bg, '#0039a6');
  assert.equal(dark.fg, '#ffffff');
  // NYC N/Q/R yellow → dark icon wins
  const light = transitBadgeColors('#fccc0a');
  assert.equal(light.bg, '#fccc0a');
  assert.equal(light.fg, '#111111');
  // no-hash Google color still gets a leading #
  assert.equal(transitBadgeColors('0039a6').bg, '#0039a6');
  // Saturated mid greens/reds: WCAG says dark fg beats white on #00b300
  const green = transitBadgeColors('#00b300');
  assert.equal(green.fg, '#111111');
  // Every choice must actually be the better of the two candidates
  for (const hex of ['#008000', '#e00000', '#ff6319', '#6cbe45', '#a626aa', '#808183']) {
    const rgb = parseHexColor(hex)!;
    const { fg } = transitBadgeColors(hex);
    const white = contrastRatio(rgb, [255, 255, 255]);
    const darkC = contrastRatio(rgb, [17, 17, 17]);
    assert.equal(fg, white >= darkC ? '#ffffff' : '#111111', hex);
  }
});

test('transitBadgeColors falls back when color missing or invalid', () => {
  assert.deepEqual(transitBadgeColors(undefined), {
    bg: TRANSIT_FALLBACK_BG,
    fg: TRANSIT_FALLBACK_FG,
  });
  assert.deepEqual(transitBadgeColors('not-a-color'), {
    bg: TRANSIT_FALLBACK_BG,
    fg: TRANSIT_FALLBACK_FG,
  });
});

test('real agency colors: kept text always meets AA contrast on dark surfaces', () => {
  const SURFACES = ['#0a0a0a', '#121212']; // app background, card color
  for (const surface of SURFACES) {
    const surfaceRgb = parseHexColor(surface)!;
    for (const hex of AGENCY_COLORS) {
      const kept = transitLineTextColor(hex, '#fafafa', surface);
      if (kept !== '#fafafa') {
        // kept: must genuinely be readable
        const ratio = contrastRatio(parseHexColor(hex)!, surfaceRgb);
        assert.ok(
          ratio >= TEXT_CONTRAST_MIN,
          `${hex} kept on ${surface} but ratio is only ${ratio.toFixed(2)}`,
        );
        assert.equal(kept, hex, `${hex} kept but returned ${kept}`);
      } else {
        // fell back: the original color must actually fail AA (no false rejects)
        const ratio = contrastRatio(parseHexColor(hex)!, surfaceRgb);
        assert.ok(
          ratio < TEXT_CONTRAST_MIN,
          `${hex} fell back on ${surface} despite passing ratio ${ratio.toFixed(2)}`,
        );
      }
    }
  }
});

test('real agency badges: chosen fg meets WCAG 3:1 (large text/icons) on every badge bg', () => {
  // "Higher of white/#111111" is only readable if the winner actually clears
  // 3:1; mid-luminance colors (CTA pink #e27ea6, WMATA greys) are risky.
  const LARGE_TEXT_MIN = 3;
  for (const hex of AGENCY_COLORS) {
    const { bg, fg } = transitBadgeColors(hex);
    assert.equal(bg, hex, `${hex} badge bg should be the official color`);
    const ratio = contrastRatio(parseHexColor(bg)!, parseHexColor(fg)!);
    assert.ok(
      ratio >= LARGE_TEXT_MIN,
      `${hex}: fg ${fg} only reaches ${ratio.toFixed(2)}:1 — badge needs a border or adjusted bg`,
    );
  }
});

test('transitLineTextColor keeps only colors meeting AA contrast on the surface', () => {
  // bright yellow on near-black HUD → kept
  assert.equal(transitLineTextColor('#fccc0a', '#fafafa', '#0a0a0a'), '#fccc0a');
  // #008000 on #0a0a0a is ~3.85:1 → below 4.5, must fall back
  assert.equal(transitLineTextColor('#008000', '#fafafa', '#0a0a0a'), '#fafafa');
  // same green on the lighter card surface still fails AA → fallback
  assert.equal(transitLineTextColor('#008000', '#fafafa', '#121212'), '#fafafa');
  // very dark navy → fallback
  assert.equal(transitLineTextColor('#00062e', '#fafafa', '#0a0a0a'), '#fafafa');
  // missing / invalid → fallback
  assert.equal(transitLineTextColor(undefined, '#ff2d00'), '#ff2d00');
  assert.equal(transitLineTextColor('nope', '#ff2d00'), '#ff2d00');
  // every kept color must actually meet the AA threshold on that surface
  for (const hex of ['#fccc0a', '#6cbe45', '#ff6319', '#00a1de', '#a626aa']) {
    const kept = transitLineTextColor(hex, '#fafafa', '#0a0a0a');
    if (kept === hex) {
      const ratio = contrastRatio(parseHexColor(hex)!, parseHexColor('#0a0a0a')!);
      assert.ok(ratio >= TEXT_CONTRAST_MIN, `${hex} kept but ratio ${ratio}`);
    }
  }
});
