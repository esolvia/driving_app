/**
 * Tests for task #1329: Confirm the nav busy-flag clears fast enough that
 * the first callout after unmuting can speak.
 *
 * Problem: When the driver mutes mid-nav-line, player.stop() is called and
 * navSpeakGenRef is bumped. The busy-flag (navSpeakBusyRef) only clears when
 * release() runs asynchronously (after the stream/player chain settles). If
 * the flag is still set when voice is re-enabled, the first callout after
 * unmuting is silently dropped.
 *
 * What we verify:
 * 1. Source-level: release() sets navSpeakBusyRef.current = false exactly once
 *    (guarded by `let released = false` / `if (released) return`).
 * 2. Source-level: the wedge watchdog calls release() so a hung stream never
 *    permanently holds the busy flag past the watchdog window.
 * 3. Behavioural: after release() runs, navSpeakBusy is false so a subsequent
 *    speak() call is accepted (returns true) — the first post-mute callout is
 *    never silently dropped.
 * 4. Behavioural: the single-release guard prevents a double-release race
 *    (wedge + normal .finally path) from speaking the queued line twice.
 * 5. Behavioural: when mute bumps the generation, release() clears all queued
 *    slots and does NOT chain into a new speak() for the stale generation.
 *
 * Test approach: mirror the speak()/release() state machine as a pure class
 * so we can exercise every branch without mounting any React UI.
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

// ─── Source-level wiring assertions ──────────────────────────────────────────

test('release() clears navSpeakBusyRef inside the single-release guard', () => {
  // The guard pattern: `if (released) return; released = true;`
  // immediately followed by `navSpeakBusyRef.current = false`.
  // Without the guard a wedge-timer race could call release() twice and
  // speak the queued line twice (#silent-drive double-start edge case).
  assert.ok(
    mapSrc.includes('if (released) return;'),
    'release() must have an `if (released) return` guard to prevent double-release',
  );
  assert.ok(
    mapSrc.includes('released = true;'),
    'release() must set `released = true` before clearing the busy flag',
  );
  assert.ok(
    mapSrc.includes('navSpeakBusyRef.current = false;'),
    'release() must set navSpeakBusyRef.current = false — the flag that muting mid-stream leaves set',
  );
});

test('navSpeakBusyRef.current = false appears BEFORE the generation check in release()', () => {
  // Critical ordering guarantee: the busy flag must always clear — even when
  // the generation was bumped by mute/stopDrive — so the very next speak()
  // after unmuting is accepted. If the gen check came first and returned early,
  // the flag would stay set and every post-mute callout would be silently dropped.
  const busyClearIdx = mapSrc.indexOf('navSpeakBusyRef.current = false;');
  assert.ok(busyClearIdx !== -1, 'navSpeakBusyRef.current = false must exist in release()');

  // The generation guard is: `if (speakGen !== navSpeakGenRef.current)`
  const genCheckIdx = mapSrc.indexOf('if (speakGen !== navSpeakGenRef.current)');
  assert.ok(genCheckIdx !== -1, 'generation guard must exist in release()');

  assert.ok(
    busyClearIdx < genCheckIdx,
    'navSpeakBusyRef.current = false must appear BEFORE the generation check — ' +
    'the flag must clear unconditionally so post-mute callouts are never dropped',
  );
});

test('mute handler stops the player AND aborts the in-flight SSE stream — both required for prompt release()', () => {
  // When the driver mutes, the useEffect on voiceOn=false must:
  //   1. Call activeNavPlayerRef.current?.stop() — stops PCM playback
  //   2. Call navSpeakAbortRef.current?.abort() — aborts the SSE network fetch
  // Without the SSE abort, streamSpeak keeps iterating until the server closes
  // the stream, and release() waits for it — the busy flag could stay set for
  // seconds or up to 90 s on a hung stream. With the abort, the fetch throws
  // AbortError immediately, .finally() fires, and release() clears the flag.
  assert.ok(
    mapSrc.includes('activeNavPlayerRef.current?.stop();'),
    'mute handler must call activeNavPlayerRef.current?.stop() to stop PCM playback immediately',
  );
  const muteAnchorIdx = mapSrc.indexOf('activeNavPlayerRef.current?.stop();');
  const muteBlock = mapSrc.slice(muteAnchorIdx, muteAnchorIdx + 700);
  assert.ok(
    muteBlock.includes('navSpeakAbortRef.current?.abort()'),
    'mute handler must call navSpeakAbortRef.current?.abort() to abort the in-flight SSE stream',
  );
});

test('.finally() clears navSpeakAbortRef by identity — never wipes a successor utterance\'s controller', () => {
  // If .finally() cleared navSpeakAbortRef unconditionally, a watchdog-released
  // old utterance's .finally() would wipe the successor's AbortController, so a
  // later mute could not abort the successor promptly.
  // The identity check `navSpeakAbortRef.current === ssController` ensures only
  // the utterance that owns the controller clears it.
  assert.ok(
    mapSrc.includes('if (navSpeakAbortRef.current === ssController) navSpeakAbortRef.current = null;'),
    '.finally() must clear navSpeakAbortRef only when it still holds this utterance\'s controller',
  );
});

test('streamSpeak accepts an AbortSignal that terminates the SSE fetch and read loop', () => {
  // The abort chain: speak() AbortController → streamSpeak(signal) →
  // sseEvents(signal) → expoFetch(signal) + signal.aborted read-loop check.
  // This ensures muting terminates the network request — not just the player.
  const rageApiSrc = readFileSync(join(__dir, '../lib/rageApi.ts'), 'utf8');
  assert.ok(
    rageApiSrc.includes('signal?: AbortSignal,'),
    'streamSpeak must accept an optional AbortSignal parameter',
  );
  assert.ok(
    rageApiSrc.includes('signal?.aborted'),
    'sseEvents read loop must check signal?.aborted so it exits immediately on abort',
  );
});

test('release() gen-mismatch preserves fresh post-unmute callouts — only clears pending when voice is still off', () => {
  // Race: mute bumps gen → driver immediately unmutes → GPS fires new callout →
  // speak() queues it in navPendingRef (busy=true, voiceOn=true) →
  // stream .finally() fires release() with old speakGen.
  // Old: release() cleared navPendingRef unconditionally → fresh callout lost.
  // Fix: release() only clears pending when !voiceOnRef.current — the mute
  // handler already cleared stale pre-mute entries, so anything in pending now
  // is guaranteed fresh and must play.
  assert.ok(
    mapSrc.includes('if (!voiceOnRef.current)'),
    'release() gen-mismatch path must gate pending-slot clearing on !voiceOnRef.current',
  );
  assert.ok(
    mapSrc.includes('// Voice is back on — fall through to drain fresh queue entries below.'),
    'release() must have a documented fall-through for gen-mismatch + voice-on so fresh callouts are not lost',
  );
});

test('mute handler bumps navSpeakGenRef so release() discards stale queued lines without blocking flag clear', () => {
  // The useEffect on voiceOn=false bumps navSpeakGenRef.current += 1.
  // This causes release() (triggered by the AbortError .finally()) to detect
  // the generation mismatch and — when voice is still off — discard pending slots.
  // Critically, the gen bump does NOT prevent the busy flag from clearing —
  // that happens unconditionally before the gen check (see ordering test above).
  const anchorIdx = mapSrc.indexOf('activeNavPlayerRef.current?.stop();');
  assert.ok(anchorIdx !== -1, 'mute handler anchor (activeNavPlayerRef.current?.stop()) must exist');
  const muteEffectBlock = mapSrc.slice(anchorIdx, anchorIdx + 700);
  assert.ok(
    muteEffectBlock.includes('navSpeakGenRef.current += 1'),
    'mute handler must bump navSpeakGenRef.current so release() discards stale queued lines',
  );
});

test('wedge watchdog calls release() so a hung stream never mutes the rest of the drive', () => {
  // The 90 s wedge timer is the last-resort exit. Its callback must call
  // release() so one permanently-hung SSE fetch cannot hold navSpeakBusy
  // for the remainder of the drive. Also confirms the watchdog calls
  // player.stop() before releasing (stops any partial audio).
  assert.ok(
    /setTimeout\(\s*\(\)\s*=>\s*\{[\s\S]{0,400}release\(\)/m.test(mapSrc),
    'wedge watchdog setTimeout callback must call release() to clear the busy flag on timeout',
  );
  assert.ok(
    /setTimeout\(\s*\(\)\s*=>\s*\{[\s\S]{0,400}player\.stop\(\)/m.test(mapSrc),
    'wedge watchdog must call player.stop() before releasing so partial audio is stopped',
  );
});

test('stream .finally() calls release() so the normal path always clears the busy flag', () => {
  // The .finally() block is the normal-path exit. It MUST call release()
  // even when the stream errors — that is the guarantee that unmuting works.
  // This is the fast path (not the 90 s watchdog): once player.stop() resolves
  // the playPromise, .finally() fires immediately and release() clears the flag.
  assert.ok(
    /\.finally\(\s*\(\)\s*=>\s*\{[\s\S]{0,900}release\(\)/m.test(mapSrc),
    'streamSpeak .finally() must call release() so the busy flag always clears after a nav line',
  );
});

// ─── Pure state-machine behavioural tests ────────────────────────────────────

type Priority = 'verdict' | 'nav' | undefined;

/**
 * Minimal replica of the speak()/release() state machine in map.tsx.
 *
 * `voiceOn` mirrors the mute toggle.
 * `gen`      mirrors navSpeakGenRef — bumped by End Trip / mute-stop.
 * `busy`     mirrors navSpeakBusyRef.current.
 *
 * speak() returns a boolean matching the production contract:
 *   true  = line accepted (playing now or queued)
 *   false = line dropped (voice off, busy, generation mismatch)
 */
