/**
 * Unit tests for the TTS gate inside speak() in map.tsx (#11/#324).
 *
 * speak() in map.tsx has three early-exit guards before it reaches streamSpeak():
 *   1. voiceOn=false (or empty text)  → return immediately
 *   2. voiceTurnBusyRef.current=true  → return (voice turn owns the channel)
 *   3. avatarActiveRef.current=true   → return (avatar is the audio channel)
 *
 * Because the logic lives in a React component we can't easily mount, we
 * verify correctness two ways:
 *   a) Source-level assertions: read map.tsx and assert the guard lines are
 *      present verbatim so a future refactor cannot silently remove them.
 *   b) Pure-logic tests: mirror the guard state machine in a standalone class
 *      and assert on the observable "would streamSpeak be called?" side-effect.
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

// ─── Source-level wiring assertions ───────────────────────────────────────────
// These fail immediately if a production guard is removed or mistyped, so the
// pure-logic tests below are never "orphaned" from the real component.

test('map.tsx declares avatarActiveRef as a boolean ref initialised to false', () => {
  assert.ok(
    mapSrc.includes('avatarActiveRef = useRef<boolean>(false)'),
    'avatarActiveRef must be declared as useRef<boolean>(false) in map.tsx',
  );
});

test('map.tsx returns early in speak() when avatarActiveRef.current is true', () => {
  assert.ok(
    mapSrc.includes('if (avatarActiveRef.current) return false;'),
    'speak() must guard with `if (avatarActiveRef.current) return false;` so the TTS channel stays silent while the avatar streams',
  );
});

test('map.tsx guards speak() with voiceOn before the avatar check', () => {
  assert.ok(
    mapSrc.includes('if (!voiceOn || !text) return false;'),
    'speak() must short-circuit on voiceOn=false before reaching the avatar check',
  );
});

test('avatar guard appears AFTER the voiceOn guard inside speak()', () => {
  const speakStart = mapSrc.indexOf('const speak = useCallback(');
  assert.ok(speakStart !== -1, 'speak useCallback must exist in map.tsx');

  const voiceOnGuardIdx = mapSrc.indexOf('if (!voiceOn || !text) return false;', speakStart);
  const avatarGuardIdx  = mapSrc.indexOf('if (avatarActiveRef.current) return false;', speakStart);

  assert.ok(voiceOnGuardIdx !== -1, 'voiceOn guard must exist inside speak()');
  assert.ok(avatarGuardIdx  !== -1, 'avatar guard must exist inside speak()');
  assert.ok(
    voiceOnGuardIdx < avatarGuardIdx,
    'voiceOn guard must appear before the avatar guard inside speak() — order matters for short-circuit semantics',
  );
});

test('map.tsx calls streamSpeak inside speak() after the avatar guard', () => {
  const speakStart      = mapSrc.indexOf('const speak = useCallback(');
  const avatarGuardIdx  = mapSrc.indexOf('if (avatarActiveRef.current) return false;', speakStart);
  const streamSpeakIdx  = mapSrc.indexOf('streamSpeak(', avatarGuardIdx);

  assert.ok(streamSpeakIdx !== -1, 'streamSpeak() must be called inside speak() after the avatar guard — removing it silences TTS entirely');
  assert.ok(
    streamSpeakIdx > avatarGuardIdx,
    'streamSpeak() must appear AFTER the avatarActiveRef guard so it is only reached when the avatar is inactive',
  );
});

// ─── Pure state-machine mirror ─────────────────────────────────────────────
//
// Mirrors the three early-exit guards from speak() as a plain class so we can
// drive the conditions without mounting any React component.

/**
 * Mirrors the guard conditions at the top of speak():
 *
 *   if (!voiceOn || !text) return false;
 *   if (voiceTurnBusyRef.current) return;
 *   if (avatarActiveRef.current) return false;
 *   // → would call streamSpeak()
 */
class SpeakGate {
  /** Number of times streamSpeak *would* have been called. */
  streamSpeakCalls: number;
  voiceOn: boolean;
  avatarActive: boolean;
  voiceTurnBusy: boolean;

  constructor(voiceOn: boolean, avatarActive: boolean, voiceTurnBusy: boolean = false) {
    this.voiceOn = voiceOn;
    this.avatarActive = avatarActive;
    this.voiceTurnBusy = voiceTurnBusy;
    this.streamSpeakCalls = 0;
  }

  /**
   * Mirrors the guard-phase of speak().
   * Returns true if streamSpeak would be reached, false if an early exit fires.
   */
  call(text: string): boolean {
    if (!this.voiceOn || !text) return false;
    if (this.voiceTurnBusy) return false;
    if (this.avatarActive) return false;
    // All guards passed — streamSpeak would be called.
    this.streamSpeakCalls += 1;
    return true;
  }
}

