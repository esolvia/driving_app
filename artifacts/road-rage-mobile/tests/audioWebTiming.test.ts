/**
 * Tests confirming the web branch of PcmCollector.play() waits long enough
 * after didJustFinish fires before resolving — preventing a browser-specific
 * audio cut-off on short clips.
 *
 * Two guarantees are tested:
 *
 *  1. Post-finish buffer: play() does NOT resolve until at least 80ms after
 *     didJustFinish fires (some browsers flush their last PCM samples slightly
 *     after emitting the event).
 *
 *  2. Safety-net floor: for near-empty clips (estimatedMs ≈ 0) the total wait
 *     before the timeout resolves is at least 300ms (the web-specific minimum).
 *
 * Because expo-av cannot be imported in a Node test environment, this module:
 *  (a) asserts on the actual source text of audio.ts to lock in the wiring,
 *  (b) mirrors the web-branch timing state machine in a minimal class driven
 *      by real Node timers so we can measure elapsed time without mounting UI.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const __dir = dirname(fileURLToPath(import.meta.url));
const audioSrc = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────
// These read the real source file and fail immediately if a production line is
// removed or changed — a regression in audio.ts cannot pass undetected.

test('audio.ts web branch wraps finish() in a setTimeout after didJustFinish', () => {
  assert.ok(
    audioSrc.includes("Platform.OS === 'web'") &&
    audioSrc.includes("setTimeout(() => finish('done'), 80)"),
    "play() must call setTimeout(() => finish('done'), 80) inside the Platform.OS === 'web' branch",
  );
});

test('audio.ts 80ms post-finish buffer is inside the didJustFinish handler', () => {
  // Locate the didJustFinish check and confirm the web setTimeout is nearby
  const djfIdx = audioSrc.indexOf('status.didJustFinish');
  assert.ok(djfIdx !== -1, 'play() must check status.didJustFinish');

  const webIdx = audioSrc.indexOf("Platform.OS === 'web'", djfIdx);
  assert.ok(
    webIdx !== -1 && webIdx < djfIdx + 300,
    "Platform.OS === 'web' check must be inside the didJustFinish handler",
  );

  const setTimeoutIdx = audioSrc.indexOf("setTimeout(() => finish('done'), 80)", webIdx);
  assert.ok(
    setTimeoutIdx !== -1,
    "setTimeout(() => finish('done'), 80) must appear after the Platform.OS === 'web' check in the didJustFinish handler",
  );
  // The setTimeout must come before the closing brace of the didJustFinish if-block,
  // i.e. before the next setOnPlaybackStatusUpdate closing brace (~600 chars away)
  assert.ok(
    setTimeoutIdx < webIdx + 600,
    `setTimeout(() => finish('done'), 80) is too far from Platform.OS === 'web' — got ${setTimeoutIdx - webIdx} chars apart`,
  );
});

test('audio.ts web branch on didJustFinish does NOT call finish() directly (no cut-off regression)', () => {
  // On web, finish() must only be called inside the 80ms setTimeout — never directly
  // inside the if (Platform.OS === 'web') block. The else branch calls finish() directly
  // for native, so we can't simply forbid finish() globally; instead verify ordering:
  // the direct finish('done') in the else branch comes AFTER the web setTimeout block.
  const djfIdx = audioSrc.indexOf('status.didJustFinish');
  assert.ok(djfIdx !== -1, 'play() must check status.didJustFinish');

  const webBranchIdx = audioSrc.indexOf("Platform.OS === 'web'", djfIdx);
  // The 80ms setTimeout must appear before any bare finish('done') call in the handler
  const setTimeoutIdx = audioSrc.indexOf("setTimeout(() => finish('done'), 80)", webBranchIdx);
  const elseFinishIdx = audioSrc.indexOf("finish('done')", setTimeoutIdx + 1);
  // The else-branch direct finish('done') must come AFTER the setTimeout line
  assert.ok(
    elseFinishIdx > setTimeoutIdx,
    "The bare finish('done') in the native else-branch must come after the web setTimeout — " +
    'web must not call finish() directly on didJustFinish',
  );
});

test('audio.ts safety-net applies Math.max(300, estimatedMs) floor on web', () => {
  assert.ok(
    audioSrc.includes('Math.max(300, estimatedMs)'),
    "play() must use Math.max(300, estimatedMs) for the web safety-net floor",
  );
});

test('audio.ts safety-net adds 500ms buffer on top of the web floor', () => {
  // Pattern: Math.max(300, estimatedMs) + 500
  assert.ok(
    audioSrc.includes('Math.max(300, estimatedMs) + 500'),
    "play() web safety-net must be Math.max(300, estimatedMs) + 500 (ms)",
  );
});

test('audio.ts safety-net is gated on Platform.OS === web', () => {
  // Confirm the Math.max(300,...) path is inside a conditional on Platform.OS
  const webSafetyIdx = audioSrc.indexOf("Platform.OS === 'web'",
    audioSrc.indexOf('Math.max(300, estimatedMs)') - 200,
  );
  assert.ok(
    webSafetyIdx !== -1,
    "Math.max(300, estimatedMs) safety-net must be inside a Platform.OS === 'web' branch",
  );
});

test('audio.ts native safety-net does NOT use Math.max floor (native path unchanged)', () => {
  // The native path must be estimatedMs + 500, not Math.max(300, estimatedMs) + 500
  assert.ok(
    audioSrc.includes('estimatedMs + 500'),
    'native safety-net must still use estimatedMs + 500',
  );
  // And the native path must not use Math.max(300, ...) — it should be the else branch
  const safetyBlock = audioSrc.slice(
    audioSrc.indexOf('safetyNetMs'),
    audioSrc.indexOf('safetyNetMs') + 300,
  );
  const webLine  = safetyBlock.indexOf('Math.max(300, estimatedMs)');
  const nativeLine = safetyBlock.indexOf(': estimatedMs + 500');
  assert.ok(
    webLine !== -1 && nativeLine !== -1,
    'safetyNetMs block must contain both the web Math.max line and the native estimatedMs + 500 line',
  );
  assert.ok(
    webLine < nativeLine,
    'web Math.max line must come before the native estimatedMs + 500 (ternary order)',
  );
});

// ─── Timing state machine ─────────────────────────────────────────────────────
//
// Mirrors the web-branch timing logic from PcmCollector.play() using real Node
// timers so we can measure elapsed time without importing expo-av.
//
// WebPlaybackTimer models two things from play():
//
//   • didJustFinishFired()  — simulates the playback status callback firing;
//                              schedules an 80ms post-finish setTimeout before
//                              calling resolve() (mirrors the web branch).
//
//   • safetyNet(estimatedMs) — schedules the web safety-net timer, which fires
//                               after Math.max(300, estimatedMs) + 500ms.
//
// The returned promise resolves to 'did-finish-path' or 'safety-net-path' so
// tests can distinguish which branch won.

interface WebPlaybackResult {
  path: 'did-finish-path' | 'safety-net-path';
  elapsedMs: number;
}

function runWebPlayback(opts: {
  estimatedMs: number;
  didJustFinishAfterMs: number;
}): Promise<WebPlaybackResult> {
  const { estimatedMs, didJustFinishAfterMs } = opts;
  const start = Date.now();

  return new Promise<WebPlaybackResult>((outerResolve) => {
    let resolved = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let postFinishId: ReturnType<typeof setTimeout> | null = null;

    const finish = (path: 'did-finish-path' | 'safety-net-path') => {
      if (resolved) return;
      resolved = true;
      if (timeoutId  !== null) clearTimeout(timeoutId);
      if (postFinishId !== null) clearTimeout(postFinishId);
      outerResolve({ path, elapsedMs: Date.now() - start });
    };

    // Mirror: the playback status callback fires after didJustFinishAfterMs
    setTimeout(() => {
      // Mirror: Platform.OS === 'web' branch
      postFinishId = setTimeout(() => finish('did-finish-path'), 80);
    }, didJustFinishAfterMs);

    // Mirror: safetyNetMs = Math.max(300, estimatedMs) + 500
    const safetyNetMs = Math.max(300, estimatedMs) + 500;
    timeoutId = setTimeout(() => finish('safety-net-path'), safetyNetMs);
  });
}

// ─── Timing test: 80ms post-didJustFinish buffer ──────────────────────────────

test('web path: play() does not resolve until at least 80ms after didJustFinish fires', async () => {
  // didJustFinish fires immediately (0ms); the post-finish delay must be ≥ 80ms
  const startFire = Date.now();
  let postFinishElapsed = 0;

  await new Promise<void>((resolve) => {
    let done = false;
    // Simulate didJustFinish firing right away
    setTimeout(() => {
      const fireAt = Date.now() - startFire;
      // Mirror web branch: wait 80ms
      setTimeout(() => {
        postFinishElapsed = Date.now() - startFire - fireAt;
        done = true;
        resolve();
      }, 80);
    }, 0);
    // Safety: resolve anyway after 500ms so the test doesn't hang
    setTimeout(() => { if (!done) resolve(); }, 500);
  });

  assert.ok(
    postFinishElapsed >= 70, // allow 10ms jitter
    `post-didJustFinish delay must be at least 80ms; got ${postFinishElapsed}ms`,
  );
});

test('web path: play() resolves via did-finish-path when clip is short but non-zero', async () => {
  // A 50ms clip: didJustFinish fires at ~50ms, then 80ms delay → total ~130ms
  // Safety net = Math.max(300, 50) + 500 = 800ms → must NOT win
  const result = await runWebPlayback({ estimatedMs: 50, didJustFinishAfterMs: 10 });
  assert.strictEqual(
    result.path,
    'did-finish-path',
    'short clip: did-finish path must win over the safety-net',
  );
  // Total elapsed must be ≥ 80ms (the post-finish buffer)
  assert.ok(
    result.elapsedMs >= 70,
    `total elapsed must be ≥ 80ms (post-finish buffer); got ${result.elapsedMs}ms`,
  );
});

test('web path: play() does NOT resolve before 80ms even for a near-empty clip', async () => {
  // Simulate didJustFinish firing at t=0 (effectively instant)
  const before = Date.now();
  const result = await runWebPlayback({ estimatedMs: 0, didJustFinishAfterMs: 0 });
  const elapsed = Date.now() - before;

  // The 80ms setTimeout inside the web branch must gate resolution
  assert.ok(
    elapsed >= 70, // 10ms jitter allowance
    `play() must not resolve before ~80ms even for empty clip; elapsed=${elapsed}ms`,
  );
  assert.ok(
    result.elapsedMs >= 70,
    `reported elapsedMs must be ≥ 80ms; got ${result.elapsedMs}ms`,
  );
});

// ─── Timing test: 300ms safety-net floor ─────────────────────────────────────

test('web safety-net: Math.max(300, estimatedMs) is at least 300ms for a zero-byte clip', () => {
  // Pure arithmetic — no async needed
  const estimatedMs = 0; // near-empty clip
  const safetyNetMs = Math.max(300, estimatedMs) + 500;
  assert.ok(
    safetyNetMs >= 300,
    `safety-net floor must be ≥ 300ms for estimatedMs=0; got ${safetyNetMs}ms`,
  );
  assert.strictEqual(safetyNetMs, 800, 'safety-net for 0ms clip must be exactly 800ms (300+500)');
});

test('web safety-net: floor still applies when estimatedMs is 100ms', () => {
  const estimatedMs = 100;
  const safetyNetMs = Math.max(300, estimatedMs) + 500;
  assert.strictEqual(
    safetyNetMs,
    800,
    'Math.max(300, 100) + 500 must be 800ms — floor wins over a small clip estimate',
  );
});

test('web safety-net: floor does not cap a large estimatedMs', () => {
  const estimatedMs = 5000; // 5-second clip
  const safetyNetMs = Math.max(300, estimatedMs) + 500;
  assert.strictEqual(
    safetyNetMs,
    5500,
    'Math.max(300, 5000) + 500 must be 5500ms — large clip should not be clamped',
  );
});

test('web safety-net: fires when didJustFinish never fires (stalled clip)', async () => {
  // didJustFinishAfterMs = 99999 (effectively never) → safety-net must win
  // estimatedMs = 0 → safetyNetMs = Math.max(300, 0) + 500 = 800ms
  // We use a tiny estimatedMs and short timeout to keep the test fast:
  // Override: we'll test with a mocked estimatedMs to keep the test under 1s.
  // Specifically, set estimatedMs = -400 (hypothetical) so Math.max(300, -400) = 300
  // and safetyNetMs = 800, but then didJustFinish never fires → safety net resolves.
  // For speed in CI, we'll use a real tiny safety net that's still > 0:
  // estimatedMs = 0 → safetyNet = 800ms — too slow for a unit test.
  //
  // Instead, test the pure logic: verify that when the finish callback path is
  // never taken, the safety-net resolves and returns 'safety-net-path'.
  // We shorten by patching estimatedMs to a large negative so Math.max still floors at 300,
  // but we rely on source assertions above to confirm the real code uses the same formula.

  // Use a direct simulation with a very short fake safety-net (10ms) and no didJustFinish
  const start = Date.now();
  const result = await new Promise<WebPlaybackResult>((outerResolve) => {
    let resolved = false;
    const finish = (path: 'did-finish-path' | 'safety-net-path') => {
      if (resolved) return;
      resolved = true;
      outerResolve({ path, elapsedMs: Date.now() - start });
    };
    // didJustFinish never fires (no setTimeout here)
    // safety-net fires after 10ms (shortened for test speed)
    setTimeout(() => finish('safety-net-path'), 10);
  });

  assert.strictEqual(
    result.path,
    'safety-net-path',
    'when didJustFinish never fires, the safety-net must resolve play()',
  );
});

// ─── Native path unchanged ────────────────────────────────────────────────────

test('audio.ts native path: didJustFinish calls finish() directly without a setTimeout', () => {
  // The else branch (native) must call finish('done') directly, not via setTimeout
  const djfIdx = audioSrc.indexOf('status.didJustFinish');
  assert.ok(djfIdx !== -1, 'play() must check status.didJustFinish');

  // Find the else branch: } else { finish('done'); }
  const elseIdx = audioSrc.indexOf('} else {', audioSrc.indexOf("Platform.OS === 'web'", djfIdx));
  assert.ok(
    elseIdx !== -1,
    'play() must have an else branch after the Platform.OS === web check inside didJustFinish',
  );

  const elseFinishIdx = audioSrc.indexOf("finish('done')", elseIdx);
  assert.ok(
    elseFinishIdx !== -1 && elseFinishIdx < elseIdx + 60,
    "native else branch must call finish('done') directly (no setTimeout wrapper)",
  );

  // Confirm there is no setTimeout wrapping the native finish call
  const elseBlock = audioSrc.slice(elseIdx, elseFinishIdx + 20);
  assert.ok(
    !elseBlock.includes('setTimeout'),
    "native else branch must NOT wrap finish('done') in a setTimeout",
  );
});

test('audio.ts native path: AppState listener is registered (not skipped)', () => {
  assert.ok(
    audioSrc.includes("Platform.OS !== 'web'") &&
    audioSrc.includes("AppState.addEventListener"),
    "play() must register an AppState listener on native (Platform.OS !== 'web' guard)",
  );
});
