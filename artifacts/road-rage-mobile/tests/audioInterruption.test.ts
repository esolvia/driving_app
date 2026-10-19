/**
 * Tests for the audio background-interruption and foreground-replay contract.
 *
 * When the app goes to background mid-playback (phone call, home button,
 * notification), Karen's current line must be saved and replayed exactly once
 * when the app returns to the foreground.  Two audio paths must both honour
 * this contract:
 *
 *   • PCM/MP3 path   — PcmCollector.play() returning 'interrupted' vs 'done'
 *   • Fallback TTS   — expo-speech used when server TTS is unavailable
 *
 * An important race: play() resolves 'interrupted' and the app quickly returns
 * to active before .finally(release) runs.  The AppState listener skips replay
 * (navSpeakBusy is still true), so release() itself must detect this and replay.
 *
 * Because the logic lives in a React component and in expo-av (which is not
 * importable in a plain Node test), we:
 *   (a) assert on the actual source text of map.tsx / audio.ts to lock in the
 *       exact wiring, and
 *   (b) mirror the pure state machine in a minimal class so we can drive it
 *       with synchronous / async stimuli and observe side-effects without
 *       mounting UI.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc   = readFileSync(join(__dir, '../app/map.tsx'),  'utf8');
const audioSrc = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────
// These read the real source files and fail immediately if a production line is
// removed or changed — so a regression in the component cannot pass undetected.

test('map.tsx declares interruptedLineRef as a string ref initialised to empty string', () => {
  assert.ok(
    mapSrc.includes("interruptedLineRef = useRef<string>('')"),
    "interruptedLineRef must be declared as useRef<string>('') in map.tsx",
  );
});

test('map.tsx sets interruptedLineRef.current = text before the release() definition', () => {
  const speakIdx      = mapSrc.indexOf('const speak = useCallback(');
  const assignIdx     = mapSrc.indexOf('interruptedLineRef.current = text;', speakIdx);
  const releaseDefIdx = mapSrc.indexOf('const release = () => {', speakIdx);
  assert.ok(speakIdx      !== -1, 'speak useCallback must exist in map.tsx');
  assert.ok(assignIdx     !== -1, 'interruptedLineRef.current = text must be inside speak()');
  assert.ok(releaseDefIdx !== -1, 'release() must be defined inside speak()');
  assert.ok(
    assignIdx < releaseDefIdx,
    'interruptedLineRef must be set BEFORE release() is defined so the ref is live from the start',
  );
});

test('map.tsx uses usedFallback flag to skip collector.play() when server TTS is unavailable', () => {
  assert.ok(
    mapSrc.includes('let usedFallback = false;'),
    'usedFallback flag must be declared in speak() in map.tsx',
  );
  assert.ok(
    mapSrc.includes('usedFallback = true;'),
    'usedFallback must be set to true inside the unavailability callback',
  );
  assert.ok(
    mapSrc.includes('if (usedFallback) {'),
    'speak().then must guard collector.play() with if (usedFallback)',
  );
});

test('map.tsx fallback TTS onDone clears interruptedLineRef', () => {
  const fallbackIdx = mapSrc.indexOf('usedFallback = true;');
  assert.ok(fallbackIdx !== -1, 'fallback path must set usedFallback = true');
  // The fallback settles through an idempotent settleFallback() helper: it
  // clears interruptedLineRef ONLY while it still holds this line (a late
  // onDone must never erase a successor's replay marker), stops device TTS
  // on the cap path, and resolves the completion promise release() waits on.
  const onDoneIdx = mapSrc.indexOf('onDone: () => settleFallback(false)', fallbackIdx);
  assert.ok(
    onDoneIdx !== -1,
    'fallback Speech.speak must pass onDone that settles via settleFallback',
  );
  const settleIdx = mapSrc.indexOf("if (interruptedLineRef.current === text) {", fallbackIdx - 2000);
  assert.ok(
    settleIdx !== -1,
    'settleFallback must clear interruptedLineRef only when it still holds this line',
  );
});

test('map.tsx PCM path clears interruptedLineRef when play() returns done', () => {
  assert.ok(
    mapSrc.includes("if (playResult !== 'interrupted') {"),
    "speak().then must conditionally clear interruptedLineRef based on play() result",
  );
});

test('map.tsx release() has PCM safety-net that replays interrupted line when app is active', () => {
  const releaseIdx = mapSrc.indexOf('const release = () => {');
  assert.ok(releaseIdx !== -1, 'release() must be defined inside speak()');
  const safetyIdx = mapSrc.indexOf("!usedFallback &&", releaseIdx);
  assert.ok(
    safetyIdx !== -1,
    'release() must check !usedFallback before replaying an interrupted PCM line',
  );
  const activeIdx = mapSrc.indexOf("AppState.currentState === 'active'", releaseIdx);
  assert.ok(
    activeIdx !== -1,
    "release() must check AppState.currentState === 'active' before replaying",
  );
  // The interruptedLineRef check and the active check must both be inside release()
  assert.ok(
    safetyIdx < activeIdx,
    '!usedFallback check must precede the AppState.currentState check in release()',
  );
});

test('map.tsx foreground listener captures and clears interruptedLineRef before calling speak (at-most-once)', () => {
  const listenerIdx  = mapSrc.indexOf('appStateForReplayRef');
  assert.ok(listenerIdx !== -1, 'appStateForReplayRef must exist in map.tsx');
  const captureIdx   = mapSrc.indexOf('const line = interruptedLineRef.current;', listenerIdx);
  const clearIdx     = mapSrc.indexOf("interruptedLineRef.current = '';", captureIdx);
  const speakCallIdx = mapSrc.indexOf('speak(line);', clearIdx);
  assert.ok(captureIdx   !== -1, 'foreground listener must capture the line before clearing');
  assert.ok(clearIdx     !== -1, 'foreground listener must clear interruptedLineRef');
  assert.ok(speakCallIdx !== -1, 'foreground listener must call speak(line) after clearing');
  assert.ok(captureIdx < clearIdx,     'capture must come before clear');
  assert.ok(clearIdx   < speakCallIdx, 'clear must come before speak(line)');
});

test('map.tsx foreground listener only replays when navSpeakBusy is false', () => {
  const listenerIdx = mapSrc.indexOf('appStateForReplayRef');
  const guardIdx    = mapSrc.indexOf('!navSpeakBusyRef.current', listenerIdx);
  assert.ok(
    guardIdx !== -1,
    '!navSpeakBusyRef.current must be checked inside the foreground-resume listener',
  );
});

test('audio.ts play() returns done | interrupted (not void)', () => {
  assert.ok(
    audioSrc.includes("Promise<'done' | 'interrupted'>"),
    "PcmCollector.play() must declare return type Promise<'done' | 'interrupted'>",
  );
});

test('audio.ts play() resolves with interrupted when AppState goes to background', () => {
  assert.ok(
    audioSrc.includes("finish('interrupted')"),
    "play() must call finish('interrupted') when AppState changes to background",
  );
  assert.ok(
    audioSrc.includes("nextState === 'background'"),
    "play() must listen for the background AppState transition",
  );
  // 'inactive' is a TRANSIENT state (Control Center / volume pull-down, app
  // switcher swipe) during which audio keeps playing. Treating it as an
  // interruption cut lines off mid-word with a pop and caused a replay loop
  // of the same message. It must NOT trigger finish('interrupted').
  assert.ok(
    !audioSrc.includes("nextState === 'inactive'"),
    "play() must NOT treat the transient 'inactive' state as an interruption",
  );
});

test('audio.ts play() cleans up AppState subscription and timeout on finish', () => {
  assert.ok(
    audioSrc.includes('appStateSub?.remove()'),
    'play() must remove the AppState subscription when done',
  );
  assert.ok(
    audioSrc.includes('clearTimeout(timeoutId)'),
    'play() must clear the safety-net timeout when done',
  );
});

test('audio.ts play() skips AppState listener on web platform', () => {
  assert.ok(
    audioSrc.includes("Platform.OS !== 'web'"),
    "play() must gate the AppState subscription with Platform.OS !== 'web'",
  );
});

// ─── Pure state machine ────────────────────────────────────────────────────
//
// Mirrors the interruption contract from speak() and the foreground listener.
//
// State:
//   interruptedLine  — mirrors interruptedLineRef.current
//   speakBusy        — mirrors navSpeakBusyRef.current
//   appState         — mirrors AppState.currentState
//   usedFallback     — mirrors the local usedFallback flag inside each speak() call
//
// Methods:
//   speakPcm(text, playResult)  — PCM path: play() returns 'done' | 'interrupted'
//   speakFallback(text)         — expo-speech fallback; returns { onDone, onError }
//   onForeground()              — simulates AppState listener firing
//   onRelease(usedFallback)     — simulates .finally(release) running

class SpeakInterruptionMachine {
  interruptedLine = '';
  speakBusy       = false;
  appState: 'active' | 'background' | 'inactive' = 'active';
  replays: string[] = [];

  /** Simulate the foreground AppState listener */
  onForeground(): void {
    this.appState = 'active';
    if (this.interruptedLine && !this.speakBusy) {
      const line = this.interruptedLine;
      this.interruptedLine = ''; // clear BEFORE speak — at-most-once guarantee
      this.replays.push(line);
    }
  }

  /**
   * Simulate release() being called by .finally().
   * usedFallback mirrors the local flag inside speak() — false for PCM path.
   */
  onRelease(usedFallback: boolean): void {
    this.speakBusy = false;
    // PCM path safety-net: if foreground event already fired but was skipped
    // because speakBusy was true, pick it up here.
    if (!usedFallback && this.interruptedLine && this.appState === 'active') {
      const line = this.interruptedLine;
      this.interruptedLine = '';
      this.replays.push(line);
      return;
    }
    // (verdict/pending draining omitted — not relevant to interruption contract)
  }

  /** Simulate the PCM path in speak(): sets busy, sets interruptedLine, plays */
  async speakPcm(text: string, playResult: 'done' | 'interrupted'): Promise<() => void> {
    this.speakBusy = true;
    this.interruptedLine = text;
    const usedFallback = false;
    // Simulate .then() running after play()
    if (playResult !== 'interrupted') {
      this.interruptedLine = '';
    }
    // Return release so the test controls when .finally fires
    return () => this.onRelease(usedFallback);
  }

  /**
   * Simulate the fallback-TTS path.
   * Returns { onDone, onError, release } so the test can call them independently.
   */
  speakFallback(text: string): { onDone: () => void; onError: () => void; release: () => void } {
    this.speakBusy = true;
    this.interruptedLine = text;
    const usedFallback = true;
    const onDone  = () => { this.interruptedLine = ''; };
    const onError = () => { this.interruptedLine = ''; };
    const release = () => this.onRelease(usedFallback);
    return { onDone, onError, release };
  }
}

