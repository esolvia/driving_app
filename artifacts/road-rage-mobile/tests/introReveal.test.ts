/**
 * Branded splash-to-map intro reveal — cold-start claim + timing invariants.
 *
 * Relative import (no @/ alias) so tsx --test runs it without esbuild
 * bundle mode.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  claimIntroReveal,
  interruptIntro,
  introFadeDelayMs,
  introZoomMode,
  interruptIntroForRouteFit,
  resetIntroRevealForTest,
  INTRO_HOLD_MS,
  INTRO_FADE_MS,
  INTRO_DIVE_MS,
  INTRO_DIVE_DELAY_MS,
  INTRO_MAX_WAIT_MS,
  INTRO_START_CAMERA,
  INTRO_END_CAMERA,
} from '../lib/introReveal';

test('intro plays exactly once per cold start', () => {
  resetIntroRevealForTest();
  assert.equal(claimIntroReveal(), true, 'first mount claims the intro');
  assert.equal(claimIntroReveal(), false, 'remounts never replay it');
  assert.equal(claimIntroReveal(), false);
});

test('reset restores the claim (fresh cold start)', () => {
  resetIntroRevealForTest();
  claimIntroReveal();
  resetIntroRevealForTest();
  assert.equal(claimIntroReveal(), true);
});

test('overlay + dive stay within the ~2s budget', () => {
  // "short (~2s, skippable)" — keep the longest visible phase near 2s.
  assert.ok(INTRO_HOLD_MS + INTRO_FADE_MS <= 2000, 'overlay lifetime ≤ 2s');
  assert.ok(INTRO_DIVE_DELAY_MS + INTRO_DIVE_MS <= 2000, 'camera dive ≤ 2s');
});

// ── Interrupt race: GPS resolves before the async reduce-motion check ─────────
// Sequence under test (mirrors map.tsx wiring): origin resolves → camera jumps
// to INTRO_START_CAMERA and a dive timer is scheduled → reduce-motion resolves
// true → interruptIntro must cancel the dive AND bring the camera straight to
// the ordinary final framing (not leave it stranded at high altitude).
test('reduce-motion after GPS start cancels the dive and snaps to the final framing', () => {
  const origin = { latitude: 40.7589, longitude: -73.9851 };
  const cameraCalls: Array<{ config: any; opts: { duration: number } }> = [];
  const animateCamera = (config: any, opts: { duration: number }) =>
    cameraCalls.push({ config, opts });

  // origin resolved: intro start jump + pending dive (as in the auto-zoom effect)
  let divePending = true;
  const fireDive = () => {
    if (!divePending) throw new Error('dive fired after being cancelled');
    animateCamera({ center: origin, ...INTRO_END_CAMERA }, { duration: INTRO_DIVE_MS });
  };
  animateCamera({ center: origin, ...INTRO_START_CAMERA }, { duration: 0 });

  // reduce-motion resolves true → interrupt (duration 0 = instant snap)
  interruptIntro(
    {
      clearDiveTimer: () => { divePending = false; },
      hasZoomed: true,
      origin,
      animateCamera,
    },
    0,
  );

  assert.equal(divePending, false, 'pending dive timer is cancelled');
  assert.doesNotThrow(() => { if (divePending) fireDive(); }, 'no dive fires afterwards');
  const last = cameraCalls[cameraCalls.length - 1];
  assert.deepEqual(last.config, { center: origin, ...INTRO_END_CAMERA }, 'camera lands at final framing');
  assert.equal(last.opts.duration, 0, 'reduce-motion snap is instant');
  assert.equal(cameraCalls.length, 2, 'exactly start jump + final snap');
});

test('interrupt before GPS resolves leaves the camera untouched for the normal path', () => {
  const cameraCalls: unknown[] = [];
  interruptIntro(
    {
      clearDiveTimer: () => {},
      hasZoomed: false,
      origin: null,
      animateCamera: (cfg) => { cameraCalls.push(cfg); },
    },
    300,
  );
  assert.equal(cameraCalls.length, 0, 'no camera move — ordinary auto-zoom handles it later');
});

// ── Fade gating: the overlay fade begins WITH the dive, never on a clock ──────
test('fade waits out the minimum hold on an instant GPS fix', () => {
  assert.equal(introFadeDelayMs(0), INTRO_HOLD_MS);
  assert.equal(introFadeDelayMs(200), INTRO_HOLD_MS - 200);
});

test('fade starts immediately when GPS was slow (hold already elapsed)', () => {
  assert.equal(introFadeDelayMs(INTRO_HOLD_MS), 0);
  assert.equal(introFadeDelayMs(3000), 0);
});

// ── GPS resolving after the overlay's nominal end (timeout fallback) ──────────
// Sequence: overlay times out after INTRO_MAX_WAIT_MS with no location → the
// interrupt path marks the intro dead → origin resolving later must take the
// PLAIN auto-zoom (no globe-level jump is ever exposed on a bare map).
test('origin after overlay timeout takes the plain zoom path — no cinematic jump', () => {
  // While the overlay is up and untouched: cinematic.
  assert.equal(introZoomMode(true, false), 'cinematic');
  // After timeout/skip/reduce-motion (introActive=false and/or interrupted):
  assert.equal(introZoomMode(false, true), 'plain', 'after timeout interrupt');
  assert.equal(introZoomMode(false, false), 'plain', 'after natural finish');
  assert.equal(introZoomMode(true, true), 'plain', 'interrupted but state not yet flushed');
});

test('timeout interrupt with no camera movement leaves framing to the normal path', () => {
  // Overlay timed out before GPS: hasZoomed=false → interruptIntro must not
  // move the camera; the ordinary auto-zoom effect frames the map later.
  const cameraCalls: unknown[] = [];
  let cleared = false;
  interruptIntro(
    { clearDiveTimer: () => { cleared = true; }, hasZoomed: false, origin: null, animateCamera: (cfg) => { cameraCalls.push(cfg); } },
    300,
  );
  assert.equal(cleared, true);
  assert.equal(cameraCalls.length, 0);
});

test('timeout gives GPS a real chance but stays bounded', () => {
  assert.ok(INTRO_MAX_WAIT_MS >= 2000, 'not so short that normal fixes miss the reveal');
  assert.ok(INTRO_MAX_WAIT_MS <= 6000, 'never holds the branded overlay indefinitely');
});

test('end camera matches the ordinary first-GPS auto-zoom framing', () => {
  // The intro must land exactly where a non-intro launch would (zoom 15 /
  // altitude 1600 — altitude is required or iOS Apple Maps ignores the zoom).
  assert.equal(INTRO_END_CAMERA.zoom, 15);
  assert.equal(INTRO_END_CAMERA.altitude, 1600);
  assert.ok(INTRO_START_CAMERA.altitude > INTRO_END_CAMERA.altitude, 'dive goes downward');
  assert.ok(INTRO_START_CAMERA.zoom < INTRO_END_CAMERA.zoom);
});

test('route preview interrupts an active intro before fitting its coordinates', () => {
  const calls: string[] = [];
  interruptIntroForRouteFit({
    isIntroControllingCamera: () => true,
    interruptIntro: () => { calls.push('interrupt'); },
  });
  assert.deepEqual(calls, ['interrupt']);
});

test('route preview does not disturb a settled intro', () => {
  const calls: string[] = [];
  interruptIntroForRouteFit({
    isIntroControllingCamera: () => false,
    interruptIntro: () => { calls.push('interrupt'); },
  });
  assert.deepEqual(calls, []);
});

test('every route preview interrupts the intro before moving the camera', () => {
  const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
  const fits = [...mapSrc.matchAll(/mapRef\.current\?\.fitToCoordinates/g)];
  assert.ok(fits.length >= 6, 'expected production route overview fits');
  for (const fit of fits) {
    const preceding = mapSrc.slice(Math.max(0, fit.index! - 240), fit.index);
    assert.match(
      preceding,
      /interruptIntroForRouteFitRef\.current\(\);\s*markProgrammaticCameraMove\(\);\s*$/,
      'each route fit must interrupt the intro before marking and fitting',
    );
  }
});
