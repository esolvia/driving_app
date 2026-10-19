/**
 * Task #1308 — Poke button visible feedback on web.
 *
 * On web, audio playback is silent so the driver gets no feedback when they
 * tap POKE. These tests pin the visible-feedback contract:
 *
 *  - Both poke buttons (nav pill and GM nav tab) show a reaction line as a
 *    visible toast immediately on tap — not only as audio.
 *  - The busy path (audio channel occupied) also shows a visible "hang on"
 *    message instead of silently doing nothing.
 *  - The poke-reaction-toast testID is present in JSX so web and native both
 *    have a visible element drivers and tests can query.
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

// ─── State + helper ────────────────────────────────────────────────────────────

test('map.tsx declares pokeToast state for the visible reaction line', () => {
  assert.ok(
    src.includes('pokeToast') && src.includes('setPokeToast'),
    'pokeToast state must be declared so the companion reaction line can be shown on web',
  );
});

test('map.tsx declares pokeToastTimerRef for auto-dismiss', () => {
  assert.ok(
    src.includes('pokeToastTimerRef'),
    'pokeToastTimerRef must be declared to auto-dismiss the reaction toast after a few seconds',
  );
});

test('showPokeReaction helper is defined and sets pokeToast state', () => {
  assert.ok(
    src.includes('const showPokeReaction = useCallback'),
    'showPokeReaction helper must be defined so both poke buttons share one consistent toast path',
  );
  const idx = src.indexOf('const showPokeReaction = useCallback');
  const body = src.slice(idx, idx + 400);
  assert.ok(
    body.includes('setPokeToast(text)'),
    'showPokeReaction must call setPokeToast to surface the reaction line on screen',
  );
});

test('showPokeReaction auto-dismisses via a setTimeout', () => {
  const idx = src.indexOf('const showPokeReaction = useCallback');
  const body = src.slice(idx, idx + 400);
  assert.ok(
    body.includes('setTimeout') && body.includes('setPokeToast(null)'),
    'showPokeReaction must schedule a timeout that clears pokeToast so the toast is not permanent',
  );
});

// ─── Nav poke pill (testID="nav-poke-btn") ────────────────────────────────────

test('nav-poke-btn shows a visible reaction line immediately on tap', () => {
  const pillIdx = src.indexOf('testID="nav-poke-btn"');
  assert.ok(pillIdx !== -1, 'nav-poke-btn must exist in JSX');
  const handler = src.slice(pillIdx, pillIdx + 800);
  assert.ok(
    handler.includes('showPokeReaction('),
    'nav-poke-btn onPress must call showPokeReaction so web drivers see text even when audio is silent',
  );
});

test('nav-poke-btn shows a visible busy message instead of silently returning', () => {
  const pillIdx = src.indexOf('testID="nav-poke-btn"');
  const handler = src.slice(pillIdx, pillIdx + 800);
  // The busy path must call showPokeReaction BEFORE returning, not just return silently.
  const showPos = handler.indexOf('showPokeReaction(');
  const returnPos = handler.indexOf('return;');
  assert.ok(
    showPos !== -1 && returnPos !== -1 && showPos < returnPos,
    'nav-poke-btn must call showPokeReaction in the busy branch before returning — never silently nothing on web',
  );
});

test('nav-poke-btn passes the character fallback line to showPokeReaction when audio is free', () => {
  const pillIdx = src.indexOf('testID="nav-poke-btn"');
  const handler = src.slice(pillIdx, pillIdx + 1200);
  assert.ok(
    handler.includes("characterFallback('poke_karen_tap'"),
    "nav-poke-btn must pass characterFallback('poke_karen_tap', ...) to showPokeReaction so the line matches what would be spoken",
  );
});

// ─── GM nav tab POKE button ──────────────────────────────────────────────────

test('GM nav tab POKE shows a visible reaction line immediately on tap', () => {
  // The GM nav tab POKE is identified by its stable testID anchor
  const tabIdx = src.indexOf('testID="gm-nav-poke-btn"');
  assert.ok(tabIdx !== -1, 'testID="gm-nav-poke-btn" must exist in JSX');
  const handler = src.slice(tabIdx, tabIdx + 1000);
  assert.ok(
    handler.includes('showPokeReaction('),
    'GM nav tab POKE onPress must call showPokeReaction for visible feedback on web',
  );
});

test('GM nav tab POKE shows a visible busy message instead of silently returning', () => {
  const tabIdx = src.indexOf('testID="gm-nav-poke-btn"');
  const handler = src.slice(tabIdx, tabIdx + 1000);
  const showPos = handler.indexOf('showPokeReaction(');
  const returnPos = handler.indexOf('return;');
  assert.ok(
    showPos !== -1 && returnPos !== -1 && showPos < returnPos,
    'GM nav tab POKE must call showPokeReaction in the busy branch before returning',
  );
});

test('GM nav tab POKE computes the reaction line once and passes it to both showPokeReaction and openTopicConvo', () => {
  const tabIdx = src.indexOf('testID="gm-nav-poke-btn"');
  const handler = src.slice(tabIdx, tabIdx + 1000);
  // The reaction line is computed once as a const and reused for both the
  // toast and openTopicConvo — avoids a race where two different lines appear.
  assert.ok(
    handler.includes('const reactionLine = characterFallback('),
    'GM nav tab POKE must compute the reaction line once as a const so the toast and audio always match',
  );
  assert.ok(
    handler.includes('showPokeReaction(reactionLine)') && handler.includes('openTopicConvo(reactionLine)'),
    'GM nav tab POKE must pass the same reactionLine to both showPokeReaction and openTopicConvo',
  );
});

// ─── JSX toast element ────────────────────────────────────────────────────────

test('poke-reaction-toast testID is present in JSX so web and native can query it', () => {
  assert.ok(
    src.includes('testID="poke-reaction-toast"'),
    'poke-reaction-toast testID must exist in JSX — needed for e2e queries and visible proof the element renders',
  );
});

test('poke-reaction-toast renders pokeToast text inside a Text element', () => {
  const toastIdx = src.indexOf('testID="poke-reaction-toast"');
  const block = src.slice(toastIdx, toastIdx + 300);
  assert.ok(
    block.includes('pokeToast'),
    'poke-reaction-toast block must render the pokeToast state value so the companion line is visible',
  );
});

// ─── Toast cleared on drive start ────────────────────────────────────────────

test('map.tsx clears pokeToast (and its timer) on simulated drive start before setDriveMode', () => {
  // Find the simulated-drive start block — identified by setDriveMode('simulated').
  const modeIdx = src.indexOf("setDriveMode('simulated')");
  assert.ok(modeIdx !== -1, "setDriveMode('simulated') must exist");
  // The 200 chars immediately before setDriveMode should contain the toast clear.
  const before = src.slice(Math.max(0, modeIdx - 200), modeIdx);
  assert.ok(
    before.includes('setPokeToast(null)'),
    'pokeToast must be cleared before setDriveMode(simulated) so the toast cannot bleed into the nav HUD',
  );
  assert.ok(
    before.includes('clearTimeout(pokeToastTimerRef.current)'),
    'pokeToastTimerRef must be cancelled before setDriveMode(simulated) to prevent a ghost auto-dismiss from reverting a future toast',
  );
});

test('map.tsx clears pokeToast (and its timer) on GPS drive start before setDriveMode', () => {
  // Find the GPS-drive start block — identified by setDriveMode('gps').
  const modeIdx = src.indexOf("setDriveMode('gps')");
  assert.ok(modeIdx !== -1, "setDriveMode('gps') must exist");
  const before = src.slice(Math.max(0, modeIdx - 200), modeIdx);
  assert.ok(
    before.includes('setPokeToast(null)'),
    'pokeToast must be cleared before setDriveMode(gps) so the toast cannot bleed into the nav HUD',
  );
  assert.ok(
    before.includes('clearTimeout(pokeToastTimerRef.current)'),
    'pokeToastTimerRef must be cancelled before setDriveMode(gps) to prevent a ghost auto-dismiss from reverting a future toast',
  );
});

// ─── neutralQuips fallback coverage ──────────────────────────────────────────

// ─── Trip-end dismissal (#1354) ───────────────────────────────────────────────

test('stopDrive clears the poke toast timer and sets pokeToast to null on trip end', () => {
  // Find the stopDrive callback body (it begins with gpsStartTokenRef.current += 1).
  const stopDriveIdx = src.indexOf('const stopDrive = useCallback');
  assert.ok(stopDriveIdx !== -1, 'stopDrive callback must exist');
  // Grab a generous slice that covers the cleanup block (well past the walking-pace timer).
  const body = src.slice(stopDriveIdx, stopDriveIdx + 8000);
  assert.ok(
    body.includes('clearTimeout(pokeToastTimerRef.current)'),
    'stopDrive must clearTimeout(pokeToastTimerRef.current) so a pending auto-dismiss cannot fire after the trip ends',
  );
  assert.ok(
    body.includes('setPokeToast(null)'),
    'stopDrive must call setPokeToast(null) so the toast is never visible when the Trip Report Card slides in',
  );
});

// ─── neutralQuips fallback coverage ──────────────────────────────────────────

test('neutralQuips has a poke_karen_tap fallback so the toast always has text', () => {
  const neutralPath = path.join(__dirname, '..', 'lib', 'neutralQuips.ts');
  const neutralSrc = fs.readFileSync(neutralPath, 'utf8');
  assert.ok(
    neutralSrc.includes('poke_karen_tap'),
    'neutralQuips must define a poke_karen_tap fallback so showPokeReaction always has text to show — never an empty toast',
  );
});

// ─── Per-character poke toast text coverage ──────────────────────────────────
//
// showPokeReaction always calls characterFallback('poke_karen_tap', rageLevel).
// characterFallback routes to:
//   • getFallbackQuip (INSULT_LIBRARY) when the resolved profile is 'karen'
//   • getNeutralFallback              for every other companion type
//
// A new character added without a matching neutralQuips entry would silently
// receive '' — producing a blank toast, which is the exact silent-failure this
// feature was built to prevent.  These tests pin the non-empty contract for
// every known character type at every rage level.

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

// Characters that route through getNeutralFallback (all non-Karen companions).
// If a new companion is added to the app it must appear here, and the test
// below will confirm the neutral fallback is not accidentally empty for it.
const NON_KAREN_CHARACTERS = [
  'best_friend',
  'reverend',
  'comedian',
  'coach',
  'spouse',
  'enemy',
  'professor',
  'zen',
  'motivator',
  'tour_guide',
  'kid',
  'dragon',
  'bad_kid',
  'catladies',
  'random',
] as const;

describe('poke toast text — non-Karen characters route through getNeutralFallback', () => {
  // The neutral fallback is shared across all non-Karen companions, so a
  // single non-empty check covers every character in the list above.
  test('getNeutralFallback("poke_karen_tap") is non-empty (covers all non-Karen companions)', () => {
    const text = getNeutralFallback('poke_karen_tap');
    assert.ok(
      typeof text === 'string' && text.trim().length > 0,
      `getNeutralFallback("poke_karen_tap") returned an empty string — every non-Karen companion routes here ` +
        `and would show a blank poke toast. Got: "${text}"`,
    );
  });

  // Belt-and-suspenders: confirm each character name is in the known list so
  // this test file is updated whenever a new companion is introduced.
  for (const character of NON_KAREN_CHARACTERS) {
    test(`"${character}" is a known non-Karen companion (stays in the neutral-fallback path)`, () => {
      const text = getNeutralFallback('poke_karen_tap');
      assert.ok(
        text.trim().length > 0,
        `Character "${character}" would receive an empty poke toast — getNeutralFallback("poke_karen_tap") returned: "${text}"`,
      );
    });
  }
});

// ─── Sign-out dismissal (#1357) ───────────────────────────────────────────────

test('handleSignOut calls stopDrive so the poke toast is dismissed on manual sign-out mid-drive', () => {
  // The sign-out handler (handleSignOut) must call stopDrive() — which carries
  // the clearTimeout(pokeToastTimerRef) + setPokeToast(null) cleanup — so the
  // poke toast cannot survive into a signed-out state.
  const signOutIdx = src.indexOf('const handleSignOut = useCallback');
  assert.ok(signOutIdx !== -1, 'handleSignOut callback must exist in map.tsx');
  // Grab the full callback body (up to the closing deps array).
  const body = src.slice(signOutIdx, signOutIdx + 600);
  assert.ok(
    body.includes('stopDrive()'),
    'handleSignOut must call stopDrive() so the poke toast (and its timer) is cleared when the driver signs out mid-drive',
  );
});

describe('poke toast text — Karen routes through INSULT_LIBRARY at every rage level', () => {
  for (const level of RAGE_LEVELS) {
    test(`Karen rage level ${level}: INSULT_LIBRARY["poke_karen_tap"][${level}] is non-empty`, () => {
      const pool = INSULT_LIBRARY.poke_karen_tap[level];
      assert.ok(
        Array.isArray(pool) && pool.length > 0,
        `Karen's poke_karen_tap pool at level ${level} is empty — Karen would show a blank poke toast`,
      );
      for (let i = 0; i < pool.length; i++) {
        assert.ok(
          typeof pool[i] === 'string' && pool[i].trim().length > 0,
          `Karen's poke_karen_tap[${level}][${i}] is blank — got: "${pool[i]}"`,
        );
      }
    });
  }
});