// ─── PCM path: basic done / interrupted behaviour ────────────────────────────

test('PCM path: play() done clears interruptedLine', async () => {
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('turn left', 'done');
  release();
  assert.strictEqual(m.interruptedLine, '', "play() 'done' must clear interruptedLine");
  assert.strictEqual(m.replays.length, 0, 'no replay for a clean finish');
});

test('PCM path: play() interrupted keeps interruptedLine', async () => {
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('turn left', 'interrupted');
  assert.strictEqual(m.interruptedLine, 'turn left', "play() 'interrupted' must keep interruptedLine");
  release();
});

test('PCM path: foreground after interruption (release already ran) replays once', async () => {
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('take the exit', 'interrupted');
  release(); // release runs before foreground
  m.onForeground();
  assert.strictEqual(m.replays.length, 1, 'replay must fire exactly once');
  assert.strictEqual(m.replays[0], 'take the exit', 'must replay the correct line');
  assert.strictEqual(m.interruptedLine, '', 'interruptedLine must be cleared after replay');
});

test('PCM path: foreground BEFORE release — release() acts as the durable safety net', async () => {
  // This is the key race: app returns to active before .finally(release) runs.
  // The AppState listener skips (speakBusy=true); release() must pick it up.
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('merge left', 'interrupted');
  // App returns to foreground while navSpeakBusy is STILL TRUE
  m.appState = 'active';
  m.onForeground(); // speakBusy is true → listener skips
  assert.strictEqual(m.replays.length, 0, 'foreground listener must skip when speakBusy is true');
  assert.strictEqual(m.interruptedLine, 'merge left', 'line must be preserved for release()');
  // Now release() fires (the .finally resolves)
  release();
  assert.strictEqual(m.replays.length, 1, 'release() must replay the missed line');
  assert.strictEqual(m.replays[0], 'merge left', 'must replay the correct line');
  assert.strictEqual(m.interruptedLine, '', 'interruptedLine cleared by release()');
});

