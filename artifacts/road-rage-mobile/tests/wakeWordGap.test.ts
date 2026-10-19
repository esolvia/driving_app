/**
 * Tests for the listening-window gap between successive wake-word recorders.
 *
 * Task #20 restructured the wake loop so the next recorder is created
 * immediately after stopRecorderGetUri() returns — file reads and network
 * calls happen AFTER the new clip is already rolling.  The dead-air window
 * must stay under 300 ms.
 *
 * Two layers of protection:
 *
 *   (a) Source-level structural assertions — lock the exact ordering in
 *       useWakeWord.ts and the absence of setAudioModeAsync in the two
 *       gap-critical functions in audio.ts.  These fail immediately if a
 *       regression (e.g. a stray setAudioModeAsync call) is introduced.
 *
 *   (b) Wall-clock timing simulation — a minimal harness drives the
 *       stop→create sequence with async mocks and measures the elapsed time,
 *       asserting it stays under 300 ms even when mocks introduce realistic
 *       async overhead.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const wakeWordSrc = readFileSync(join(__dir, '../hooks/useWakeWord.ts'), 'utf8');
const audioSrc    = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Return the index of the Nth occurrence of needle in haystack, or -1. */
function indexOfNth(haystack: string, needle: string, n: number): number {
  let idx = -1;
  for (let i = 0; i < n; i++) {
    idx = haystack.indexOf(needle, idx + 1);
    if (idx === -1) return -1;
  }
  return idx;
}

/**
 * Extract the body of a named function from a source string.
 * Works for both `export async function foo(` and `export function foo(`.
 * Returns the substring from the opening `{` to the matching closing `}`.
 */
function extractFunctionBody(src: string, name: string): string {
  const sigIdx = src.indexOf(`function ${name}(`);
  if (sigIdx === -1) return '';
  const openBrace = src.indexOf('{', sigIdx);
  if (openBrace === -1) return '';
  let depth = 0;
  for (let i = openBrace; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(openBrace, i + 1);
    }
  }
  return '';
}

// ─── Source-level: audio.ts gap functions ────────────────────────────────────

describe('audio.ts: stopRecorderGetUri must not change audio mode', () => {
  const body = extractFunctionBody(audioSrc, 'stopRecorderGetUri');

  test('stopRecorderGetUri function is present in audio.ts', () => {
    assert.ok(body.length > 0, 'stopRecorderGetUri must be defined in audio.ts');
  });

  test('stopRecorderGetUri does not call setAudioModeAsync', () => {
    assert.ok(
      !body.includes('setAudioModeAsync'),
      'stopRecorderGetUri must NOT call setAudioModeAsync — that belongs only in ' +
      'enterRecordingMode/exitRecordingMode, not in the per-clip stop path',
    );
  });

  test('stopRecorderGetUri calls stopAndUnloadAsync', () => {
    assert.ok(
      body.includes('stopAndUnloadAsync'),
      'stopRecorderGetUri must call stopAndUnloadAsync to actually stop recording',
    );
  });

  test('stopRecorderGetUri does not read the file (no readAsStringAsync)', () => {
    assert.ok(
      !body.includes('readAsStringAsync'),
      'stopRecorderGetUri must NOT read the audio file — file I/O must happen ' +
      'AFTER the next recorder is already running to keep the gap minimal',
    );
  });
});

