/**
 * Tests for the RagingModal rant flow helpers.
 *
 * Imports pure functions from lib/rantHelpers, which RagingModal.tsx imports
 * directly for transcript normalisation and SSE parsing. Any regression in
 * those helpers will break both this suite and the production modal.
 *
 * Covers:
 *  - normalizeRantTranscript: non-empty transcript passes through unchanged
 *  - normalizeRantTranscript: empty / whitespace transcript substitutes the fallback
 *  - parseRantSsePart: valid audio chunk parses correctly
 *  - parseRantSsePart: done sentinel parses correctly
 *  - parseRantSsePart: error sentinel parses correctly
 *  - parseRantSsePart: malformed JSON returns null (modal skips safely)
 *  - parseRantSsePart: non-data line returns null
 *  - splitSseBuffer: correctly splits on double-newline and preserves remainder
 *  - collectRantChunks: audio chunks are accumulated; done stops collection
 *  - collectRantChunks: error flag stops collection without accumulating further
 *  - collectRantChunks: unknown message types are silently ignored
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EMPTY_RANT_FALLBACK,
  normalizeRantTranscript,
  parseRantSsePart,
  splitSseBuffer,
  collectRantChunks,
  finaliseRant,
  createRantGate,
} from '../lib/rantHelpers.js';

// ---------------------------------------------------------------------------
// normalizeRantTranscript — fallback behaviour
// ---------------------------------------------------------------------------

test('non-empty transcript is returned unchanged', () => {
  const raw = 'Some clown merged right into me on the 405';
  assert.strictEqual(normalizeRantTranscript(raw), raw);
});

test('empty string returns the fallback phrase', () => {
  assert.strictEqual(normalizeRantTranscript(''), EMPTY_RANT_FALLBACK);
});

test('whitespace-only string returns the fallback phrase', () => {
  assert.strictEqual(normalizeRantTranscript('   '), EMPTY_RANT_FALLBACK);
});

test('tab-only string returns the fallback phrase', () => {
  assert.strictEqual(normalizeRantTranscript('\t'), EMPTY_RANT_FALLBACK);
});

test('newline-only string returns the fallback phrase', () => {
  assert.strictEqual(normalizeRantTranscript('\n'), EMPTY_RANT_FALLBACK);
});

test('transcript with leading/trailing whitespace is returned as-is (not trimmed to fallback)', () => {
  const raw = '  they ran a stop sign  ';
  assert.strictEqual(normalizeRantTranscript(raw), raw);
});

test('EMPTY_RANT_FALLBACK is a non-empty meaningful string', () => {
  assert.ok(EMPTY_RANT_FALLBACK.length > 0, 'fallback must not be empty');
  assert.ok(EMPTY_RANT_FALLBACK.trim() === EMPTY_RANT_FALLBACK, 'fallback must not have leading/trailing whitespace');
});

// ---------------------------------------------------------------------------
// parseRantSsePart — SSE message parsing
// ---------------------------------------------------------------------------

test('audio chunk parses correctly', () => {
  const part = 'data: {"type":"audio","data":"AAEC"}';
  const msg = parseRantSsePart(part);
  assert.ok(msg !== null, 'should parse a valid audio chunk');
  assert.strictEqual(msg!.type, 'audio');
  assert.strictEqual(msg!.data, 'AAEC');
  assert.strictEqual(msg!.done, undefined);
});

test('done sentinel parses correctly', () => {
  const part = 'data: {"done":true}';
  const msg = parseRantSsePart(part);
  assert.ok(msg !== null);
  assert.strictEqual(msg!.done, true);
  assert.strictEqual(msg!.type, undefined);
});

test('error sentinel parses correctly', () => {
  const part = 'data: {"error":true,"done":true}';
  const msg = parseRantSsePart(part);
  assert.ok(msg !== null);
  assert.strictEqual(msg!.error, true);
  assert.strictEqual(msg!.done, true);
});

test('malformed JSON returns null — modal skips it safely', () => {
  const msg = parseRantSsePart('data: {broken json');
  assert.strictEqual(msg, null);
});

test('non-data line returns null', () => {
  assert.strictEqual(parseRantSsePart('event: ping'), null);
  assert.strictEqual(parseRantSsePart(': comment'), null);
  assert.strictEqual(parseRantSsePart(''), null);
});

test('data prefix must be followed by a space to be recognised', () => {
  // "data:" without the space is not a valid SSE data line per spec
  assert.strictEqual(parseRantSsePart('data:{"type":"audio"}'), null);
});

// ---------------------------------------------------------------------------
// splitSseBuffer — buffer splitting
// ---------------------------------------------------------------------------

test('splits two complete SSE messages and leaves empty remainder', () => {
  const buf = 'data: {"type":"audio","data":"AA"}\n\ndata: {"done":true}\n\n';
  const { parts, remainder } = splitSseBuffer(buf);
  assert.strictEqual(parts.length, 2);
  assert.strictEqual(parts[0], 'data: {"type":"audio","data":"AA"}');
  assert.strictEqual(parts[1], 'data: {"done":true}');
  assert.strictEqual(remainder, '');
});

test('partial last chunk is preserved as remainder', () => {
  const buf = 'data: {"type":"audio","data":"AA"}\n\ndata: {"type":"au';
  const { parts, remainder } = splitSseBuffer(buf);
  assert.strictEqual(parts.length, 1);
  assert.strictEqual(parts[0], 'data: {"type":"audio","data":"AA"}');
  assert.strictEqual(remainder, 'data: {"type":"au');
});

test('empty buffer returns no parts and empty remainder', () => {
  const { parts, remainder } = splitSseBuffer('');
  assert.strictEqual(parts.length, 0);
  assert.strictEqual(remainder, '');
});

test('single incomplete chunk returns no parts and the whole buffer as remainder', () => {
  const buf = 'data: {"type":"aud';
  const { parts, remainder } = splitSseBuffer(buf);
  assert.strictEqual(parts.length, 0);
  assert.strictEqual(remainder, buf);
});

// ---------------------------------------------------------------------------
// collectRantChunks — stream accumulation logic
// ---------------------------------------------------------------------------

test('audio chunks are accumulated from the stream', () => {
  const parts = [
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"type":"audio","data":"BACD"}',
    'data: {"done":true}',
  ];
  const { audioChunks, done, error } = collectRantChunks(parts);
  assert.deepStrictEqual(audioChunks, ['AAEC', 'BACD']);
  assert.strictEqual(done, true);
  assert.strictEqual(error, false);
});

test('done sentinel stops collection — no chunks after it', () => {
  const parts = [
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"done":true}',
    'data: {"type":"audio","data":"SHOULDNOTAPPEAR"}',
  ];
  const { audioChunks, done } = collectRantChunks(parts);
  assert.strictEqual(audioChunks.length, 1);
  assert.strictEqual(done, true);
});

test('error sentinel stops collection and sets error flag', () => {
  const parts = [
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"error":true,"done":true}',
    'data: {"type":"audio","data":"SHOULDNOTAPPEAR"}',
  ];
  const { audioChunks, error, done } = collectRantChunks(parts);
  assert.strictEqual(audioChunks.length, 1);
  assert.strictEqual(error, true);
  assert.strictEqual(done, false, 'error sentinel: done flag should remain false');
});

test('unknown message types are silently ignored', () => {
  const parts = [
    'data: {"type":"transcript","data":"blah blah"}',
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"done":true}',
  ];
  const { audioChunks } = collectRantChunks(parts);
  // only the 'audio' type chunk should be collected
  assert.deepStrictEqual(audioChunks, ['AAEC']);
});

test('malformed SSE lines are silently skipped', () => {
  const parts = [
    '{broken json}',
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"done":true}',
  ];
  const { audioChunks, done } = collectRantChunks(parts);
  assert.deepStrictEqual(audioChunks, ['AAEC']);
  assert.strictEqual(done, true);
});

test('empty stream returns empty chunks and no done/error flags', () => {
  const { audioChunks, done, error } = collectRantChunks([]);
  assert.deepStrictEqual(audioChunks, []);
  assert.strictEqual(done, false);
  assert.strictEqual(error, false);
});

test('stream with only a done sentinel returns no audio chunks', () => {
  const parts = ['data: {"done":true}'];
  const { audioChunks, done } = collectRantChunks(parts);
  assert.deepStrictEqual(audioChunks, []);
  assert.strictEqual(done, true);
});

test('tts_unavailable sets ttsUnavailable flag and stops collection as done', () => {
  const parts = [
    'data: {"type":"tts_unavailable"}',
    'data: {"done":true}',
  ];
  const { audioChunks, done, error, ttsUnavailable } = collectRantChunks(parts);
  assert.deepStrictEqual(audioChunks, [], 'no audio chunks collected when TTS unavailable');
  assert.strictEqual(ttsUnavailable, true, 'ttsUnavailable flag must be set');
  assert.strictEqual(done, true, 'stream treated as done (not an error)');
  assert.strictEqual(error, false, 'error flag must remain false for tts_unavailable');
});

test('tts_unavailable after partial audio discards nothing — chunks before it are kept', () => {
  // The server emits audio chunks before realising both providers failed (edge case).
  // Any chunks already received should still be honoured.
  const parts = [
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"type":"tts_unavailable"}',
    'data: {"done":true}',
  ];
  const { audioChunks, ttsUnavailable, done } = collectRantChunks(parts);
  assert.deepStrictEqual(audioChunks, ['AAEC'], 'audio received before the sentinel is kept');
  assert.strictEqual(ttsUnavailable, true);
  assert.strictEqual(done, true);
});

test('tts_unavailable defaults to false when not present', () => {
  const parts = [
    'data: {"type":"audio","data":"AAEC"}',
    'data: {"done":true}',
  ];
  const { ttsUnavailable } = collectRantChunks(parts);
  assert.strictEqual(ttsUnavailable, false, 'ttsUnavailable must be false on a normal stream');
});

// ---------------------------------------------------------------------------
// finaliseRant — play-then-close ordering guarantee
// ---------------------------------------------------------------------------

test('onClose is not called until collector.play() resolves', async () => {
  let playResolve!: () => void;
  const playPromise = new Promise<void>((res) => { playResolve = res; });

  const events: string[] = [];

  const collector = {
    play: async () => {
      events.push('play:start');
      await playPromise;
      events.push('play:end');
    },
  };

  const onClose = () => { events.push('close'); };

  const flowPromise = finaliseRant(collector, onClose, () => true);

  // play has started but not yet resolved — close must not have fired
  assert.deepStrictEqual(events, ['play:start'], 'onClose must not fire before play resolves');

  playResolve();
  await flowPromise;

  assert.deepStrictEqual(events, ['play:start', 'play:end', 'close'],
    'onClose must fire immediately after play resolves, in that order');
});

test('if collector.play() throws, finaliseRant re-throws and onClose is never called', async () => {
  let closeCalled = false;

  const collector = {
    play: async () => { throw new Error('audio hardware exploded'); },
  };

  const onClose = () => { closeCalled = true; };

  await assert.rejects(
    () => finaliseRant(collector, onClose, () => true),
    /audio hardware exploded/,
    'finaliseRant must propagate the error so the caller can set the error state',
  );

  assert.strictEqual(closeCalled, false, 'onClose must not be called when play throws');
});

test('onClose is NOT called when component unmounts while play() is still in flight', async () => {
  let playResolve!: () => void;
  const playPromise = new Promise<void>((res) => { playResolve = res; });

  let closeCalled = false;

  const collector = {
    play: async () => {
      await playPromise;
    },
  };

  const onClose = () => { closeCalled = true; };

  // isMounted starts true while play is in flight, then flips to false (simulating unmount)
  let mounted = true;
  const isMounted = () => mounted;

  const flowPromise = finaliseRant(collector, onClose, isMounted);

  // Simulate the component unmounting while play() is still pending
  mounted = false;

  // Now let play() resolve
  playResolve();
  await flowPromise;

  assert.strictEqual(closeCalled, false,
    'onClose must be suppressed when isMounted() returns false after play resolves');
});

test('play() rejects AND component is unmounted — onClose stays silent, error is still re-thrown', async () => {
  let closeCalled = false;

  const collector = {
    play: async () => { throw new Error('audio exploded while unmounted'); },
  };

  const onClose = () => { closeCalled = true; };

  // Component is already unmounted when play() rejects
  const isMounted = () => false;

  await assert.rejects(
    () => finaliseRant(collector, onClose, isMounted),
    /audio exploded while unmounted/,
    'finaliseRant must re-throw even when isMounted() is false, so callers can set error state',
  );

  assert.strictEqual(closeCalled, false,
    'onClose must not be called when play throws and the component is already unmounted');
});

// ---------------------------------------------------------------------------
// finaliseRant — try/finally refactor guard
//
// WHY THIS TEST EXISTS
// --------------------
// The current implementation is a simple await + isMounted guard:
//
//   await collector.play();
//   if (isMounted()) onClose();
//
// A tempting future refactor might introduce a try/finally block to guarantee
// cleanup, e.g.:
//
//   try {
//     await collector.play();
//     if (isMounted()) onClose();   // ← intended path
//   } finally {
//     onClose();                    // ← BUG: fires even when play() throws
//   }
//
// or the subtler variant where isMounted() is checked in the finally clause:
//
//   try {
//     await collector.play();
//   } finally {
//     if (isMounted()) onClose();   // ← BUG: fires on throw when mounted
//   }
//
// Both variants call onClose even when play() has thrown, which closes a modal
// that the caller is already transitioning to an error state — racing with React
// state updates and producing phantom "success" side-effects.
//
// This test pins the correct contract: when play() throws AND the component is
// still mounted (the "dangerous" case that a finally clause would mishandle),
// onClose must remain silent and the error must propagate.
// ---------------------------------------------------------------------------

test('try/finally guard: play() throws while mounted — onClose must be suppressed, error propagates', async () => {
  // Arrange: component is still mounted when play() rejects.
  // A naive try/finally that calls onClose in the finally clause would
  // incorrectly invoke onClose here because isMounted() returns true.
  let closeCalled = false;
  const closeCallCount = { n: 0 };

  const collector = {
    play: async () => { throw new Error('play exploded'); },
  };

  const onClose = () => {
    closeCalled = true;
    closeCallCount.n += 1;
  };

  // isMounted is TRUE — the component has NOT unmounted.
  // This is the case a try/finally finally-clause would mishandle:
  // it would see isMounted()===true and call onClose despite the error.
  const isMounted = () => true;

  await assert.rejects(
    () => finaliseRant(collector, onClose, isMounted),
    /play exploded/,
    'finaliseRant must propagate the play() rejection so the caller can display an error state',
  );

  assert.strictEqual(closeCalled, false,
    'onClose must NOT be called when play() throws — a try/finally that calls ' +
    'onClose in the finally clause would violate this and close a modal that is ' +
    'mid-transition to an error state');

  assert.strictEqual(closeCallCount.n, 0,
    'onClose call count must be zero — confirms no finally-path called it even once');
});

// finaliseRant — retry path: error state must not bleed into a second call
//
// WHY THIS SECTION EXISTS
// -----------------------
// RagingModal's error state is owned entirely by the caller (the modal's
// `stage` state). When play() throws, the catch block sets stage='error'.
// The driver can then tap "TRY AGAIN" which resets stage to 'idle', allowing
// a fresh recording and a new processRecording run that calls finaliseRant
// again with a new PcmCollector.
//
// Because finaliseRant is stateless — no module-level variable survives
// between calls — a second call must succeed on its own merits. These tests
// confirm:
//  1. A first failed call throws and never touches onClose.
//  2. A second call (simulating the retry after TRY AGAIN) succeeds and
//     calls onClose exactly once.
//  3. The error from the first call has zero effect on the second.
// ---------------------------------------------------------------------------

test('retry after failure: first attempt throws, second succeeds, onClose fires exactly once', async () => {
  let closeCallCount = 0;
  const onClose = () => { closeCallCount += 1; };

  // First attempt — play() throws, simulating the initial playback failure.
  const failingCollector = {
    play: async () => { throw new Error('audio device unavailable'); },
  };

  // Caller catches the error — mirrors RagingModal's catch block setting stage='error'.
  await assert.rejects(
    () => finaliseRant(failingCollector, onClose, () => true),
    /audio device unavailable/,
    'first call must propagate the play() rejection so the caller can set the error state',
  );

  // onClose must not have fired during the failed attempt.
  assert.strictEqual(closeCallCount, 0,
    'onClose must not fire when the first attempt throws');

  // Driver taps "TRY AGAIN" → stage resets to idle → driver re-records →
  // processRecording runs again with a fresh PcmCollector → finaliseRant called again.
  const successCollector = { play: async () => { /* resolves cleanly */ } };

  await finaliseRant(successCollector, onClose, () => true);

  // onClose must fire exactly once — from the successful retry only.
  assert.strictEqual(closeCallCount, 1,
    'onClose must fire exactly once on the successful retry — not zero, not two');
});