test('PCM path: foreground BEFORE release while app is still in background — no premature replay', async () => {
  // If the app is still backgrounded when release() runs, do NOT replay yet;
  // the foreground listener will fire when the user actually returns.
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('exit in 300m', 'interrupted');
  m.appState = 'background'; // app is still in background
  release(); // release() runs while app is backgrounded
  assert.strictEqual(m.replays.length, 0, 'must not replay while app is still in background');
  assert.strictEqual(m.interruptedLine, 'exit in 300m', 'interruptedLine must be kept for foreground');
  // Now app returns to foreground
  m.speakBusy = false; // release already ran
  m.onForeground();
  assert.strictEqual(m.replays.length, 1, 'replay when app actually returns to foreground');
});

test('PCM path: foreground after normal completion does not replay', async () => {
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('destination on the right', 'done');
  release();
  m.onForeground();
  assert.strictEqual(m.replays.length, 0, 'no replay when audio finished normally');
});

test('PCM path: multiple foreground events replay at most once', async () => {
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('merge left', 'interrupted');
  release();
  m.onForeground();
  m.onForeground(); // second spurious foreground event
  assert.strictEqual(m.replays.length, 1, 'at-most-once: second foreground must not replay');
});

test('PCM path: release() replays at most once even if called twice', async () => {
  const m = new SpeakInterruptionMachine();
  const release = await m.speakPcm('merge left', 'interrupted');
  m.appState = 'active';
  release();
  // Simulate a hypothetical double-release (defensive: should never happen but must be safe)
  m.speakBusy = false; // reset busy so second release isn't blocked
  release();
  assert.strictEqual(m.replays.length, 1, 'release() replay must be idempotent');
});