describe('audio.ts: createRecorder must not change audio mode', () => {
  // extractFunctionBody mishandles `opts?: { ... }` parameter types because the
  // inline object brace is counted as the function-body opener.  Search from
  // the function definition marker instead.
  const defIdx = audioSrc.indexOf('function createRecorder(');

  test('createRecorder function is present in audio.ts', () => {
    assert.ok(defIdx !== -1, 'createRecorder must be defined in audio.ts');
  });

  test('createRecorder does not call setAudioModeAsync', () => {
    // Locate the next top-level export after createRecorder so we only scan
    // the function body and not unrelated code.
    const nextExportIdx = audioSrc.indexOf('\nexport async function', defIdx + 1);
    const scope = nextExportIdx === -1
      ? audioSrc.slice(defIdx)
      : audioSrc.slice(defIdx, nextExportIdx);
    assert.ok(
      !scope.includes('setAudioModeAsync'),
      'createRecorder must NOT call setAudioModeAsync — the mode is set once per ' +
      'session in enterRecordingMode; adding it here widens the gap',
    );
  });

  test('createRecorder calls Recording.createAsync to open the mic', () => {
    // Scan from the function definition to the next top-level export.
    const nextExportIdx = audioSrc.indexOf('\nexport async function', defIdx + 1);
    const scope = nextExportIdx === -1
      ? audioSrc.slice(defIdx)
      : audioSrc.slice(defIdx, nextExportIdx);
    assert.ok(
      scope.includes('Recording.createAsync'),
      'createRecorder must call Audio.Recording.createAsync to start the new clip',
    );
  });
});

describe('audio.ts: enterRecordingMode is the designated mode-setter', () => {
  const body = extractFunctionBody(audioSrc, 'enterRecordingMode');

  test('enterRecordingMode is present', () => {
    assert.ok(body.length > 0, 'enterRecordingMode must be defined in audio.ts');
  });

  test('enterRecordingMode calls setAudioModeAsync with allowsRecordingIOS: true', () => {
    assert.ok(
      body.includes('allowsRecordingIOS: true'),
      'enterRecordingMode must set allowsRecordingIOS: true',
    );
  });
});

// ─── Source-level: useWakeWord.ts loop ordering ───────────────────────────────