test('error from first call does not suppress or delay the second call', async () => {
  const events: string[] = [];
  const onClose = () => { events.push('close'); };

  // First attempt fails.
  const failingCollector = {
    play: async () => {
      events.push('play1:start');
      throw new Error('first attempt failed');
    },
  };

  await assert.rejects(
    () => finaliseRant(failingCollector, onClose, () => true),
    /first attempt failed/,
  );

  // Second attempt succeeds.
  const successCollector = {
    play: async () => { events.push('play2:start'); },
  };

  await finaliseRant(successCollector, onClose, () => true);

  // The second play must have run and close must have followed.
  assert.ok(events.includes('play2:start'),
    'second play() must execute — the first rejection must not block it');
  assert.deepStrictEqual(events, ['play1:start', 'play2:start', 'close'],
    'only the successful attempt fires close; ordering must be clean');
});

// ---------------------------------------------------------------------------
// finaliseRant — onClose invocation count across all execution paths
//
// WHY THIS TEST EXISTS
// --------------------
// Each individual test above checks that onClose was (or was not) called on
// a given path, but most only check a boolean flag.  A future refactor that
// introduces a second call site for onClose (e.g. a finally clause that runs
// in addition to the happy-path call) would still pass a boolean-only check
// because `closeCalled` would just remain `true`.
//
// This suite counts raw invocations so any double-dismiss is caught
// regardless of which code path triggers it.
// ---------------------------------------------------------------------------