// ─── voiceOn=false short-circuit ──────────────────────────────────────────────

test('voiceOn=false: streamSpeak is NOT called regardless of avatarActive', () => {
  const gate = new SpeakGate(/*voiceOn*/ false, /*avatarActive*/ false);
  const reached = gate.call('You drive like a confused lemur.');
  assert.strictEqual(reached, false, 'speak() must return before streamSpeak when voiceOn=false');
  assert.strictEqual(gate.streamSpeakCalls, 0);
});

test('voiceOn=false with avatarActive=true: streamSpeak is NOT called', () => {
  const gate = new SpeakGate(/*voiceOn*/ false, /*avatarActive*/ true);
  const reached = gate.call('You drive like a confused lemur.');
  assert.strictEqual(reached, false);
  assert.strictEqual(gate.streamSpeakCalls, 0);
});

test('voiceOn=false with empty text: streamSpeak is NOT called', () => {
  const gate = new SpeakGate(/*voiceOn*/ false, /*avatarActive*/ false);
  const reached = gate.call('');
  assert.strictEqual(reached, false);
  assert.strictEqual(gate.streamSpeakCalls, 0);
});

// ─── empty text short-circuit ─────────────────────────────────────────────────

test('empty text: streamSpeak is NOT called even when voiceOn=true', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ false);
  const reached = gate.call('');
  assert.strictEqual(reached, false, 'empty text must short-circuit before streamSpeak');
  assert.strictEqual(gate.streamSpeakCalls, 0);
});

// ─── avatarActive=true gate ───────────────────────────────────────────────────

test('avatarActive=true: streamSpeak is NOT called', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ true);
  const reached = gate.call('What are you doing?!');
  assert.strictEqual(reached, false, 'speak() must return before streamSpeak when the avatar is active');
  assert.strictEqual(gate.streamSpeakCalls, 0, 'streamSpeak call count must remain 0');
});

test('avatarActive=true with voiceOn=true: multiple calls all blocked', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ true);
  gate.call('Insult one');
  gate.call('Insult two');
  gate.call('Insult three');
  assert.strictEqual(gate.streamSpeakCalls, 0, 'all calls must be blocked while avatar is active');
});

// ─── avatarActive=false — happy path ─────────────────────────────────────────

test('avatarActive=false with voiceOn=true: streamSpeak IS called', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ false);
  const reached = gate.call('Signal! Use your signal!');
  assert.strictEqual(reached, true, 'streamSpeak must be reached when voiceOn=true and avatar is inactive');
  assert.strictEqual(gate.streamSpeakCalls, 1, 'streamSpeak call count must be 1');
});

test('avatarActive=false: consecutive calls each reach streamSpeak', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ false);
  gate.call('Line one');
  gate.call('Line two');
  assert.strictEqual(gate.streamSpeakCalls, 2, 'each call with no gate active should reach streamSpeak');
});

// ─── gate transitions ─────────────────────────────────────────────────────────

test('avatarActive toggling: blocked while true, passes through when false', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ true);

  // Avatar is streaming — TTS must stay silent.
  gate.call('Should be blocked');
  assert.strictEqual(gate.streamSpeakCalls, 0, 'blocked while avatar active');

  // Avatar session ends.
  gate.avatarActive = false;
  gate.call('Now I can speak');
  assert.strictEqual(gate.streamSpeakCalls, 1, 'passes through after avatar becomes inactive');
});

test('voiceOn toggling: blocked while false, passes through when true', () => {
  const gate = new SpeakGate(/*voiceOn*/ false, /*avatarActive*/ false);

  gate.call('Muted');
  assert.strictEqual(gate.streamSpeakCalls, 0, 'blocked while voiceOn=false');

  gate.voiceOn = true;
  gate.call('Unmuted');
  assert.strictEqual(gate.streamSpeakCalls, 1, 'passes through after voiceOn becomes true');
});

// ─── voiceTurnBusy gate ───────────────────────────────────────────────────────

test('voiceTurnBusy=true: streamSpeak is NOT called even with voiceOn=true and avatarActive=false', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ false, /*voiceTurnBusy*/ true);
  const reached = gate.call('Should be blocked by voice turn');
  assert.strictEqual(reached, false, 'voiceTurnBusy must block streamSpeak');
  assert.strictEqual(gate.streamSpeakCalls, 0);
});