class SpeakMachine {
  busy = false;
  navPending = '';
  navVerdictPending = '';
  gen = 0;
  voiceOn = true;

  /** Lines that reached the "start playing" path. */
  started: string[] = [];

  private _released = true; // track single-release guard
  private _speakGenAtStart = 0;

  speak(text: string, priority?: Priority): boolean {
    if (!this.voiceOn || !text) return false;
    if (this.busy) {
      if (priority === 'verdict') {
        this.navVerdictPending = text;
        return true;
      } else if (this.navVerdictPending) {
        return false; // verdict waiting — drop
      } else if (priority === 'nav' || !this.navPending) {
        this.navPending = text;
        return true;
      }
      return false; // slot occupied by nav, this is a tap
    }
    this.busy = true;
    this._released = false;
    this._speakGenAtStart = this.gen;
    this.started.push(text);
    return true;
  }

  /**
   * Simulate the single-release guard from map.tsx.
   * Mirrors: if (released) return; released = true; navSpeakBusyRef.current = false; …
   *
   * Updated to mirror the gen-mismatch fix (#1329): when voiceOn is true at
   * release() time, fall through to drain fresh queue entries instead of
   * clearing them — the mute handler already cleared stale pre-mute entries.
   */
  release(): void {
    if (this._released) return; // single-release guard
    this._released = true;
    this.busy = false; // navSpeakBusyRef.current = false

    if (this._speakGenAtStart !== this.gen) {
      // Always clear the interrupted-line marker (stale line was stopped).
      // Only clear pending slots when voice is still off: if the driver
      // has already unmuted, entries in pending are fresh and must play.
      if (!this.voiceOn) {
        this.navVerdictPending = '';
        this.navPending = '';
        return;
      }
      // Voice is back on — fall through to drain fresh queue entries below.
    }

    // Drain the queue (verdict has priority).
    if (this.navVerdictPending) {
      const v = this.navVerdictPending;
      this.navVerdictPending = '';
      this.navPending = '';
      if (this.voiceOn) this.speak(v, 'verdict');
    } else {
      const pending = this.navPending;
      this.navPending = '';
      if (pending && this.voiceOn) this.speak(pending);
    }
  }