// ─── Fallback TTS path ────────────────────────────────────────────────────────

test('fallback TTS path: interruptedLine stays set until onDone fires', () => {
  const m = new SpeakInterruptionMachine();
  const { onDone, release } = m.speakFallback('in 500 metres, turn right');
  release(); // release fires almost immediately (streamSpeak resolves fast)
  // interruptedLine should still be set — Speech.speak is still talking
  assert.strictEqual(
    m.interruptedLine,
    'in 500 metres, turn right',
    'interruptedLine must stay set while device TTS is still speaking',
  );
  onDone();
  assert.strictEqual(m.interruptedLine, '', 'onDone must clear interruptedLine');
  assert.strictEqual(m.replays.length, 0, 'no replay needed — TTS finished normally');
});

test('fallback TTS path: foreground while TTS speaking replays the line', () => {
  const m = new SpeakInterruptionMachine();
  const { release } = m.speakFallback('bear right');
  release(); // release fires quickly
  // App backgrounds while Speech.speak is still talking, then returns
  m.onForeground();
  assert.strictEqual(m.replays.length, 1, 'foreground while TTS speaking should replay the line');
});

test('fallback TTS path: onDone before foreground prevents replay', () => {
  const m = new SpeakInterruptionMachine();
  const { onDone, release } = m.speakFallback('continue straight for 2 km');
  release();
  onDone(); // TTS finished before app ever backgrounds
  m.onForeground();
  assert.strictEqual(m.replays.length, 0, 'no replay when device TTS finished before foregrounding');
});