test('success path: onClose is called exactly once — never zero, never twice', async () => {
  let callCount = 0;

  const collector = { play: async () => {} };
  const onClose = () => { callCount += 1; };

  await finaliseRant(collector, onClose, () => true);

  assert.strictEqual(callCount, 1,
    'onClose must be called exactly once on the success path — ' +
    'zero means the modal never closed; two or more means a double-dismiss race');
});

test('play() throws while mounted: onClose call count is exactly 0', async () => {
  let callCount = 0;

  const collector = { play: async () => { throw new Error('boom'); } };
  const onClose = () => { callCount += 1; };

  await assert.rejects(() => finaliseRant(collector, onClose, () => true));

  assert.strictEqual(callCount, 0,
    'onClose must not be called at all when play() throws — ' +
    'a finally-clause double-dismiss would produce a non-zero count here');
});

test('unmounted before play() resolves: onClose call count is exactly 0', async () => {
  let playResolve!: () => void;
  const playPromise = new Promise<void>((res) => { playResolve = res; });
  let callCount = 0;
  let mounted = true;

  const collector = { play: async () => { await playPromise; } };
  const onClose = () => { callCount += 1; };

  const flowPromise = finaliseRant(collector, onClose, () => mounted);
  mounted = false;
  playResolve();
  await flowPromise;

  assert.strictEqual(callCount, 0,
    'onClose must not be called when the component has unmounted — ' +
    'a second call site added by a future refactor would produce a non-zero count here');
});

