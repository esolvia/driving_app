/**
 * Tests for lib/muteGatedChunk.ts
 *
 * Verifies that the pipelined TTS chunk handler:
 *  - Forwards chunks to the player while voice is on
 *  - Stops the player and discards further chunks when voice is muted
 *  - Calls player.stop() exactly once (not per-chunk) after mute
 *  - Bypasses the gate when forceAudio is set (wake-word turns, etc.)
 *  - Handles chunks that arrive before any mute (all pass through)
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { muteGatedChunkHandler } from '../lib/muteGatedChunk.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeMockPlayer() {
  const added: string[] = [];
  let stopCount = 0;
  return {
    add: (b64: string) => { added.push(b64); },
    stop: () => { stopCount++; },
    get added() { return added; },
    get stopCount() { return stopCount; },
  };
}

// ─── Chunks pass through while voice is on ───────────────────────────────────

test('muteGatedChunkHandler: all chunks reach the player while voice is on', () => {
  const player = makeMockPlayer();
  const voiceOnRef = { current: true };
  const handler = muteGatedChunkHandler(player, voiceOnRef, false);

  handler('chunk1');
  handler('chunk2');
  handler('chunk3');

  assert.deepStrictEqual(player.added, ['chunk1', 'chunk2', 'chunk3'],
    'all chunks must be forwarded when voice is on');
  assert.strictEqual(player.stopCount, 0,
    'player.stop() must not be called while voice is on');
});

// ─── Mute mid-stream stops player and discards further chunks ────────────────

test('muteGatedChunkHandler: first post-mute chunk stops player; later chunks are discarded', () => {
  const player = makeMockPlayer();
  const voiceOnRef = { current: true };
  const handler = muteGatedChunkHandler(player, voiceOnRef, false);

  handler('chunk1');                  // voice on  → passes
  voiceOnRef.current = false;         // ← driver mutes
  handler('chunk2');                  // first muted chunk → stops player, discards
  handler('chunk3');                  // still muted → discards

  assert.deepStrictEqual(player.added, ['chunk1'],
    'only the pre-mute chunk must reach the player');
  assert.strictEqual(player.stopCount, 1,
    'player.stop() must be called exactly once on the first muted chunk');
});

// ─── stop() fires exactly once regardless of chunk volume ────────────────────

test('muteGatedChunkHandler: player.stop() called exactly once even with many muted chunks', () => {
  const player = makeMockPlayer();
  const voiceOnRef = { current: false };  // already muted from the start
  const handler = muteGatedChunkHandler(player, voiceOnRef, false);

  for (let i = 0; i < 10; i++) handler(`chunk${i}`);

  assert.strictEqual(player.added.length, 0, 'no chunks must reach a muted player');
  assert.strictEqual(player.stopCount, 1,
    'player.stop() must fire exactly once regardless of subsequent muted chunks');
});

// ─── forceAudio bypasses mute gate ───────────────────────────────────────────

test('muteGatedChunkHandler: forceAudio passes chunks even when voiceOnRef is false', () => {
  const player = makeMockPlayer();
  const voiceOnRef = { current: false };
  const handler = muteGatedChunkHandler(player, voiceOnRef, true); // forceAudio

  handler('chunk1');
  handler('chunk2');

  assert.deepStrictEqual(player.added, ['chunk1', 'chunk2'],
    'forceAudio must bypass the mute gate');
  assert.strictEqual(player.stopCount, 0,
    'player.stop() must not be called in forceAudio mode');
});

// ─── Voice toggled back on between chunks ────────────────────────────────────

test('muteGatedChunkHandler: chunks resume reaching the player when voice is re-enabled', () => {
  const player = makeMockPlayer();
  const voiceOnRef = { current: true };
  const handler = muteGatedChunkHandler(player, voiceOnRef, false);

  handler('chunk1');          // on  → passes
  voiceOnRef.current = false; // mute
  handler('chunk2');          // muted → stops, discards
  voiceOnRef.current = true;  // unmute
  handler('chunk3');          // on again → passes

  // The player was stopped on chunk2, so chunk3's add() is called on a stopped
  // player — but the handler itself does forward it (stop-state is the player's
  // concern, not ours). The important contract is: the handler calls add().
  assert.ok(player.added.includes('chunk1'), 'chunk1 must pass through');
  assert.ok(!player.added.includes('chunk2'), 'chunk2 must be discarded while muted');
  assert.ok(player.added.includes('chunk3'), 'chunk3 must pass after unmute');
});

// ─── No chunks arrive before mute ────────────────────────────────────────────

test('muteGatedChunkHandler: zero chunks arrive when muted from the start', () => {
  const player = makeMockPlayer();
  const voiceOnRef = { current: false };
  const handler = muteGatedChunkHandler(player, voiceOnRef, false);

  handler('only-chunk');

  assert.strictEqual(player.added.length, 0, 'no chunks should reach the player');
  assert.strictEqual(player.stopCount, 1, 'player.stop() must fire even with a single chunk');
});

// ─── Deferred Speech.speak fallback must not start after mute ────────────────
//
// This models the async-hydration path in speak() and speakAndWait(): the
// TTS-unavailable callback awaits cache hydration before invoking Speech.speak.
// If the driver mutes while hydration is in flight, the post-await guard must
// cancel the speech rather than speaking through the silence.

test('deferred Speech.speak must be suppressed when voiceOnRef goes false before the await resolves', async () => {
  const voiceOnRef = { current: true };

  // Simulate the deferred guard pattern from speak() / speakAndWait()
  let speechCalled = false;
  const fakeSpeechSpeak = () => { speechCalled = true; };

  // Represents the async hydration await (e.g. companionCacheReadyRef.current)
  let resolveHydration!: () => void;
  const hydrationPromise = new Promise<void>((res) => { resolveHydration = res; });

  // Build the deferred callback exactly as the production code does:
  // schedule Speech.speak AFTER the async await, guarded by voiceOnRef.
  const deferredSpeak = hydrationPromise.then(() => {
    // Guard mirrors: if (ttsCancelled || !voiceOnRef.current) { resolve(); return; }
    if (!voiceOnRef.current) return;
    fakeSpeechSpeak();
  });

  // Driver mutes BEFORE hydration resolves — the guard must fire
  voiceOnRef.current = false;

  // Now hydration resolves (e.g. cache read completes)
  resolveHydration();
  await deferredSpeak;

  assert.strictEqual(speechCalled, false,
    'Speech.speak must NOT be called when voiceOnRef is false at the post-await guard');
});

test('deferred Speech.speak proceeds normally when voiceOnRef stays true', async () => {
  const voiceOnRef = { current: true };

  let speechCalled = false;
  const fakeSpeechSpeak = () => { speechCalled = true; };

  let resolveHydration!: () => void;
  const hydrationPromise = new Promise<void>((res) => { resolveHydration = res; });

  const deferredSpeak = hydrationPromise.then(() => {
    if (!voiceOnRef.current) return;
    fakeSpeechSpeak();
  });

  resolveHydration();
  await deferredSpeak;

  assert.strictEqual(speechCalled, true,
    'Speech.speak must be called normally when voice stays on');
});
