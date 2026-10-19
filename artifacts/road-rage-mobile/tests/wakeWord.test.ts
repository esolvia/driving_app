/**
 * Unit tests for the pure wake-word logic ("Hey Buddy" + companion names;
 * Karen variants only when Karen is the chosen character — the default
 * pre-profile pattern is neutral and never wakes on "Karen").
 * Run from the package: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WAKE_PATTERN,
  buildWakePattern,
  extractCommand,
  detectWake,
  transcriptTail,
} from '../lib/wakeWord';

// Pattern used when the loaded profile says Karen is the companion.
const KAREN_PATTERN = buildWakePattern(['karen']);

// ---------- WAKE_PATTERN: neutral default (no profile loaded) ----------

test('default pattern wakes on "hey buddy" only', () => {
  assert.ok(WAKE_PATTERN.test('Hey Buddy, take me home'));
  assert.ok(WAKE_PATTERN.test('hey bud find gas'));
});

test('default pattern does NOT wake on Karen — no profile means no Karen', () => {
  for (const s of [
    'Hey Karen, where should I eat?',
    'Karen!',
    'hey karin what\'s up',
    'karen take me home',
  ]) {
    assert.ok(!WAKE_PATTERN.test(s), `should not wake on: "${s}"`);
  }
});

test('does not fire on unrelated words', () => {
  for (const s of [
    'turn left ahead',
    'the manager said no',
    '',
  ]) {
    assert.ok(!WAKE_PATTERN.test(s), `should not wake on: "${s}"`);
  }
});

// ---------- Karen pattern: only when Karen is the chosen character ----------

test('detects canonical "hey karen"', () => {
  assert.ok(KAREN_PATTERN.test('Hey Karen, where should I eat?'));
});

test('detects bare name without "hey"', () => {
  assert.ok(KAREN_PATTERN.test('Karen!'));
});

test('detects common mis-transcriptions after "hey"', () => {
  for (const v of ['karin', 'karren', 'caren', 'karan', 'carry', 'carey', 'caryn']) {
    assert.ok(KAREN_PATTERN.test(`hey ${v} what's up`), `variant: ${v}`);
  }
});

test('loose variants do NOT wake without "hey"', () => {
  for (const s of ['grab the caryn', 'watch that carry', 'pure karan today']) {
    assert.ok(!KAREN_PATTERN.test(s), `should not wake on: "${s}"`);
  }
});

test('is case-insensitive', () => {
  assert.ok(KAREN_PATTERN.test('HEY KAREN'));
  assert.ok(KAREN_PATTERN.test('hey kArEn'));
});

test('detects name mid-sentence', () => {
  assert.ok(KAREN_PATTERN.test('um, hey karen can you reroute'));
  assert.ok(KAREN_PATTERN.test('I said karen take me home'));
});

// ---------- "Hey Buddy" universal wake ----------

test('"hey buddy" wakes on a custom-name pattern too', () => {
  const p = buildWakePattern(['rex']);
  assert.ok(p.test('hey buddy where should I eat'));
});

test('bare "buddy" DOES wake — the name alone is the wake word (#same-breath)', () => {
  for (const s of ['buddy', 'Buddy, what is the weather today', 'ok buddy take me home']) {
    assert.ok(WAKE_PATTERN.test(s), `should wake on: "${s}"`);
    assert.ok(KAREN_PATTERN.test(s), `should wake on: "${s}"`);
  }
});

test('bare "bud" still needs "hey" — too short/common to wake alone', () => {
  for (const s of ['ok bud', 'bud light']) {
    assert.ok(!WAKE_PATTERN.test(s), `should not wake on: "${s}"`);
  }
  assert.ok(WAKE_PATTERN.test('hey bud, take me home'));
});

// ---------- buildWakePattern: per-character names ----------

test('custom name wakes with or without "hey"', () => {
  const p = buildWakePattern(['rex']);
  assert.ok(p.test('hey rex reroute'));
  assert.ok(p.test('Rex! take me home'));
});

test('karen does NOT wake when a different character is active', () => {
  const p = buildWakePattern(['rex']);
  for (const s of ['hey karen reroute', 'karen take me home', 'hey carry on']) {
    assert.ok(!p.test(s), `should not wake on: "${s}"`);
  }
});

test('custom name does not fire inside longer words', () => {
  const p = buildWakePattern(['rex']);
  assert.ok(!p.test('trexlertown road'));
  assert.ok(!p.test('take the rexford exit'));
});

test('two-word names tolerate commas and extra spaces', () => {
  const p = buildWakePattern(['big mike']);
  assert.ok(p.test('hey big  mike find coffee'));
  assert.ok(p.test('big mike, take me home'));
  assert.ok(!p.test('the big microphone'));
});

test('names with regex metacharacters are escaped safely', () => {
  const p = buildWakePattern(['dr. rage']);
  assert.ok(p.test('hey dr. rage find gas'));
});

test('empty/blank names still leave "hey buddy" working', () => {
  const p = buildWakePattern(['', '  ']);
  assert.ok(p.test('hey buddy reroute'));
  assert.ok(!p.test('karen take me home'));
});

test('extractCommand strips custom wake phrases with the given pattern', () => {
  const p = buildWakePattern(['rex']);
  assert.equal(extractCommand('Hey Rex, where should I eat?', p), 'where should I eat?');
  assert.equal(extractCommand('hey buddy take me home', p), 'take me home');
  assert.equal(extractCommand('rex', p), '');
});

test('detectWake stitches a custom name split across clips', () => {
  const p = buildWakePattern(['rager']);
  const hit = detectWake('so anyway hey ra', 'ger, where should I eat', p);
  assert.ok(hit !== null);
  assert.equal(extractCommand(hit!, p), 'where should I eat');
});

// ---------- extractCommand: wake-word stripping edge cases ----------

test('strips "hey karen," prefix with punctuation', () => {
  assert.equal(
    extractCommand('Hey Karen, where should I eat?', KAREN_PATTERN),
    'where should I eat?',
  );
});

test('strips prefix with other punctuation and whitespace', () => {
  assert.equal(extractCommand('hey karen! reroute me', KAREN_PATTERN), 'reroute me');
  assert.equal(extractCommand('Hey karen: how far is it', KAREN_PATTERN), 'how far is it');
  assert.equal(extractCommand('hey karen - take me home', KAREN_PATTERN), 'take me home');
  assert.equal(extractCommand('hey karen   find gas', KAREN_PATTERN), 'find gas');
});

test('name-only returns empty string', () => {
  assert.equal(extractCommand('Hey Karen', KAREN_PATTERN), '');
  assert.equal(extractCommand('karen', KAREN_PATTERN), '');
  assert.equal(extractCommand('Karen!', KAREN_PATTERN), '');
  assert.equal(extractCommand('hey karen.', KAREN_PATTERN), '');
});

test('name mid-sentence keeps only the trailing command', () => {
  assert.equal(
    extractCommand('um, hey karen can you reroute', KAREN_PATTERN),
    'can you reroute',
  );
  assert.equal(extractCommand('I said karen take me home', KAREN_PATTERN), 'take me home');
});

test('no wake word returns whole transcript trimmed', () => {
  assert.equal(extractCommand('  where should I eat  '), 'where should I eat');
});

test('mis-transcribed variants strip like the real name', () => {
  assert.equal(extractCommand('hey karin, find coffee', KAREN_PATTERN), 'find coffee');
  assert.equal(extractCommand('hey caren find coffee', KAREN_PATTERN), 'find coffee');
});

test('only the first wake word is stripped', () => {
  assert.equal(
    extractCommand('hey karen tell karen a joke', KAREN_PATTERN),
    'tell karen a joke',
  );
});

test('empty transcript returns empty string', () => {
  assert.equal(extractCommand(''), '');
});

// ---------- transcriptTail ----------

test('transcriptTail keeps the last few words', () => {
  assert.equal(transcriptTail('one two three four five six'), 'three four five six');
  assert.equal(transcriptTail('  hey   ka  '), 'hey ka');
  assert.equal(transcriptTail(''), '');
});

// ---------- detectWake: clip-boundary stitching ----------

test('detects wake fully inside the current clip', () => {
  assert.equal(
    detectWake('', 'hey karen where should I eat', KAREN_PATTERN),
    'hey karen where should I eat',
  );
  assert.equal(detectWake('turn left ahead', 'karen!', KAREN_PATTERN), 'karen!');
});

test('detects wake split mid-word across the boundary', () => {
  const hit = detectWake('so anyway hey ka', 'ren, where should I eat', KAREN_PATTERN);
  assert.ok(hit !== null);
  assert.ok(KAREN_PATTERN.test(hit!));
  assert.equal(extractCommand(hit!, KAREN_PATTERN), 'where should I eat');
});

test('detects wake split between words across the boundary', () => {
  const hit = detectWake('I said hey', 'karen take me home', KAREN_PATTERN);
  assert.ok(hit !== null);
  assert.equal(extractCommand(hit!, KAREN_PATTERN), 'take me home');
});

test('no wake anywhere returns null', () => {
  assert.equal(detectWake('turn left ahead', 'in two miles'), null);
  assert.equal(detectWake('', 'the manager said no'), null);
});

test('no duplicate wake when the previous tail already matched alone', () => {
  // previous clip contained the full phrase — it already fired; the tail must
  // not re-trigger against the next clip
  assert.equal(detectWake('hey karen', 'find gas nearby', KAREN_PATTERN), null);
});

test('stitching does not create false positives from innocent halves', () => {
  assert.equal(detectWake('the mana', 'ger said no', KAREN_PATTERN), null);
  assert.equal(detectWake('pure ka', 'errands all day', KAREN_PATTERN), null);
});

// ---------- cross-clip stitching: silence must break the stitch ----------

/**
 * Mirror of the clip-loop stitching state machine in hooks/useWakeWord.ts:
 * each clip either carries a transcript (audio above the silence gate) or is
 * silent. Silent clips reset prevTail to '' (a wake phrase can't straddle
 * silence); audible clips are checked via detectWake and then roll their tail
 * forward. Returns the wake hit (or null) and the final prevTail so tests can
 * assert both the outcome and the intermediate reset.
 */