// ---------------------------------------------------------------------------
// createRantGate — single-flight guard for the rant flow
//
// WHY THIS SECTION EXISTS
// -----------------------
// If the driver taps the rant button again while finaliseRant is still
// awaiting play(), two concurrent rant flows would run simultaneously and
// race on onClose — a double-dismiss or ghost audio playback. RagingModal
// wraps processRecording in this gate: begin() must return false while a
// flow is in flight, making the second tap a no-op.
// ---------------------------------------------------------------------------

test('rant gate: begin() locks, second begin() is refused, end() releases', () => {
  const gate = createRantGate();
  assert.strictEqual(gate.isActive(), false, 'gate starts released');
  assert.strictEqual(gate.begin(), true, 'first begin acquires the gate');
  assert.strictEqual(gate.isActive(), true);
  assert.strictEqual(gate.begin(), false, 'second begin while active must be refused');
  gate.end();
  assert.strictEqual(gate.isActive(), false);
  assert.strictEqual(gate.begin(), true, 'gate can be re-acquired after end()');
});

test('rant gate: a second flow started during an active play() is a no-op — onClose fires exactly once', async () => {
  const gate = createRantGate();
  let playResolve!: () => void;
  const playPromise = new Promise<void>((res) => { playResolve = res; });

  let playStarts = 0;
  let closeCount = 0;
  const onClose = () => { closeCount += 1; };

  // Mirrors RagingModal.processRecording: gate → flow (finaliseRant) → release.
  const startRant = async () => {
    if (!gate.begin()) return 'blocked';
    try {
      const collector = { play: async () => { playStarts += 1; await playPromise; } };
      await finaliseRant(collector, onClose, () => true);
      return 'ran';
    } finally {
      gate.end();
    }
  };

  const first = startRant();
  // Give the first flow a microtask to reach the awaiting-play() state.
  await Promise.resolve();
  assert.strictEqual(playStarts, 1, 'first flow is awaiting play()');

  // Second tap while play() is still pending — must be a no-op.
  const second = await startRant();
  assert.strictEqual(second, 'blocked', 'second rant during active play() must be refused');
  assert.strictEqual(playStarts, 1, 'no second play() started');

  playResolve();
  assert.strictEqual(await first, 'ran');
  assert.strictEqual(closeCount, 1, 'onClose fires exactly once — no double-dismiss');

  // After the first flow fully dismisses, a new rant is allowed again.
  playResolve = () => {};
  assert.strictEqual(gate.begin(), true, 'gate is free after the first flow completed');
  gate.end();
});