test('fallback TTS path: onError clears interruptedLine (bad line never replayed)', () => {
  const m = new SpeakInterruptionMachine();
  const { onError, release } = m.speakFallback('broken line');
  release();
  onError();
  m.onForeground();
  assert.strictEqual(m.replays.length, 0, 'error path must clear interruptedLine');
});

test('fallback TTS path: release() does NOT replay via PCM safety-net (usedFallback guard)', () => {
  // usedFallback=true means Speech.speak may still be talking — release() must
  // NOT replay or it would double-speak while device TTS is active.
  const m = new SpeakInterruptionMachine();
  const { release } = m.speakFallback('keep left');
  m.appState = 'active'; // app is active
  release(); // release with usedFallback=true
  assert.strictEqual(m.replays.length, 0, 'release() must not replay when usedFallback is true');
  assert.strictEqual(m.interruptedLine, 'keep left', 'interruptedLine must be preserved for Speech.speak onDone/foreground');
});

// ─── Foreground listener guards ───────────────────────────────────────────────

test('foreground listener does nothing when navSpeakBusy is true', async () => {
  const m = new SpeakInterruptionMachine();
  m.interruptedLine = 'old line';
  m.speakBusy = true;
  m.onForeground();
  assert.strictEqual(m.replays.length, 0, 'must not replay while another speak() is in-flight');
  assert.strictEqual(m.interruptedLine, 'old line', 'interruptedLine must be preserved for release()');
});

test('foreground listener does nothing when there is no interrupted line', () => {
  const m = new SpeakInterruptionMachine();
  m.onForeground();
  assert.strictEqual(m.replays.length, 0, 'no replay when nothing was interrupted');
});

// ─── iOS phone-call / Siri interruption during a drive ────────────────────────
//
// When background playback IS allowed (a drive is active), the 'background'
// AppState handler is intentionally skipped so locked-screen navigation keeps
// speaking.  But an incoming phone call causes iOS to suspend the AVAudioSession
// without ever firing didJustFinish — leaving the serializer busy until the
// safety-net timer fires.
//
// Fix: when AppState → 'active' AND _backgroundPlaybackAllowed, poll
// sound.getStatusAsync() and call finish('interrupted') if playback is no
// longer running, so the serializer is released promptly and the next nav
// callout can play.

test('audio.ts background handler is guarded by !_backgroundPlaybackAllowed', () => {
  // The condition must be exactly this so background nav (locked screen) is
  // never cut off — only non-drive backgrounding triggers finish('interrupted').
  assert.ok(
    audioSrc.includes("nextState === 'background' && !_backgroundPlaybackAllowed"),
    "background handler must check !_backgroundPlaybackAllowed so locked-screen nav keeps playing",
  );
});

test('audio.ts PcmCollector polls getStatusAsync when app returns active during a drive', () => {
  // When the phone call ends and AppState → 'active', the handler must call
  // sound.getStatusAsync() and release the serializer if the sound stopped.
  assert.ok(
    audioSrc.includes("nextState === 'active' && _backgroundPlaybackAllowed"),
    "PcmCollector AppState listener must handle active-return when backgroundPlaybackAllowed",
  );
  // getStatusAsync check appears for both PcmCollector and StreamingPcmPlayer
  const firstIdx = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed");
  assert.ok(firstIdx !== -1, 'active-return handler must exist in audio.ts');
  assert.ok(
    audioSrc.includes('getStatusAsync', firstIdx),
    'active-return handler must call getStatusAsync to detect a phone-call-killed sound',
  );
});