function runClipLoop(
  clips: Array<{ silent: true } | { silent?: false; text: string }>,
  pattern: RegExp,
): { hit: string | null; prevTail: string; tailAfterEachClip: string[] } {
  let prevTail = '';
  const tailAfterEachClip: string[] = [];
  for (const clip of clips) {
    if (clip.silent) {
      prevTail = ''; // silent clip — wake phrase can't straddle silence
      tailAfterEachClip.push(prevTail);
      continue;
    }
    const hit = detectWake(prevTail, clip.text, pattern);
    if (hit !== null) return { hit, prevTail, tailAfterEachClip };
    prevTail = transcriptTail(clip.text);
    tailAfterEachClip.push(prevTail);
  }
  return { hit: null, prevTail, tailAfterEachClip };
}

test('a silent clip between two partial-phrase clips breaks the stitch — no ghost wake', () => {
  // "hey ka" (clip N) → silence (clip N+1) → "ren take me home" (clip N+2)
  // Without the reset, the tail "hey ka" would glue onto "ren..." and falsely
  // reconstruct "hey karen" across the quiet gap.
  const { hit } = runClipLoop(
    [
      { text: 'so anyway hey ka' },
      { silent: true },
      { text: 'ren, take me home' },
    ],
    KAREN_PATTERN,
  );
  assert.equal(hit, null);

  // Word-boundary split variant: "hey" → silence → "karen ..." must not fire
  // via the space-joined stitch either. ("karen" alone matches on its own,
  // so use a name that needs both halves.)
  const p = buildWakePattern(['rager']);
  const wordSplit = runClipLoop(
    [{ text: 'I said hey' }, { silent: true }, { text: 'ra where to' }],
    p,
  );
  assert.equal(wordSplit.hit, null);
});

test('prevTail is reset to empty by a silent clip', () => {
  const { tailAfterEachClip, prevTail } = runClipLoop(
    [{ text: 'so anyway hey ka' }, { silent: true }],
    KAREN_PATTERN,
  );
  assert.equal(tailAfterEachClip[0], 'so anyway hey ka'); // tail carried while audible
  assert.equal(tailAfterEachClip[1], ''); // silent clip wiped it
  assert.equal(prevTail, '');
});

test('same partial clips WITHOUT silence in between DO stitch — control case', () => {
  const { hit } = runClipLoop(
    [{ text: 'so anyway hey ka' }, { text: 'ren, take me home' }],
    KAREN_PATTERN,
  );
  assert.ok(hit !== null);
  assert.ok(KAREN_PATTERN.test(hit!));
});

test('hook source keeps the silent-clip prevTail reset (regression guard)', () => {
  // The state machine above mirrors hooks/useWakeWord.ts — this guard fails
  // loudly if the actual silent-branch reset is ever removed from the hook.
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'hooks', 'useWakeWord.ts'),
    'utf8',
  );
  assert.match(
    src,
    /prevTail = ''; \/\/ silent clip/,
    'useWakeWord.ts must reset prevTail on the silent-clip branch',
  );
});