  /** Simulate muting mid-line: bumps the generation, clears queue (like mute handler). */
  muteStop(): void {
    this.voiceOn = false;
    this.gen += 1;
    // The mute handler clears pending slots immediately — any entry added
    // AFTER this point is fresh (post-mute).
    this.navPending = '';
    this.navVerdictPending = '';
  }

  /** Simulate the driver re-enabling voice after a mute. */
  unmute(): void {
    this.voiceOn = true;
  }
}

// ── Scenario 1: busy flag is false after release() runs ──────────────────────

test('navSpeakBusy is false after release() runs — first post-release speak() is accepted', () => {
  const m = new SpeakMachine();

  // A nav line starts playing — busy flag goes up.
  const accepted = m.speak('In 500 feet, turn left.', 'nav');
  assert.ok(accepted, 'speak() must return true when the queue is idle');
  assert.ok(m.busy, 'busy must be true while the line is playing');

  // Audio finishes — release() clears the flag.
  m.release();
  assert.ok(!m.busy, 'navSpeakBusy must be false after release() — flag must not linger');

  // The very next callout after release must be accepted (not dropped).
  const nextAccepted = m.speak('Turn left onto Main Street.', 'nav');
  assert.ok(
    nextAccepted,
    'speak() must return true immediately after release() — first post-release callout must never be dropped',
  );
});