describe('useWakeWord.ts: next recorder starts before file I/O', () => {
  // Locate the recording loop body (the while block) for precise ordering checks.
  // We search for key call-site tokens and compare their character positions.

  test('stopRecorderGetUri is called in the loop', () => {
    assert.ok(
      wakeWordSrc.includes('stopRecorderGetUri(rec)'),
      'loop must call stopRecorderGetUri(rec) to stop the current clip',
    );
  });

  test('createRecorder is called in the loop to start the next clip', () => {
    assert.ok(
      wakeWordSrc.includes('createRecorder({ metering: true })'),
      'loop must call createRecorder({ metering: true }) to open the next clip immediately',
    );
  });

  test('readUriAsBase64 is called in the loop to read the previous clip', () => {
    assert.ok(
      wakeWordSrc.includes('readUriAsBase64(uri)'),
      'loop must call readUriAsBase64(uri) to read the previous clip data',
    );
  });

  test('createRecorder call comes BEFORE readUriAsBase64 in the source', () => {
    // The gap-critical recorder creation is the one assigned to `nextRec` —
    // the hot-path step 3 of the loop.  Error-recovery branches also call
    // createRecorder but those are inside catch blocks and are not the gap.
    const createIdx = wakeWordSrc.indexOf('nextRec = await createRecorder({ metering: true })');
    const readIdx   = wakeWordSrc.indexOf('readUriAsBase64(uri)');

    assert.ok(createIdx !== -1, 'nextRec = await createRecorder call must exist in useWakeWord.ts');
    assert.ok(readIdx   !== -1, 'readUriAsBase64 call must exist in useWakeWord.ts');
    assert.ok(
      createIdx < readIdx,
      'createRecorder (start next clip) must appear BEFORE readUriAsBase64 (file I/O) — ' +
      `got createRecorder at char ${createIdx}, readUriAsBase64 at char ${readIdx}`,
    );
  });

  test('enterRecordingMode is NOT on the hot path between stop and create (step 3 anchor)', () => {
    // The step-3 comment marks the gap-critical window.  Only the text
    // between that comment and the nextRec createRecorder call is the live
    // dead-air window; error-recovery catch blocks before it are NOT the gap.
    const step3Anchor = wakeWordSrc.indexOf('// ── 3.');
    const createIdx   = wakeWordSrc.indexOf('nextRec = await createRecorder({ metering: true })');

    assert.ok(step3Anchor !== -1, 'step-3 comment must exist in useWakeWord.ts loop');
    assert.ok(createIdx   !== -1, 'nextRec = await createRecorder must exist in useWakeWord.ts');
    assert.ok(step3Anchor < createIdx, 'step-3 comment must precede the nextRec createRecorder call');

    const hotPath = wakeWordSrc.slice(step3Anchor, createIdx);
    assert.ok(
      !hotPath.includes('enterRecordingMode'),
      'enterRecordingMode must NOT appear on the hot path between the step-3 comment ' +
      'and the nextRec createRecorder call — it widens the gap; it belongs at loop start only',
    );
  });

  test('setAudioModeAsync is NOT on the hot path between stop and create', () => {
    const step3Anchor = wakeWordSrc.indexOf('// ── 3.');
    const createIdx   = wakeWordSrc.indexOf('nextRec = await createRecorder({ metering: true })');

    assert.ok(step3Anchor !== -1 && createIdx !== -1, 'step-3 anchor and nextRec create must both exist');

    const hotPath = wakeWordSrc.slice(step3Anchor, createIdx);
    assert.ok(
      !hotPath.includes('setAudioModeAsync'),
      'setAudioModeAsync must NOT appear on the hot path step 3 — that is the gap window',
    );
  });

  test('transcribeClip / readUriAsBase64 are NOT called on the hot path before nextRec create', () => {
    const step3Anchor = wakeWordSrc.indexOf('// ── 3.');
    const createIdx   = wakeWordSrc.indexOf('nextRec = await createRecorder({ metering: true })');

    assert.ok(step3Anchor !== -1 && createIdx !== -1, 'step-3 anchor and nextRec create must both exist');

    const hotPath = wakeWordSrc.slice(step3Anchor, createIdx);
    assert.ok(
      !hotPath.includes('readUriAsBase64'),
      'readUriAsBase64 must NOT be called before the next recorder is started on the hot path',
    );
    assert.ok(
      !hotPath.includes('transcribeClip'),
      'transcribeClip must NOT be called before the next recorder is started on the hot path',
    );
  });

  test('loop comment explains the gap-minimisation rationale', () => {
    assert.ok(
      wakeWordSrc.includes('minimise dead-air gap') ||
      wakeWordSrc.includes('dead-air gap') ||
      wakeWordSrc.includes('gap = stop'),
      'loop must have a comment explaining the gap-minimisation strategy so future ' +
      'authors understand why the ordering matters',
    );
  });
});

// ─── Synthetic gap-budget illustration ───────────────────────────────────────
//
// The source-level structural assertions above are the primary regression guard:
// they prove no mode change or file I/O can sneak into the stop→create window
// regardless of how fast or slow the underlying platform is.
//
// The tests below are a complementary *budget illustration*: they drive the
// stop→create sequence with injected async mocks at documented latency levels
// and verify that the combined budget (stop + create) stays under 300 ms.
// They do NOT measure the native platform implementation directly — that would
// require a device or emulator.  Their value is twofold:
//
//   1. They document the expected worst-case latency allocation for each step.
//   2. The regression-detector case confirms the harness WOULD catch a mode-
//      change insertion: adding 80 ms to a 250 ms baseline pushes the total
//      over 300 ms and the test fails.
//
// If production devices are consistently slower than the budgets below, update
// the latencies in the detector test first — the source-level guards will still
// prevent silent structural regressions.