test('audio.ts active-return handler calls finish(interrupted) when sound is not playing', () => {
  // The .catch() path must also call finish('interrupted') so a getStatusAsync
  // rejection (unloaded sound) doesn't leave the serializer stuck.
  const activeIdx = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed");
  assert.ok(activeIdx !== -1, 'active-return handler must exist');
  const catchIdx = audioSrc.indexOf(".catch(() => finish('interrupted')", activeIdx);
  assert.ok(
    catchIdx !== -1,
    "active-return handler's .catch must call finish('interrupted') so a rejected getStatusAsync still releases the serializer",
  );
});

test('audio.ts StreamingPcmPlayer also handles active-return with backgroundPlaybackAllowed', () => {
  // Both audio paths (PcmCollector and StreamingPcmPlayer) must release their
  // serialiser on phone-call return — find the second occurrence.
  const first  = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed");
  const second = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed", first + 1);
  assert.ok(
    second !== -1,
    'StreamingPcmPlayer must also contain the active-return handler (two occurrences needed)',
  );
});

test('audio.ts StreamingPcmPlayer active-return sets interrupted flag, calls segmentAbort, and wakes buffer', () => {
  // StreamingPcmPlayer uses an `interrupted` boolean + segmentAbort() +
  // buffer.wake() rather than finish().  segmentAbort() is the critical
  // escape hatch: it immediately resolves the `await new Promise<void>`
  // inside the segment loop so the loop exits without waiting for the
  // per-segment safety-net timer (~30.5 s worst case).
  const first  = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed");
  const second = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed", first + 1);
  assert.ok(second !== -1, 'StreamingPcmPlayer active-return handler must exist');
  const segAbortIdx = audioSrc.indexOf('this.segmentAbort?.()', second);
  assert.ok(
    segAbortIdx !== -1,
    'StreamingPcmPlayer active-return handler must call this.segmentAbort?.() to immediately resolve the in-flight segment promise',
  );
  const wakeIdx = audioSrc.indexOf('this.buffer.wake()', second);
  assert.ok(
    wakeIdx !== -1,
    'StreamingPcmPlayer active-return handler must call this.buffer.wake() to unblock the segment feeder',
  );
});

test('audio.ts StreamingPcmPlayer active-return guards against stale segment snapshot', () => {
  // Race: if the segment finishes naturally between the getStatusAsync
  // snapshot and the callback (currentSound turns over to a new segment),
  // abortSegment must be a no-op so the newly-started next segment is
  // not cut off.  The guard is `currentSound !== snap` → return early.
  const first  = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed");
  const second = audioSrc.indexOf("nextState === 'active' && _backgroundPlaybackAllowed", first + 1);
  assert.ok(second !== -1, 'StreamingPcmPlayer active-return handler must exist');
  const guardIdx = audioSrc.indexOf('currentSound !== snap', second);
  assert.ok(
    guardIdx !== -1,
    'abortSegment must check currentSound !== snap to discard stale getStatusAsync responses and never abort a freshly-started segment',
  );
});

// ─── State machine: phone call during a drive ─────────────────────────────────
//
// During a drive, backgroundPlaybackAllowed = true.  The contract is:
//  1. Going to background does NOT release the serializer (nav keeps playing).
//  2. When iOS kills the audio session (phone call) and the app returns to active,
//     the serializer IS released so the next callout plays promptly.
//  3. If the audio finished normally before the call ended, there is no replay.

class PhoneCallDriveMachine extends SpeakInterruptionMachine {
  /** Mirrors _backgroundPlaybackAllowed */
  backgroundPlaybackAllowed = false;