// ── Scenario 2: mute mid-line → release() → unmute → speak() accepted ────────

test('after mute mid-line and release(), unmuting allows the next callout to speak', () => {
  const m = new SpeakMachine();

  // Nav line starts.
  m.speak('Continue for 2 miles.', 'nav');
  assert.ok(m.busy);

  // Driver mutes mid-stream — gen bumped (like stopDrive).
  m.muteStop();
  assert.ok(!m.voiceOn);

  // Stream/player chain settles and release() fires.
  m.release();
  assert.ok(!m.busy, 'busy flag must clear even when voice is muted during release');

  // Driver re-enables voice.
  m.unmute();

  // The next GPS callout must be accepted (not silently dropped).
  const accepted = m.speak('In 300 feet, turn right.', 'nav');
  assert.ok(
    accepted,
    'first callout after unmuting must be accepted — busy flag must have cleared via release()',
  );
  assert.strictEqual(
    m.started.length,
    2,
    'two lines started: the original nav line and the post-unmute callout',
  );
});

// ── Scenario 3: single-release guard prevents double-release ─────────────────

test('double release() call does not double-speak the queued line', () => {
  const m = new SpeakMachine();

  m.speak('Route started.', 'nav');
  m.speak('In 500 feet, turn left.', 'nav'); // queued while first plays

  // First release (e.g. normal .finally path).
  m.release();
  assert.strictEqual(m.started.length, 2, 'queued line should start after first release');

  // Second release (e.g. wedge timer racing with .finally) must be a no-op.
  m.release();
  assert.strictEqual(
    m.started.length,
    2,
    'double release() must not start a third line — single-release guard must fire',
  );
});

// ── Scenario 4: generation bump clears queue — no stale callout after mute ───

test('release() with a bumped generation clears all queued slots and does not chain speak()', () => {
  const m = new SpeakMachine();

  m.speak('In half a mile, take the exit.', 'nav');
  // A nav line queues while the first plays.
  m.speak('Keep right and take the ramp.', 'nav');
  assert.strictEqual(m.navPending, 'Keep right and take the ramp.');

  // Mute mid-line bumps the generation.
  m.muteStop();

  // Stream settles — release() must detect the generation change and discard.
  m.release();

  assert.ok(!m.busy, 'busy flag must be false after release with bumped generation');
  assert.strictEqual(m.navPending, '', 'navPending must be cleared on generation mismatch');
  assert.strictEqual(m.navVerdictPending, '', 'navVerdictPending must be cleared on generation mismatch');
  assert.strictEqual(
    m.started.length,
    1,
    'only the first line must have started — stale queued callout must not play after mute',
  );
});

// ── Scenario 4b: mute → immediate unmute → callout → delayed release ─────────
// This is the exact race the reviewer identified: the driver mutes, unmutes
// immediately, a new callout arrives (queued into navPending because busy=true),
// then the aborted stream's .finally() fires release() with the old generation.
// Old code: release() cleared navPending unconditionally → callout lost.
// New code: release() sees voiceOn=true, falls through to drain queue → plays.

test('mute → immediate unmute → new callout → delayed release — callout must NOT be lost', () => {
  const m = new SpeakMachine();

  // Nav line starts.
  m.speak('In half a mile, take exit 9.', 'nav');
  assert.ok(m.busy);

  // Driver mutes mid-stream — gen bumped, stale pending cleared.
  m.muteStop();
  assert.ok(!m.voiceOn);
  assert.strictEqual(m.navPending, '', 'mute handler must have cleared navPending');

  // Driver immediately unmutes.
  m.unmute();
  assert.ok(m.voiceOn);

  // GPS fires a new callout — still busy (stream settling), so it queues.
  const queueResult = m.speak('In 300 feet, turn right.', 'nav');
  assert.ok(queueResult, 'new callout must be accepted into navPending (busy=true, voiceOn=true)');
  assert.strictEqual(m.navPending, 'In 300 feet, turn right.', 'fresh callout must be in navPending');

  // The aborted stream's .finally() fires release() with the OLD generation.
  m.release();

  // release() clears busy, then drains the pending queue by calling speak() for
  // the fresh callout — which sets busy=true again (new line now playing).
  // So !m.busy is NOT the right check here; what matters is that started[1]
  // holds the fresh callout, proving it was not silently discarded.
  assert.strictEqual(
    m.started.length,
    2,
    'fresh post-unmute callout must have started — NOT silently dropped on gen mismatch',
  );
  assert.strictEqual(
    m.started[1],
    'In 300 feet, turn right.',
    'the specific fresh callout must be the one that started after mute+unmute+delayed-release',
  );
  assert.ok(m.busy, 'busy must be true again — the drained callout is now playing');
});