test('voiceTurnBusy=false does not block streamSpeak when voiceOn=true and avatarActive=false', () => {
  const gate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ false, /*voiceTurnBusy*/ false);
  const reached = gate.call('Clear to speak');
  assert.strictEqual(reached, true);
  assert.strictEqual(gate.streamSpeakCalls, 1);
});

// ─── Foreground-resume replay respects the avatar gate (#518) ────────────────
//
// Two paths can replay a line interrupted by a background transition:
//   1. The release() safety net inside speak() — when the app is already back
//      to 'active' before release() runs, it replays inline. This path has an
//      explicit `!avatarActiveRef.current` in its condition.
//   2. The AppState listener — replays via speak(), which itself carries the
//      `if (avatarActiveRef.current) return false;` guard, so the gate holds
//      transitively.

// ─── Source-level wiring assertions for the release() replay path ───────────

test('release() replay condition includes the avatar gate (!avatarActiveRef.current)', () => {
  assert.ok(
    mapSrc.includes('voiceOn && !voiceTurnBusyRef.current && !avatarActiveRef.current'),
    'release() must gate the foreground-resume inline replay on !avatarActiveRef.current — removing it plays TTS over a resuming avatar session (two voices at once)',
  );
});

test('the avatar-gated replay condition lives inside speak(), between its start and the AppState listener', () => {
  const speakStart = mapSrc.indexOf('const speak = useCallback(');
  const listenerStart = mapSrc.indexOf('// Replay the last interrupted line when the app returns to the foreground.');
  const replayGuardIdx = mapSrc.indexOf('voiceOn && !voiceTurnBusyRef.current && !avatarActiveRef.current');
  assert.ok(speakStart !== -1 && listenerStart !== -1 && replayGuardIdx !== -1, 'anchors must exist in map.tsx');
  assert.ok(
    replayGuardIdx > speakStart && replayGuardIdx < listenerStart,
    'the avatar-gated replay condition must be inside speak() (the release() inner function), before the AppState listener',
  );
});

test('AppState listener replays via speak() so the avatar gate applies transitively', () => {
  const listenerStart = mapSrc.indexOf('// Replay the last interrupted line when the app returns to the foreground.');
  assert.ok(listenerStart !== -1, 'foreground replay listener comment anchor must exist');
  const listenerBlock = mapSrc.slice(listenerStart, mapSrc.indexOf('}, [speak]);', listenerStart));
  assert.ok(
    /replayedLineRef\.current = line;\s*\n\s*speak\(line\);/.test(listenerBlock),
    'the AppState listener must replay through speak(line) — bypassing speak() would bypass the avatar gate',
  );
});

// ─── Pure state-machine mirror of the release() resume-replay path ──────────

/**
 * Mirrors the release() safety-net replay condition:
 *
 *   if (!usedFallback && interruptedLine && appStateActive) {
 *     if (line !== replayedLine && voiceOn && !voiceTurnBusy && !avatarActive) {
 *       replayedLine = line; speak(line);
 *     }
 *   }
 */
class ResumeReplayGate {
  replayCalls: string[] = [];
  replayedLine: string | null = null;

  constructor(
    public voiceOn: boolean,
    public avatarActive: boolean,
    public voiceTurnBusy: boolean = false,
    public appStateActive: boolean = true,
    public usedFallback: boolean = false,
  ) {}

  /** Attempt the release() replay of an interrupted line. Returns true if replay fires. */
  release(interruptedLine: string): boolean {
    if (this.usedFallback || !interruptedLine || !this.appStateActive) return false;
    if (
      interruptedLine !== this.replayedLine &&
      this.voiceOn && !this.voiceTurnBusy && !this.avatarActive
    ) {
      this.replayedLine = interruptedLine;
      this.replayCalls.push(interruptedLine);
      return true;
    }
    return false;
  }
}

test('resume replay is SUPPRESSED when avatarActive=true', () => {
  const gate = new ResumeReplayGate(/*voiceOn*/ true, /*avatarActive*/ true);
  const fired = gate.release('You missed the turn, genius.');
  assert.strictEqual(fired, false, 'replay must be suppressed while the avatar session is active');
  assert.strictEqual(gate.replayCalls.length, 0);
});

test('resume replay FIRES when avatarActive=false (voiceOn=true, not busy)', () => {
  const gate = new ResumeReplayGate(/*voiceOn*/ true, /*avatarActive*/ false);
  const fired = gate.release('You missed the turn, genius.');
  assert.strictEqual(fired, true, 'replay must fire when the avatar is inactive and voice is on');
  assert.deepStrictEqual(gate.replayCalls, ['You missed the turn, genius.']);
});

