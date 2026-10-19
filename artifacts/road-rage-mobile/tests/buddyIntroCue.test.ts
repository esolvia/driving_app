/**
 * Tests confirming the muted-voice buddy intro cue (#918/#921):
 *   1. Auto-dismisses after exactly 3000 ms.
 *   2. Consumes the rr_buddy_intro_pending flag when shown, so it appears once.
 *   3. Its dismiss timer is cleared on unmount so no setState fires on an
 *      unmounted screen, and the outer intro delay timer is also cleared.
 *
 * The cue logic lives inline in map.tsx's greeting useEffect, so this test
 * uses source-level wiring assertions (same pattern as jerkClusterReset.test.ts):
 * it reads the real map.tsx and fails if the production lines are removed,
 * renamed, or mistyped.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// Isolate the greeting effect region: from the introCue state declaration to
// the next effect after the greeting effect. Keeps assertions scoped so an
// unrelated setTimeout elsewhere can't mask a regression here.
function greetingRegion(): string {
  const start = mapSrc.indexOf('const [introCue, setIntroCue] = useState');
  assert.ok(start !== -1, 'introCue state declaration must exist in map.tsx');
  const end = mapSrc.indexOf('}, []);', start);
  assert.ok(end !== -1, 'greeting effect must close with }, []);');
  return mapSrc.slice(start, end);
}

test('intro cue auto-dismisses via introCueTimerRef with a length-scaled duration (#991)', () => {
  const region = greetingRegion();
  const dismissals = region.match(
    /introCueTimerRef\.current = setTimeout\(\(\) => setIntroCue\(null\), introCueDurationMs\((cueLine|introText)\)\)/g,
  ) ?? [];
  assert.ok(
    dismissals.length >= 1,
    'Expected the cue path to dismiss via introCueTimerRef.current = setTimeout(() => setIntroCue(null), introCueDurationMs(...))',
  );
});

test('introCueDurationMs scales modestly with line length and is capped (#991)', () => {
  // Extract and evaluate the helper from the source so the assertion tracks
  // the real implementation.
  const m = mapSrc.match(/const introCueDurationMs = \(line\?: string \| null\) =>\s*\n\s*(.+);/);
  assert.ok(m, 'map.tsx must define the introCueDurationMs helper');
  // eslint-disable-next-line no-new-func
  const fn = new Function('line', `return ${m![1].replace(/line\?\.length \?\? 0/g, '(line ? line.length : 0)')};`) as (l: string | null) => number;
  assert.equal(fn(null), 3000, 'null line uses the 3000 ms base duration');
  assert.equal(fn('short line'), 3000, 'short lines stay at the 3000 ms base');
  const medium = fn('a'.repeat(100));
  assert.ok(medium > 3000 && medium < 7000, 'longer lines get modestly more time');
  assert.equal(fn('a'.repeat(1000)), 7000, 'duration is capped at 7000 ms');
});

test('cue carries the actual intro line — AI-generated when available, canned otherwise (#991)', () => {
  const region = greetingRegion();
  // The cue races the AI intro against a timeout, falling back to canned.
  assert.ok(
    region.includes('const cueLine = await resolveIntroLine(aiIntro, line);'),
    'cue must resolve the intro line via `const cueLine = await resolveIntroLine(aiIntro, line);`',
  );
  assert.ok(
    region.includes('setIntroCue({ name, emoji: CHARACTER_EMOJI[charType] ?? \'🚗\', line: cueLine })'),
    'cue must pass the resolved line to setIntroCue',
  );
});

test('toast renders the intro line beneath the header (#991)', () => {
  assert.ok(
    mapSrc.includes('<Text style={styles.introCueLine}>{introCue.line}</Text>'),
    'toast must render {introCue.line} with the introCueLine style',
  );
  assert.ok(
    /introCueLine:\s*\{/.test(mapSrc),
    'styles must define introCueLine',
  );
});

test('pending flag is claimed atomically BEFORE the profile fetch (#917)', () => {
  const region = greetingRegion();
  const claimIdx = region.indexOf('claimBuddyIntro(AsyncStorage)');
  assert.ok(claimIdx !== -1, 'greeting effect must claim the flag via claimBuddyIntro(AsyncStorage)');
  const profileIdx = region.indexOf('getCompanionProfile()');
  assert.ok(profileIdx !== -1, 'greeting effect must fetch the companion profile');
  assert.ok(
    claimIdx < profileIdx,
    'claimBuddyIntro (which clears the flag) must run before getCompanionProfile so a crash between them never replays the intro',
  );
  // The muted cue branch must NOT clear the flag itself — it was already
  // consumed by the claim; a second removeItem would mask a broken claim.
  const cueIdx = region.indexOf('setIntroCue({ name');
  assert.ok(cueIdx !== -1, 'muted branch must call setIntroCue({ name, emoji })');
  const branch = region.slice(cueIdx, region.indexOf('return;', cueIdx));
  assert.ok(
    !branch.includes('removeItem'),
    'muted-voice cue branch must not call removeItem — the flag is consumed by claimBuddyIntro',
  );
});

test('recoverable failures restore the flag for a retry on the next mount (#917)', () => {
  const region = greetingRegion();
  // Unmount and profile-fetch failure must both restore explicitly.
  const restores = region.match(/restoreBuddyIntro\(AsyncStorage, raw\)/g) ?? [];
  assert.ok(
    restores.length >= 3,
    'Expected restoreBuddyIntro(AsyncStorage, raw) on unmount and profile failure paths',
  );
});

test('startup is SILENT — no spoken greeting or intro audio on app open (driver request)', () => {
  const region = greetingRegion();
  // The driver explicitly asked for no spoken message at startup; the
  // companion only speaks once genuinely live. The first-time intro is a
  // visible cue only.
  assert.ok(
    !region.includes('streamSpeak('),
    'greeting effect must NOT stream intro audio — startup is silent',
  );
  assert.ok(
    !region.includes('PcmCollector'),
    'greeting effect must NOT play collected audio — startup is silent',
  );
  assert.ok(
    !region.includes("fireEvent('greeting'") && !region.includes('fireEvent("greeting"'),
    'greeting effect must NOT fire a spoken greeting quip on mount — startup is silent',
  );
});

test('effect cleanup clears the cue dismiss timer so no setState fires after unmount', () => {
  const region = greetingRegion();
  assert.ok(
    /if \(introCueTimerRef\.current !== null\) clearTimeout\(introCueTimerRef\.current\)/.test(region),
    'Expected cleanup: clearTimeout(introCueTimerRef.current) guarded by a null check',
  );
});

test('effect cleanup also clears the outer intro delay timer and flips the alive guard', () => {
  const region = greetingRegion();
  assert.ok(
    region.includes('alive = false;'),
    'Expected cleanup to set alive = false so async continuations bail out',
  );
  assert.ok(
    /if \(introTimerId !== null\) clearTimeout\(introTimerId\)/.test(region),
    'Expected cleanup: clearTimeout(introTimerId) for the 800 ms pre-cue delay',
  );
  // The delayed callback itself must re-check alive before showing the cue.
  // It is now `async` because it awaits the AI-generated intro before playback.
  assert.ok(
    /introTimerId = setTimeout\(async \(\) => \{\s*\n\s*if \(!alive\) \{ restoreBuddyIntro\(AsyncStorage, raw\); return; \}/.test(region),
    'Expected the delayed (async) intro callback to bail first with `if (!alive) { restoreBuddyIntro(AsyncStorage, raw); return; }`',
  );
});

test('cue toast renders only while introCue state is non-null', () => {
  assert.ok(
    /\{introCue && \(/.test(mapSrc),
    'Expected conditional render: {introCue && ( ... introCueToast ... )}',
  );
});

// ── Behavioral tests: resolveIntroLine (#1006) ─────────────────────────────
// A stalled AI request must never suppress the muted-voice cue.
import { resolveIntroLine } from '../lib/introCueWait';

test('a never-settling AI promise still yields the canned line after the timeout', async () => {
  const hung = new Promise<string | null>(() => {}); // never settles
  const start = Date.now();
  const result = await resolveIntroLine(hung, 'canned line', 50);
  assert.equal(result, 'canned line');
  assert.ok(Date.now() - start < 2000, 'must resolve at the timeout, not hang');
});

test('an AI line that arrives in time is preferred over the canned line', async () => {
  const result = await resolveIntroLine(Promise.resolve('fresh AI line'), 'canned line', 1000);
  assert.equal(result, 'fresh AI line');
});

test('a null or rejected AI result falls back to the canned line immediately', async () => {
  assert.equal(await resolveIntroLine(Promise.resolve(null), 'canned line', 1000), 'canned line');
  assert.equal(await resolveIntroLine(Promise.reject(new Error('boom')), 'canned line', 1000), 'canned line');
});