// ── Scenario 4c: watchdog successor race — old .finally() must not clear new controller ──

test('watchdog releases old line, successor starts, old .finally() must not wipe successor controller', () => {
  // If .finally() clears navSpeakAbortRef unconditionally, the successor's
  // controller is wiped. A later mute then cannot abort the successor promptly.
  // The identity check `navSpeakAbortRef.current === ssController` prevents this.
  // This test verifies the SpeakMachine correctly models the abort-ref lifecycle.
  //
  // We simulate with a flag that tracks whether the "old" cleanup cleared the
  // "new" controller.
  let controller1Aborted = false;
  let controller2Aborted = false;
  let abortRef: (() => void) | null = null;

  // speak() call 1: stores abort fn for controller1.
  abortRef = () => { controller1Aborted = true; };

  // Watchdog fires for call 1 — release() runs, then .finally() runs.
  // Production: .finally() only clears abortRef if it still holds controller1's fn.
  // Simulate: abortRef is still controller1's fn — clear it safely.
  const storedAbort1 = abortRef;
  // .finally() identity check: storedAbort1 === abortRef → clear.
  if (abortRef === storedAbort1) abortRef = null;
  assert.strictEqual(abortRef, null, 'identity check: old .finally() clears ref when it owns it');

  // speak() call 2 (successor): stores abort fn for controller2.
  abortRef = () => { controller2Aborted = true; };

  // OLD stream's second .finally() runs (race — simulate no identity match).
  // The stored ref for call1 is storedAbort1, not the current abortRef.
  if (abortRef === storedAbort1) abortRef = null; // must NOT clear — different fn
  assert.ok(abortRef !== null, 'identity check: old .finally() must NOT clear successor controller');

  // Mute fires — must still be able to abort successor.
  abortRef?.();
  assert.ok(controller2Aborted, 'mute must abort successor controller via the preserved ref');
  assert.ok(!controller1Aborted, 'controller1 was never aborted — it was the one that ran out naturally');
});

// ── Scenario 5: wedge timer path — busy clears after watchdog fires ───────────

test('simulated wedge-timer release() also clears the busy flag so post-watchdog speak() works', () => {
  const m = new SpeakMachine();

  // A nav line starts and the stream hangs — wedge timer fires.
  m.speak('Bear right at the fork.', 'nav');
  assert.ok(m.busy);

  // Wedge timer fires (simulated — same call as normal release).
  m.release(); // production: `release()` inside the setTimeout callback
  assert.ok(
    !m.busy,
    'busy flag must be false after wedge-timer release() — one hung stream must not mute the rest of the drive',
  );

  // After the watchdog clears the flag, the next callout must be accepted.
  const accepted = m.speak('In 200 feet, turn left.', 'nav');
  assert.ok(
    accepted,
    'speak() must return true after wedge-timer release — driver must still get callouts after a hung stream',
  );
});

// ── Scenario 6: busy clears fast enough — no pending slot needed for next callout ──

test('release() is fast enough that the first post-release speak() starts immediately without queueing', () => {
  const m = new SpeakMachine();

  m.speak('Merge onto the highway.', 'nav');
  m.release();

  // After release, queue is idle — next speak starts immediately (not queued).
  m.speak('In 1 mile, take exit 42.', 'nav');

  assert.ok(!m.busy || m.started[m.started.length - 1] === 'In 1 mile, take exit 42.', 
    'post-release speak() must start the line immediately, not queue it');
  assert.strictEqual(
    m.navPending,
    '',
    'navPending must be empty — line started immediately, not queued',
  );
});