test('rant gate: releases even when the flow throws — next rant is not permanently blocked', async () => {
  const gate = createRantGate();

  const startRant = async () => {
    if (!gate.begin()) return 'blocked';
    try {
      const collector = { play: async () => { throw new Error('play exploded'); } };
      await finaliseRant(collector, () => {}, () => true);
      return 'ran';
    } catch {
      return 'errored';
    } finally {
      gate.end();
    }
  };

  assert.strictEqual(await startRant(), 'errored');
  assert.strictEqual(gate.isActive(), false, 'gate must release after a failed flow');
  assert.strictEqual(gate.begin(), true, 'retry after failure must be allowed');
  gate.end();
});

// ---------------------------------------------------------------------------
// finaliseRant — stale isMounted ref across a remount mid-retry
//
// WHY THIS SECTION EXISTS
// -----------------------
// finaliseRant receives `isMounted` as a closure. If the caller captured that
// closure ONCE at the start of the rant flow and the component remounts
// between a failed play() and the retry (hot-reload, navigation away and
// back), the stale closure still points at the FIRST instance's mount flag.
// Two failure modes exist:
//
//  1. The stale closure returns false (old instance unmounted) even though a
//     new instance is live — the modal never closes after a successful retry.
//  2. Worse: a stale ref implemented as a boolean captured by value could
//     return true for a dead instance, causing onClose to dismiss a modal
//     that no longer owns the flow — the "silent close mid-retry" bug.
//
// These tests pin the contract: each finaliseRant call must be given a
// LIVE isMounted closure for the instance running that attempt, and
// finaliseRant must evaluate it at close time (after play resolves), never
// caching its result across calls.
// ---------------------------------------------------------------------------

