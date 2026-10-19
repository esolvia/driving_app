/**
 * Behavioural tests for the voice-session state machine.
 *
 * These drive lib/voiceSession directly — no React, no map.tsx grep.
 * A refactor that keeps the same identifiers but reorders the claim /
 * cancel / release logic will fail here before it can reintroduce a
 * stuck-mic bug in map.tsx.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createVoiceSession } from '../lib/voiceSession';

// ─── Initial state ────────────────────────────────────────────────────────────

test('freshly created session is not busy and not cancelled', () => {
  const s = createVoiceSession();
  assert.equal(s.busy, false);
  assert.equal(s.cancelled, false);
});

// ─── claim() — double-claim rejected ─────────────────────────────────────────

test('first claim succeeds and marks the session busy', () => {
  const s = createVoiceSession();
  const ok = s.claim();
  assert.ok(ok, 'claim() must return true when the channel is free');
  assert.ok(s.busy, 'busy must be true after a successful claim');
});

test('double-claim is rejected while the session is busy', () => {
  const s = createVoiceSession();
  assert.ok(s.claim(), 'first claim must succeed');
  assert.ok(!s.claim(), 'second claim must return false — channel is already owned');
  assert.ok(s.busy, 'session must still be busy after the rejected claim');
});

test('claim returns false when busy is already set externally', () => {
  // Simulates a race where another code path set busy before claim() is called.
  const s = createVoiceSession();
  s.busy = true;
  assert.ok(!s.claim(), 'claim must be rejected when busy is already true');
});

// ─── cancel() — mid-opener hush ──────────────────────────────────────────────

test('cancel() sets the cancelled flag without releasing the channel', () => {
  const s = createVoiceSession();
  s.claim();
  s.cancel();
  assert.ok(s.cancelled, 'cancelled must be true after cancel()');
  assert.ok(s.busy, 'session must still be busy — the caller must release() in finally');
});

test('a cancelled-but-not-released session blocks a new claim', () => {
  const s = createVoiceSession();
  s.claim();
  s.cancel();
  // Another caller tries to start a new turn while the old one is still unwinding.
  assert.ok(!s.claim(), 'new claim must fail until the previous session calls release()');
});

test('cancel mid-opener: cancelled flag is visible to subsequent checks', () => {
  const s = createVoiceSession();
  s.claim();
  s.resetCancel();       // fresh session start
  // … opener speech happens …
  s.cancel();            // driver taps to hush mid-opener
  // The opener-to-convoLoop guard: if (session.cancelled) return;
  assert.ok(s.cancelled, 'cancelled must be true so the mic-open check aborts');
});

// ─── release() — always runs ──────────────────────────────────────────────────

test('release() frees the channel so the next claim succeeds', () => {
  const s = createVoiceSession();
  s.claim();
  s.release();
  assert.ok(!s.busy, 'busy must be false after release()');
  assert.ok(s.claim(), 'channel must be claimable again after release()');
});

test('release() frees the channel even when the session was cancelled', () => {
  const s = createVoiceSession();
  s.claim();
  s.cancel();
  s.release(); // finally block — must always run
  assert.ok(!s.busy, 'release() must clear busy even when cancelled is true');
  assert.ok(s.claim(), 'next session must be able to claim after cancel + release');
});

// ─── resetCancel() — guard ordering ──────────────────────────────────────────

test('resetCancel() clears the cancelled flag after a successful claim', () => {
  const s = createVoiceSession();
  // Simulate a prior hush having set cancelled=true on the old session.
  s.cancelled = true;
  s.claim();
  s.resetCancel(); // called AFTER claim — prior hush cannot clobber this
  assert.ok(!s.cancelled, 'resetCancel() must clear the cancelled flag');
});

test('resetCancel() does not claim the channel', () => {
  const s = createVoiceSession();
  s.resetCancel();
  assert.ok(!s.busy, 'resetCancel() must not set busy');
});

// ─── Full lifecycle: claim → cancel → release → claim ────────────────────────

test('full session lifecycle: claim → reset → cancel (hush) → release → re-claim', () => {
  const s = createVoiceSession();

  // Session 1 starts
  assert.ok(s.claim());
  s.resetCancel();

  // Driver taps to hush mid-session
  s.cancel();
  assert.ok(s.cancelled);
  assert.ok(s.busy); // still busy — finally hasn't run yet

  // Finally block runs
  s.release();
  assert.ok(!s.busy);

  // Session 2 can now start
  assert.ok(s.claim());
  s.resetCancel(); // cancel flag from session 1 must not leak into session 2
  assert.ok(!s.cancelled);
});