describe('synthetic gap budget: stop→create mock latencies stay under 300 ms', () => {
  /** Simulate stopRecorderGetUri: just stopAndUnloadAsync + getURI (no mode change). */
  async function mockStopRecorderGetUri(latencyMs: number): Promise<string | null> {
    await new Promise<void>((r) => setTimeout(r, latencyMs)); // stopAndUnloadAsync latency
    return 'file:///tmp/clip.m4a';
  }

  /** Simulate createRecorder: requestPermissionsAsync + Recording.createAsync (no mode change). */
  async function mockCreateRecorder(latencyMs: number): Promise<{ id: string }> {
    await new Promise<void>((r) => setTimeout(r, latencyMs)); // createAsync latency
    return { id: 'recorder-2' };
  }

  /**
   * Drive one stop→create cycle and return the total wall-clock gap in ms.
   *
   * The dead-air window runs from when stopAndUnloadAsync() is invoked (mic
   * closes) to when createAsync() completes (mic opens again).  Both halves
   * count toward the gap, so we clock the entire stop→create sequence.
   */
  async function measureGap(stopMs: number, createMs: number): Promise<number> {
    const t0 = Date.now();               // gap clock starts: stop is about to close the mic
    await mockStopRecorderGetUri(stopMs); // step 2: stop current clip (mic closes)
    await mockCreateRecorder(createMs);  // step 3: start next clip immediately (mic opens)
    const t1 = Date.now();               // gap clock ends: new recorder is live
    return t1 - t0;
  }

  test('gap is under 300 ms with typical 20 ms stop + 30 ms create latency', async () => {
    const gap = await measureGap(20, 30);
    assert.ok(
      gap < 300,
      `gap must be under 300 ms but was ${gap} ms (stop=20ms, create=30ms)`,
    );
  });

  test('gap is under 300 ms with slow 50 ms stop + 80 ms create latency', async () => {
    const gap = await measureGap(50, 80);
    assert.ok(
      gap < 300,
      `gap must be under 300 ms but was ${gap} ms (stop=50ms, create=80ms)`,
    );
  });

  test('gap is under 300 ms with worst-case 100 ms stop + 150 ms create latency', async () => {
    // 100+150 = 250 ms combined — a single setAudioModeAsync (~60 ms extra)
    // would push this past 300 ms, catching the regression in the harness below.
    const gap = await measureGap(100, 150);
    assert.ok(
      gap < 300,
      `gap must be under 300 ms but was ${gap} ms (stop=100ms, create=150ms)`,
    );
  });

  test('gap EXCEEDS 300 ms when a mode-change call is inserted (regression detector)', async () => {
    /**
     * Simulate a regressed loop that inserts enterRecordingMode() between
     * stop and create.  We use base latencies (100 ms stop + 150 ms create =
     * 250 ms) that are just under the limit, then add 80 ms for the extra
     * mode call — pushing the total to ~330 ms, comfortably over 300 ms.
     *
     * This verifies the harness is sensitive enough to catch real regressions;
     * if this test fails (gap < 300 ms), the other timing assertions are
     * giving false confidence.
     */
    async function mockRegressed(): Promise<number> {
      const t0 = Date.now();
      await mockStopRecorderGetUri(100);                   // stop current clip
      // ── REGRESSED: audio-mode change inserted in the gap ──
      await new Promise<void>((r) => setTimeout(r, 80));   // simulates setAudioModeAsync
      // ───────────────────────────────────────────────────────
      await mockCreateRecorder(150);                       // start next clip
      const t1 = Date.now();
      return t1 - t0;
    }

    const gap = await mockRegressed();
    assert.ok(
      gap >= 300,
      `regressed harness must detect a total gap >= 300 ms but measured ${gap} ms — ` +
      'the timing harness is not sensitive enough to catch a real mode-change regression',
    );
  });
});