test('resume replay suppressed by avatar does not fire later for the SAME release()', () => {
  const gate = new ResumeReplayGate(/*voiceOn*/ true, /*avatarActive*/ true);
  gate.release('Interrupted line');
  assert.strictEqual(gate.replayCalls.length, 0);
  // A subsequent, separate line with the avatar gone replays normally —
  // suppression must not wedge the mechanism.
  gate.avatarActive = false;
  const fired = gate.release('A fresh line');
  assert.strictEqual(fired, true);
  assert.deepStrictEqual(gate.replayCalls, ['A fresh line']);
});

test('resume replay is deduplicated: the same line never replays twice', () => {
  const gate = new ResumeReplayGate(/*voiceOn*/ true, /*avatarActive*/ false);
  assert.strictEqual(gate.release('Same line'), true);
  assert.strictEqual(gate.release('Same line'), false, 'replayedLineRef must block a second replay of the same line');
  assert.strictEqual(gate.replayCalls.length, 1);
});

test('resume replay suppressed when voiceOn=false even with avatarActive=false', () => {
  const gate = new ResumeReplayGate(/*voiceOn*/ false, /*avatarActive*/ false);
  assert.strictEqual(gate.release('Muted replay'), false);
  assert.strictEqual(gate.replayCalls.length, 0);
});

test('resume replay suppressed when voiceTurnBusy=true even with avatarActive=false', () => {
  const gate = new ResumeReplayGate(/*voiceOn*/ true, /*avatarActive*/ false, /*voiceTurnBusy*/ true);
  assert.strictEqual(gate.release('Busy replay'), false);
  assert.strictEqual(gate.replayCalls.length, 0);
});

test('AppState-listener replay path: speak() gate suppresses replay while avatarActive=true', () => {
  // The listener calls speak(line); speak()'s own guard is the gate.
  const speakGate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ true);
  const reached = speakGate.call('Replayed after resume');
  assert.strictEqual(reached, false, 'a listener-triggered replay must be blocked by speak()\u2019s avatar guard');
  assert.strictEqual(speakGate.streamSpeakCalls, 0);
});

test('AppState-listener replay path: speak() lets the replay through when avatarActive=false', () => {
  const speakGate = new SpeakGate(/*voiceOn*/ true, /*avatarActive*/ false);
  const reached = speakGate.call('Replayed after resume');
  assert.strictEqual(reached, true);
  assert.strictEqual(speakGate.streamSpeakCalls, 1);
});

// ─── Avatar gate vs. the nav pending queue (#517) ────────────────────────────
//
// speak() returns at `if (avatarActiveRef.current) return false;` BEFORE the
// `if (navSpeakBusyRef.current)` queueing block, so a line fired while the
// avatar streams is DROPPED — it never lands in navPendingRef /
// navVerdictPendingRef and therefore cannot be replayed when the avatar
// session ends. This is intentional: without it, every insult/callout fired
// during a long avatar session would flood out in a burst on disconnect.

test('avatar guard appears BEFORE the navSpeakBusyRef queue block inside speak()', () => {
  const speakStart = mapSrc.indexOf('const speak = useCallback(');
  const avatarGuardIdx = mapSrc.indexOf('if (avatarActiveRef.current) return false;', speakStart);
  const queueBlockIdx = mapSrc.indexOf('if (navSpeakBusyRef.current) {', speakStart);
  assert.ok(avatarGuardIdx !== -1, 'avatar guard must exist inside speak()');
  assert.ok(queueBlockIdx !== -1, 'navSpeakBusyRef queue block must exist inside speak()');
  assert.ok(
    avatarGuardIdx < queueBlockIdx,
    'the avatar guard must return BEFORE the nav queue block — lines fired while the avatar streams are intentionally dropped, never queued (#517)',
  );
});

test('speak() never writes navPendingRef/navVerdictPendingRef before the avatar guard', () => {
  const speakStart = mapSrc.indexOf('const speak = useCallback(');
  const avatarGuardIdx = mapSrc.indexOf('if (avatarActiveRef.current) return false;', speakStart);
  const beforeGuard = mapSrc.slice(speakStart, avatarGuardIdx);
  assert.ok(
    !beforeGuard.includes('navPendingRef.current ='),
    'no navPendingRef write may occur before the avatar guard — that would queue lines during an avatar session',
  );
  assert.ok(
    !beforeGuard.includes('navVerdictPendingRef.current ='),
    'no navVerdictPendingRef write may occur before the avatar guard',
  );
});