test('remount between failed play() and retry: stale isMounted from the dead instance never fires onClose', async () => {
  // Model two component instances, each with its own mount flag.
  const instance1 = { mounted: true };
  const instance2 = { mounted: false };

  let closeCallCount = 0;
  const onClose = () => { closeCallCount += 1; };

  // The STALE closure — captured at the start of the rant flow, bound to
  // instance 1 forever.
  const staleIsMounted = () => instance1.mounted;

  // Attempt 1: play() throws while instance 1 is mounted.
  const failingCollector = {
    play: async () => { throw new Error('play failed pre-remount'); },
  };
  await assert.rejects(
    () => finaliseRant(failingCollector, onClose, staleIsMounted),
    /play failed pre-remount/,
  );
  assert.strictEqual(closeCallCount, 0, 'no close on the failed first attempt');

  // REMOUNT: instance 1 unmounts, instance 2 mounts (hot-reload / navigation).
  instance1.mounted = false;
  instance2.mounted = true;

  // Retry using the STALE closure (the bug scenario). Because the closure
  // reads the live flag of the now-dead instance 1, it must report false —
  // onClose must NOT fire against the dead instance.
  const successCollector = { play: async () => {} };
  await finaliseRant(successCollector, onClose, staleIsMounted);
  assert.strictEqual(closeCallCount, 0,
    'a stale isMounted bound to the unmounted first instance must not trigger onClose on the retry');

  // The correct caller behaviour: the retry passes a FRESH closure bound to
  // instance 2. That attempt closes exactly once.
  await finaliseRant(successCollector, onClose, () => instance2.mounted);
  assert.strictEqual(closeCallCount, 1,
    'a fresh isMounted for the remounted instance closes exactly once');
});

test('isMounted is evaluated at close time, not captured when finaliseRant is invoked', async () => {
  // Guards against a refactor that snapshots isMounted() at entry:
  //   const alive = isMounted(); await play(); if (alive) onClose();
  // A remount happening WHILE play() is in flight would then be missed.
  let playResolve!: () => void;
  const playPromise = new Promise<void>((res) => { playResolve = res; });

  let mounted = true;          // true at invocation time
  let closeCallCount = 0;
  const onClose = () => { closeCallCount += 1; };

  const flowPromise = finaliseRant(
    { play: async () => { await playPromise; } },
    onClose,
    () => mounted,
  );

  // Remount happens mid-flight: the old instance (which owns this call) dies.
  mounted = false;
  playResolve();
  await flowPromise;

  assert.strictEqual(closeCallCount, 0,
    'isMounted must be re-evaluated after play resolves — a value snapshotted ' +
    'at invocation would wrongly report the pre-remount mounted state');
});

// ---------------------------------------------------------------------------
// finaliseRant — retry after PARTIAL playback must not replay heard chunks
//
// WHY THIS SECTION EXISTS
// -----------------------
// The real PcmCollector plays queued audio chunks sequentially and keeps an
// internal cursor over its chunk queue. If play() fails mid-stream (say, after
// chunk 2 of 5), a naive retry that hands the SAME collector instance back to
// finaliseRant would either:
//   (a) resume from the crash point with a stale cursor, or worse
//   (b) replay chunks 1-2 that the driver already heard — a jarring stutter.
//
// The contract pinned here: the caller must pass a FRESH collector (or one
// whose cursor was explicitly reset) on retry, and playback must then start
// from chunk index 0 and cover every chunk exactly once.
// ---------------------------------------------------------------------------

/**
 * A stateful mock mirroring PcmCollector's cursor behaviour: plays chunks in
 * order, recording each into `playedLog`, and throws when it reaches
 * `failAtIndex`. The cursor is instance state — it survives a failed play()
 * exactly like a real collector's would.
 */
function makeCursorCollector(
  chunks: string[],
  playedLog: string[],
  failAtIndex: number | null,
) {
  let cursor = 0;
  return {
    play: async () => {
      while (cursor < chunks.length) {
        if (failAtIndex !== null && cursor === failAtIndex) {
          throw new Error(`playback failed at chunk ${cursor}`);
        }
        playedLog.push(chunks[cursor]);
        cursor += 1;
      }
    },
    reset: () => { cursor = 0; },
  };
}