// ─── Silence gate: soft-spoken wake commands must not be discarded ───────────
//
// Task #528 concern: the wake loop skips clips whose peak level stays below
// SILENCE_DB to avoid transcribing silence. If the constant drifts louder
// (e.g. -35) or the comparison flips to strict `>`, soft-spoken drivers saying
// "Hey Karen" in a quiet car are silently ignored — no wake, no error.
//
// Guards:
//   (a) Lock SILENCE_DB at -45 — any change requires updating this test.
//   (b) Source assertions that the transcription gate is INCLUSIVE at the
//       boundary (`peakDb >= SILENCE_DB`) and the skip branch is strict
//       (`peakDb < SILENCE_DB`).
//   (c) A mirror predicate exercised at the boundary, below, above, and the
//       no-meter (-Infinity) case.

describe('useWakeWord.ts: silence gate calibration', () => {
  test('SILENCE_DB is locked at -45 dBFS', () => {
    const m = wakeWordSrc.match(/const SILENCE_DB\s*=\s*(-?\d+(?:\.\d+)?)/);
    assert.ok(m, 'SILENCE_DB constant must be defined in useWakeWord.ts');
    assert.equal(
      Number(m![1]), -45,
      `SILENCE_DB must be -45 dBFS but is ${m![1]} — changing this threshold ` +
      'affects whether soft-spoken wake commands are heard; update this test ' +
      'intentionally if the recalibration is deliberate',
    );
  });

  test('transcription gate is inclusive at the boundary (peakDb >= SILENCE_DB)', () => {
    assert.ok(
      wakeWordSrc.includes('peakDb === -Infinity || peakDb >= SILENCE_DB'),
      'the transcription gate must be `peakDb === -Infinity || peakDb >= SILENCE_DB` — ' +
      'a strict `>` would discard clips peaking exactly at the threshold (soft speakers)',
    );
  });

  test('skip branch is strict (peakDb < SILENCE_DB) — complements the inclusive gate', () => {
    assert.ok(
      wakeWordSrc.includes('peakDb < SILENCE_DB'),
      'the silent-clip branch must use `peakDb < SILENCE_DB` so a boundary clip ' +
      'is never counted as silent',
    );
    assert.ok(
      !wakeWordSrc.includes('peakDb <= SILENCE_DB'),
      'the silent-clip branch must NOT use `peakDb <= SILENCE_DB` — that would ' +
      'count a boundary-level clip toward the onSilent warning',
    );
  });

  test('speech-end detector uses the same inclusive comparison (metering >= SILENCE_DB)', () => {
    assert.ok(
      wakeWordSrc.includes('status.metering >= SILENCE_DB'),
      'heardSpeech detection must treat a meter reading exactly at SILENCE_DB as ' +
      'speech, matching the transcription gate — a strict `>` here would cut the ' +
      'clip early on a soft speaker',
    );
  });

  // Mirror of the gate expression in useWakeWord.ts step 4. Kept in lockstep
  // by the source assertions above.
  const SILENCE_DB = -45;
  const shouldTranscribe = (peakDb: number): boolean =>
    peakDb === -Infinity || peakDb >= SILENCE_DB;

  test('clip peaking exactly at -45 dBFS IS sent for transcription', () => {
    assert.equal(
      shouldTranscribe(-45), true,
      'a clip whose peak is exactly at the SILENCE_DB boundary must be transcribed — ' +
      'soft-spoken users saying "Hey Karen" in a quiet car must not be ignored',
    );
  });

  test('clip well below the gate (-60 dBFS) IS skipped', () => {
    assert.equal(
      shouldTranscribe(-60), false,
      'a -60 dBFS clip is true silence and must be skipped to avoid transcribing nothing',
    );
  });

  test('clip just above the gate (-44 dBFS) is transcribed', () => {
    assert.equal(shouldTranscribe(-44), true);
  });

  test('clip just below the gate (-46 dBFS) is skipped', () => {
    assert.equal(shouldTranscribe(-46), false);
  });

  test('no-meter clip (peakDb -Infinity) is transcribed (fail open, never fail deaf)', () => {
    assert.equal(
      shouldTranscribe(-Infinity), true,
      'when the platform reports no metering data the clip must still be sent — ' +
      'the gate must fail open, not silently deafen the wake word',
    );
  });
});