  /**
   * Simulate the AppState listener in PcmCollector.playNow():
   *   - 'background' + allowed  → no-op (nav keeps playing)
   *   - 'background' + !allowed → finish('interrupted') immediately
   *   - 'active'     + allowed  → poll sound status; if stopped → finish('interrupted')
   */
  onAppStateChange(nextState: 'active' | 'background' | 'inactive', soundIsPlaying: boolean): void {
    if (nextState === 'background' && !this.backgroundPlaybackAllowed) {
      // Normal backgrounding (non-drive) — interrupt immediately.
      this.interruptedLine = this.interruptedLine; // already set by speakPcm
      // Signal interrupted: leave interruptedLine set (release() or foreground replays).
    }
    if (nextState === 'active' && this.backgroundPlaybackAllowed) {
      // Phone-call return: poll sound state.
      if (!soundIsPlaying) {
        // Sound was killed by iOS — release serializer (mirrors finish('interrupted')).
        // interruptedLine stays set; the foreground replay path will pick it up.
        this.speakBusy = false;
        // Replay is handled by the existing foreground listener (onForeground),
        // which runs in the same event loop tick after release.
        if (this.interruptedLine) {
          const line = this.interruptedLine;
          this.interruptedLine = '';
          this.replays.push(line);
        }
      }
      // If sound IS still playing, do nothing — it will finish naturally.
    }
  }
}

test('phone call during drive: going to background does not release serializer', async () => {
  const m = new PhoneCallDriveMachine();
  m.backgroundPlaybackAllowed = true;
  const release = await m.speakPcm('in 500 metres, keep right', 'interrupted');
  m.appState = 'background';
  // Simulate the background AppState event — should be a no-op
  m.onAppStateChange('background', /*soundIsPlaying*/ true);
  assert.ok(m.speakBusy, 'serializer must stay busy when background nav is allowed');
  assert.strictEqual(m.interruptedLine, 'in 500 metres, keep right', 'line preserved for later replay');
  release(); // cleanup
});

test('phone call during drive: app returns active with sound killed → serializer released and line replayed', async () => {
  const m = new PhoneCallDriveMachine();
  m.backgroundPlaybackAllowed = true;
  await m.speakPcm('take the next right', 'interrupted');
  m.appState = 'background';
  // Phone call kills the iOS audio session — sound is no longer playing
  m.onAppStateChange('active', /*soundIsPlaying*/ false);
  assert.strictEqual(m.replays.length, 1, 'line must be replayed once the serializer is released');
  assert.strictEqual(m.replays[0], 'take the next right', 'correct line replayed');
  assert.strictEqual(m.interruptedLine, '', 'interruptedLine cleared after replay');
});

test('phone call during drive: sound still playing when app returns active → no interruption', async () => {
  const m = new PhoneCallDriveMachine();
  m.backgroundPlaybackAllowed = true;
  await m.speakPcm('continue on the motorway for 3 km', 'interrupted');
  m.appState = 'background';
  // Sound is still audible (background nav finished the sentence)
  m.onAppStateChange('active', /*soundIsPlaying*/ true);
  assert.strictEqual(m.replays.length, 0, 'must not interrupt audio that is still playing normally');
});

test('phone call during drive: audio finishes naturally before call ends — no replay needed', async () => {
  const m = new PhoneCallDriveMachine();
  m.backgroundPlaybackAllowed = true;
  // Audio completes before the phone call ends (didJustFinish fires)
  const release = await m.speakPcm('merge left in 200 metres', 'done');
  release();
  // Call ends, app returns active
  m.onAppStateChange('active', /*soundIsPlaying*/ false);
  // play() returned 'done' so interruptedLine was already cleared
  assert.strictEqual(m.replays.length, 0, 'no replay when audio finished normally before call ended');
  assert.strictEqual(m.interruptedLine, '', 'interruptedLine clear after normal completion');
});