test('production rant flow starts streaming playback before it reads SSE audio (source-bound)', () => {
  // The player must be local to each flow, so a retry starts with a fresh
  // buffer, and play() must run before the first SSE chunk is added. This
  // pins the low-latency contract: playback can begin once its start buffer
  // arrives rather than after the full server response is collected.
  const src = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'components', 'RagingModal.tsx'),
    'utf8',
  );

  assert.match(src, /const player = new StreamingPcmPlayer\(\)/,
    'the player must be a const LOCAL created inside the flow');
  const constructions = src.match(/new StreamingPcmPlayer\(\)/g) ?? [];
  assert.strictEqual(constructions.length, 1,
    'exactly one construction site — created per flow run, not cached anywhere else');

  assert.doesNotMatch(src, /playerRef|useRef[^\n]*StreamingPcmPlayer|useState[^\n]*StreamingPcmPlayer/,
    'the player must not be stored in a ref or state — that would carry buffered audio into a retry');

  const rantingIdx = src.indexOf("setStage('ranting')");
  const ctorIdx = src.indexOf('new StreamingPcmPlayer()');
  assert.ok(rantingIdx !== -1 && ctorIdx > rantingIdx,
    'the fresh player is created after the flow (re)enters the ranting stage');
  const playIdx = src.indexOf('const playPromise = player.play();');
  const addIdx = src.indexOf('player.add(msg.data)');
  assert.ok(playIdx > ctorIdx && addIdx > playIdx,
    'playback must start before SSE audio chunks are fed to the player');
  assert.match(src, /finally\s*\{[\s\S]*player\.end\(\)/,
    'the player must be ended even when the stream throws so playback can settle');
  assert.match(src, /await finaliseRant\(\{ play: \(\) => playPromise \}/,
    'modal dismissal must still wait for the already-started playback promise');
});

test('retry with a FRESH collector plays from the beginning — no replay of heard chunks, no resume from crash point', async () => {
  const chunks = ['C0', 'C1', 'C2', 'C3'];
  const played: string[] = [];
  let closeCount = 0;
  const onClose = () => { closeCount += 1; };

  // First attempt: plays C0 and C1, then throws attempting the 3rd chunk.
  const failing = makeCursorCollector(chunks, played, 2);
  await assert.rejects(
    () => finaliseRant(failing, onClose, () => true),
    /playback failed at chunk 2/,
  );
  assert.deepStrictEqual(played, ['C0', 'C1'],
    'first attempt must have played exactly the first two chunks before crashing');
  assert.strictEqual(closeCount, 0, 'onClose must not fire on the failed attempt');

  // Retry: RagingModal constructs a NEW PcmCollector for the fresh recording,
  // so the retry playback starts at index 0 of its own chunk list.
  const retryPlayed: string[] = [];
  const fresh = makeCursorCollector(chunks, retryPlayed, null);
  await finaliseRant(fresh, onClose, () => true);

  assert.deepStrictEqual(retryPlayed, ['C0', 'C1', 'C2', 'C3'],
    'retry must play every chunk from the beginning, in order, exactly once');
  assert.strictEqual(closeCount, 1, 'onClose fires exactly once, from the successful retry');
});

test('REUSING the failed collector without reset resumes mid-stream — proves a stale cursor skips already-crashed position, not a clean restart', async () => {
  // This test documents WHY a fresh/reset collector is required: the stale
  // cursor of a reused collector does NOT start from chunk 0.
  const chunks = ['C0', 'C1', 'C2'];
  const played: string[] = [];

  // Fails once at chunk 1, then we clear the failure trigger and reuse it.
  let failAt: number | null = 1;
  let cursor = 0;
  const reused = {
    play: async () => {
      while (cursor < chunks.length) {
        if (failAt !== null && cursor === failAt) {
          const err = new Error(`fail at ${cursor}`);
          failAt = null; // won't fail again on the reuse
          throw err;
        }
        played.push(chunks[cursor]);
        cursor += 1;
      }
    },
  };

  await assert.rejects(() => finaliseRant(reused, () => {}, () => true), /fail at 1/);
  assert.deepStrictEqual(played, ['C0'], 'first attempt heard only C0');

  // Naive retry with the SAME collector: cursor is still at 1.
  await finaliseRant(reused, () => {}, () => true);

  assert.deepStrictEqual(played, ['C0', 'C1', 'C2'],
    'reused collector resumes at its stale cursor — C0 is never replayed, but neither ' +
    'is this a clean from-the-start playback; a real retry must use a fresh or reset collector');
});

test('retry with an explicitly RESET collector replays all chunks from index 0 without duplicating within the retry', async () => {
  const chunks = ['C0', 'C1', 'C2'];
  const played: string[] = [];
  let closeCount = 0;
  const onClose = () => { closeCount += 1; };

  // One-shot failure: throws the first time it reaches chunk 2, then the
  // audio device "recovers" — so a post-reset retry of the SAME instance
  // can complete.
  let failAt: number | null = 2;
  let cursor = 0;
  const collector = {
    play: async () => {
      while (cursor < chunks.length) {
        if (failAt !== null && cursor === failAt) {
          failAt = null;
          throw new Error(`playback failed at chunk ${cursor}`);
        }
        played.push(chunks[cursor]);
        cursor += 1;
      }
    },
    reset: () => { cursor = 0; },
  };

  await assert.rejects(
    () => finaliseRant(collector, onClose, () => true),
    /playback failed at chunk 2/,
  );
  assert.deepStrictEqual(played, ['C0', 'C1']);

  // Caller resets the cursor before retrying with the same instance.
  collector.reset();
  const before = played.length;
  await finaliseRant(collector, onClose, () => true);

  assert.deepStrictEqual(played.slice(before), ['C0', 'C1', 'C2'],
    'the retry playback must start at chunk 0 and play every chunk exactly once');
  assert.strictEqual(closeCount, 1, 'onClose fires only for the successful retry');
});