/**
 * Extends SpeakGate with the one-deep pending queue from speak()/release():
 *
 *   if (avatarActive) return false;          // ← drop, never queue
 *   if (busy) { navPending = text; return }  // queue only when avatar inactive
 *   busy = true; streamSpeak(text);          // play
 *   ...release(): drain navPending → speak(pending)
 */
class NavQueueGate {
  voiceOn = true;
  avatarActive = false;
  voiceTurnBusy = false;
  busy = false;
  navPending = '';
  navVerdictPending = '';
  /** Every line that actually reached streamSpeak, in order. */
  streamSpoken: string[] = [];

  call(text: string, priority?: 'verdict' | 'nav'): boolean {
    if (!this.voiceOn || !text) return false;
    if (this.voiceTurnBusy) return false;
    if (this.avatarActive) return false; // dropped — queue logic never reached
    if (this.busy) {
      if (priority === 'verdict') {
        this.navVerdictPending = text;
        return true;
      } else if (this.navVerdictPending) {
        return false;
      } else if (priority === 'nav' || !this.navPending) {
        this.navPending = text;
        return true;
      }
      return false;
    }
    this.busy = true;
    this.streamSpoken.push(text);
    return true;
  }

  /** Mirrors release(): current line finished → drain the pending slots. */
  release(): void {
    this.busy = false;
    if (this.navVerdictPending) {
      const v = this.navVerdictPending;
      this.navVerdictPending = '';
      this.navPending = '';
      if (this.voiceOn && !this.voiceTurnBusy) this.call(v, 'verdict');
    } else {
      const pending = this.navPending;
      this.navPending = '';
      if (pending && this.voiceOn && !this.voiceTurnBusy) this.call(pending);
    }
  }
}

test('avatarActive=true: speak() does NOT enqueue to navPendingRef', () => {
  const g = new NavQueueGate();
  g.avatarActive = true;
  const accepted = g.call('Turn left in 500 feet', 'nav');
  assert.strictEqual(accepted, false, 'speak() must return false while the avatar streams');
  assert.strictEqual(g.navPending, '', 'nav pending slot must stay empty — the line is dropped, not queued');
  assert.strictEqual(g.streamSpoken.length, 0);
});

test('avatarActive=true: verdict lines are also dropped, not queued', () => {
  const g = new NavQueueGate();
  g.avatarActive = true;
  const accepted = g.call('Final verdict: chaos.', 'verdict');
  assert.strictEqual(accepted, false);
  assert.strictEqual(g.navVerdictPending, '', 'verdict pending slot must stay empty while the avatar streams');
});

test('avatarActive=true even while busy: line bypasses the queue and is dropped', () => {
  const g = new NavQueueGate();
  g.call('Line one'); // now busy
  g.avatarActive = true;
  const accepted = g.call('Should be dropped, not queued', 'nav');
  assert.strictEqual(accepted, false, 'avatar guard fires before the busy-queue branch');
  assert.strictEqual(g.navPending, '', 'queue must not receive the line even though busy=true');
});

test('avatar true→false transition: only the NEW call reaches streamSpeak — no ghost replay', () => {
  const g = new NavQueueGate();
  g.avatarActive = true;
  g.call('Dropped while Karen streams', 'nav');
  assert.strictEqual(g.navPending, '');

  // Avatar session ends.
  g.avatarActive = false;
  g.call('Fresh line after avatar ends', 'nav');
  assert.deepStrictEqual(
    g.streamSpoken,
    ['Fresh line after avatar ends'],
    'exactly one line plays after the avatar ends — the dropped line must not resurface',
  );

  // Draining the channel replays nothing extra.
  g.release();
  assert.deepStrictEqual(g.streamSpoken, ['Fresh line after avatar ends'], 'release() must find empty pending slots');
});

test('many lines dropped during a long avatar session never flood out on disconnect', () => {
  const g = new NavQueueGate();
  g.avatarActive = true;
  for (let i = 0; i < 10; i++) g.call(`Insult ${i}`, 'nav');
  assert.strictEqual(g.navPending, '');
  assert.strictEqual(g.navVerdictPending, '');

  g.avatarActive = false;
  g.call('Only survivor');
  g.release();
  g.release(); // extra release drains nothing
  assert.deepStrictEqual(g.streamSpoken, ['Only survivor']);
});

test('sanity: queue works normally when avatar is inactive (drop-while-avatar is the special case)', () => {
  const g = new NavQueueGate();
  g.call('Line one');            // plays, busy
  g.call('Line two', 'nav');     // queued
  assert.strictEqual(g.navPending, 'Line two');
  g.release();                   // drains queue
  assert.deepStrictEqual(g.streamSpoken, ['Line one', 'Line two']);
});