// ---------------------------------------------------------------------------
// finaliseRant — double-play race guard
//
// WHY THIS TEST EXISTS
// --------------------
// If the driver taps Retry twice in quick succession, two concurrent
// finaliseRant calls can be in flight with the SAME onClose closure. If both
// play() promises resolve, an unguarded implementation would call onClose
// twice — dismissing the modal twice and racing React state updates.
// The guard must ensure the first settled call wins: onClose fires at most
// once per callback identity, no matter how many concurrent calls resolve.
// ---------------------------------------------------------------------------

test('double-tap race: two concurrent finaliseRant calls with the same onClose fire it at most once', async () => {
  let closeCallCount = 0;
  const onClose = () => { closeCallCount += 1; };

  let resolve1!: () => void;
  let resolve2!: () => void;
  const collector1 = { play: () => new Promise<void>((res) => { resolve1 = res; }) };
  const collector2 = { play: () => new Promise<void>((res) => { resolve2 = res; }) };

  // Both calls start before either play() resolves — the double-tap window.
  const flow1 = finaliseRant(collector1, onClose, () => true);
  const flow2 = finaliseRant(collector2, onClose, () => true);

  // Both collectors resolve successfully.
  resolve1();
  resolve2();
  await Promise.all([flow1, flow2]);

  assert.ok(closeCallCount <= 1,
    'onClose must fire at most once even when both concurrent calls resolve');
  assert.strictEqual(closeCallCount, 1,
    'onClose must fire exactly once — the first settled call wins, the second is suppressed');
});

test('double-tap race: second call resolving first still yields a single onClose', async () => {
  const events: string[] = [];
  const onClose = () => { events.push('close'); };

  let resolve1!: () => void;
  let resolve2!: () => void;
  const collector1 = {
    play: async () => { await new Promise<void>((res) => { resolve1 = res; }); events.push('play1:end'); },
  };
  const collector2 = {
    play: async () => { await new Promise<void>((res) => { resolve2 = res; }); events.push('play2:end'); },
  };

  const flow1 = finaliseRant(collector1, onClose, () => true);
  const flow2 = finaliseRant(collector2, onClose, () => true);

  // Reverse settle order: the second tap's playback finishes first.
  resolve2();
  await flow2;
  resolve1();
  await flow1;

  assert.deepStrictEqual(events, ['play2:end', 'close', 'play1:end'],
    'only the first-settled call closes; the later-settling call must not close again');
});

test('double-play guard does not leak across distinct onClose closures (fresh modal mounts)', async () => {
  // Each modal mount creates a fresh onClose closure — the guard is keyed on
  // callback identity, so a new mount must still be able to close.
  let firstCount = 0;
  let secondCount = 0;

  await finaliseRant({ play: async () => {} }, () => { firstCount += 1; }, () => true);
  await finaliseRant({ play: async () => {} }, () => { secondCount += 1; }, () => true);

  assert.strictEqual(firstCount, 1, 'first mount closes normally');
  assert.strictEqual(secondCount, 1, 'a fresh onClose closure must not be suppressed by the guard');
});

test('guard resets between sequential rant sessions that reuse a stable onClose closure', async () => {
  // A parent may pass a memoized onClose that survives across rant sessions.
  // The guard must only dedupe CONCURRENT calls — once a batch fully settles,
  // a later session using the same closure must still be able to close.
  let closeCallCount = 0;
  const stableOnClose = () => { closeCallCount += 1; };

  await finaliseRant({ play: async () => {} }, stableOnClose, () => true);
  assert.strictEqual(closeCallCount, 1, 'first session closes');

  await finaliseRant({ play: async () => {} }, stableOnClose, () => true);
  assert.strictEqual(closeCallCount, 2,
    'a later, non-concurrent session with the same onClose must close again — ' +
    'the guard must not permanently poison a stable closure');
});

test('play() throws while unmounted: onClose call count is exactly 0', async () => {
  let callCount = 0;

  const collector = { play: async () => { throw new Error('boom while unmounted'); } };
  const onClose = () => { callCount += 1; };

  await assert.rejects(() => finaliseRant(collector, onClose, () => false));

  assert.strictEqual(callCount, 0,
    'onClose must not be called on any error path, mounted or not');
});
