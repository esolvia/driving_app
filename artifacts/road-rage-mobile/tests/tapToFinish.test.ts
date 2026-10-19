/**
 * Tap-to-finish + hand-over indicator tests (#map-tap-talk).
 *
 * Covers the pure decision logic extracted into lib/tapTalkDecision.ts and
 * the end-of-speech tracker behaviour so those paths are verifiable without
 * spinning up the React component.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  decideSingleTapAction,
  decideDoubleTapAction,
  type VoiceTurnState,
  type TapTalkAction,
  type DoubleTapAction,
} from '../lib/tapTalkDecision';
import {
  createEndOfSpeechTracker,
  SILENCE_AFTER_SPEECH_MS,
  NO_SPEECH_TIMEOUT_MS,
} from '../lib/endOfSpeech';

// ---------------------------------------------------------------------------
// decideSingleTapAction — per-state routing
// ---------------------------------------------------------------------------
describe('decideSingleTapAction', () => {
  const cases: Array<[boolean, VoiceTurnState, TapTalkAction]> = [
    // Quiet — no voice turn in progress regardless of indicator state
    [false, 'idle',      'open-mic'],
    [false, 'listening', 'open-mic'], // busy flag is authoritative over state
    [false, 'speaking',  'open-mic'],
    [false, 'thinking',  'open-mic'],
    // She's thinking (transcription / AI request in flight) — hand over
    [true,  'thinking',  'hand-over'],
    // She's speaking — hand over
    [true,  'speaking',  'hand-over'],
    // Driver already owns the mic (green) — tap to finish their turn
    [true,  'listening', 'tap-to-finish'],
  ];

  for (const [isBusy, turn, expected] of cases) {
    test(`busy=${isBusy} voiceTurn=${turn} → ${expected}`, () => {
      assert.equal(decideSingleTapAction(isBusy, turn), expected);
    });
  }

  test('busy=false overrides any voiceTurn value — busy flag is authoritative', () => {
    assert.equal(decideSingleTapAction(false, 'listening'), 'open-mic');
    assert.equal(decideSingleTapAction(false, 'speaking'),  'open-mic');
    assert.equal(decideSingleTapAction(false, 'thinking'),  'open-mic');
  });
});

// ---------------------------------------------------------------------------
// Hand-over during thinking: pendingHandOverRef contract
// ---------------------------------------------------------------------------
describe('hand-over during thinking state contract', () => {
  test('thinking routes to hand-over (not tap-to-finish or open-mic)', () => {
    // The map tap handler uses decideSingleTapAction to pick the branch.
    // During thinking: convoInterruptRef is null (no audio playing), so the
    // handler must NOT call interrupt — it sets pendingHandOverRef instead.
    // This test confirms the decision is correct (implementation is in map.tsx).
    assert.equal(decideSingleTapAction(true, 'thinking'), 'hand-over');
  });

  test('speaking routes to hand-over (convoInterruptRef IS set)', () => {
    assert.equal(decideSingleTapAction(true, 'speaking'), 'hand-over');
  });

  test('both thinking and speaking produce hand-over — same UI outcome', () => {
    // The indicator turns green in both cases; the difference is HOW the
    // interruption is delivered (convoInterruptRef vs pendingHandOverRef).
    const thinkingAction = decideSingleTapAction(true, 'thinking');
    const speakingAction = decideSingleTapAction(true, 'speaking');
    assert.equal(thinkingAction, speakingAction);
  });
});

// ---------------------------------------------------------------------------
// EOS tracker — normal path unaffected by tap-to-finish addition
// ---------------------------------------------------------------------------
describe('endOfSpeechTracker', () => {
  test('returns done once silence gate passes (normal flow unaffected)', () => {
    const tracker = createEndOfSpeechTracker();
    // t=100: speech above threshold — heardSpeech=true, silenceSinceMs=null
    assert.equal(tracker.update(-20, 100), 'continue');
    // t=200: first quiet sample — silenceSinceMs set to 200
    assert.equal(tracker.update(-60, 200), 'continue');
    // t=200+SILENCE_AFTER_SPEECH_MS+10: elapsed since silence onset > gate
    assert.equal(tracker.update(-60, 200 + SILENCE_AFTER_SPEECH_MS + 10), 'done');
  });

  test('returns no_speech when driver never talks (empty tap-to-finish model)', () => {
    const tracker = createEndOfSpeechTracker();
    assert.equal(tracker.update(-60, 0), 'continue');
    assert.equal(tracker.update(-60, NO_SPEECH_TIMEOUT_MS + 1), 'no_speech');
  });

  test('continues during active speech (tap-to-finish bypasses tracker entirely)', () => {
    // The tap-to-finish path exits waitForEndOfSpeech via eosForceFinishRef,
    // BEFORE the tracker ever returns 'done'.  Confirm the tracker itself
    // would return 'continue' at the moment the tap fires mid-utterance —
    // proving the shortcut is the only way to exit early.
    const tracker = createEndOfSpeechTracker();
    assert.equal(tracker.update(-20, 200), 'continue'); // speech heard
    assert.equal(tracker.update(-20, 400), 'continue'); // still speaking
    // tap-to-finish fires here (eosForceFinishRef set); tracker never queried again
    assert.equal(tracker.update(-20, 600), 'continue'); // would still be 'continue'
  });
});

// ---------------------------------------------------------------------------
// Stale force-finish cross-session contract
// ---------------------------------------------------------------------------
describe('eosForceFinishRef cross-session safety', () => {
  // These tests verify the *contract* that listenOnce / listenOnceRaw honour.
  // The actual ref manipulation lives in map.tsx; this suite validates the
  // invariant at the level the decision module can observe.

  test('tap-to-finish only valid when busy=true and voiceTurn=listening', () => {
    // If eosForceFinishRef is stale from a prior session, the ref is cleared
    // at the start of the new listen (before setVoiceTurn('listening')).
    // By the time the indicator goes green again, the ref is clean.
    // This test confirms the state-machine pre-conditions: a stale flag from
    // voiceTurn=idle cannot satisfy the tap-to-finish branch.
    assert.equal(decideSingleTapAction(false, 'idle'), 'open-mic');
    // Stale: busy=true from a prior session lingering, but indicator is idle
    // (this shouldn't happen in practice, but the decision is still safe).
    assert.equal(decideSingleTapAction(true, 'idle'), 'hand-over');
  });

  test('force-finish does not affect the decision function (pure state check)', () => {
    // decideSingleTapAction is stateless — it has no access to eosForceFinishRef.
    // The guard against stale flags is in the imperative tap handler (map.tsx),
    // which checks listenRecRef.current !== null before setting the flag.
    assert.equal(decideSingleTapAction(true, 'listening'), 'tap-to-finish');
    assert.equal(decideSingleTapAction(true, 'listening'), 'tap-to-finish');
  });
});

// ---------------------------------------------------------------------------
// State machine color loop contract
// ---------------------------------------------------------------------------
describe('tap color-loop state machine', () => {
  test('quiet → tap → open-mic (driver initiates)', () => {
    assert.equal(decideSingleTapAction(false, 'idle'), 'open-mic');
  });

  test('she speaks → tap → hand-over → green (convoInterruptRef path)', () => {
    assert.equal(decideSingleTapAction(true, 'speaking'), 'hand-over');
  });

  test('she thinks → tap → hand-over → green (pendingHandOverRef + bargeResolve path)', () => {
    assert.equal(decideSingleTapAction(true, 'thinking'), 'hand-over');
  });

  test('driver green → tap → tap-to-finish → red/thinking (submit now)', () => {
    assert.equal(decideSingleTapAction(true, 'listening'), 'tap-to-finish');
  });
});

// ---------------------------------------------------------------------------
// decideDoubleTapAction — gesture-cooldown guard + action routing
// ---------------------------------------------------------------------------
describe('decideDoubleTapAction', () => {
  const COOLDOWN = 1_200;

  // Gesture guard: too soon after a pan/pinch → summon is blocked, but
  // end-conversation is NOT — on Android the native double-tap zoom stamps
  // the guardrail before our handler runs, so a cooldown-gated end path
  // would never fire (#double-tap-android).
  test('summon blocked when gesture stamp is too recent; end-conversation never blocked', () => {
    assert.equal(decideDoubleTapAction(false, 0,      COOLDOWN), 'blocked');
    assert.equal(decideDoubleTapAction(true,  0,      COOLDOWN), 'end-conversation');
    assert.equal(decideDoubleTapAction(false, 500,    COOLDOWN), 'blocked');
    assert.equal(decideDoubleTapAction(true,  COOLDOWN - 1, COOLDOWN), 'end-conversation');
  });

  // At exactly the boundary (msSinceGesture === gestureCooldownMs), the
  // strict `<` in decideDoubleTapAction means it is NOT blocked — 1.2 s has
  // elapsed and the tap is allowed through.
  test('not blocked at exactly the cooldown boundary (strict < gate)', () => {
    assert.equal(decideDoubleTapAction(false, COOLDOWN, COOLDOWN), 'summon-companion');
    assert.equal(decideDoubleTapAction(true,  COOLDOWN, COOLDOWN), 'end-conversation');
  });

  // One ms before the boundary → summon still blocked (end never is)
  test('summon blocked one ms before the cooldown elapses', () => {
    assert.equal(decideDoubleTapAction(false, COOLDOWN - 1, COOLDOWN), 'blocked');
    assert.equal(decideDoubleTapAction(true,  COOLDOWN - 1, COOLDOWN), 'end-conversation');
  });

  // Voice active → always end-conversation (any of the four busy signals)
  test('end-conversation when any voice channel is active', () => {
    const ms = COOLDOWN + 100;
    assert.equal(decideDoubleTapAction(true,  ms, COOLDOWN), 'end-conversation');
  });

  // All quiet → summon companion
  test('summon-companion when everything is silent', () => {
    const ms = COOLDOWN + 100;
    assert.equal(decideDoubleTapAction(false, ms, COOLDOWN), 'summon-companion');
  });

  // Double tap immediately after a different double tap — msSinceGesture is
  // large (our own double tap does NOT stamp the guardrail), so it should route.
  test('not blocked by our own previous double tap (double tap never stamps guardrail)', () => {
    // Simulated: last gesture was 5 s ago, our double tap just fired.
    // The caller must NOT stamp lastMapGestureAtRef for a double-tap action,
    // so the next double tap still has msSinceGesture > COOLDOWN.
    assert.equal(decideDoubleTapAction(false, 5_000, COOLDOWN), 'summon-companion');
  });
});

// ---------------------------------------------------------------------------
// Double-tap web event-sequence source guards (#double-tap-fix)
//
// Leaflet fires 'click' for each physical click in a double-click sequence
// (two 'click' events total).  The timer-based detection in onMapTalkTap
// therefore already handles web double-taps — no 'dblclick' listener needed.
// Adding a 'dblclick' listener would deliver a THIRD onPress call after the
// double-tap action fires, queuing a stale single-tap action.
// ---------------------------------------------------------------------------
import * as fs from 'node:fs';
import * as path from 'node:path';

const webMapSrc = fs.readFileSync(
  path.resolve(__dirname, '../components/AppMap.web.tsx'),
  'utf8',
);

describe('AppMap.web.tsx double-tap event-sequence guards (#double-tap-fix)', () => {
  test('dblclick listener is NOT registered — would create a third stale onPress call', () => {
    // Any Leaflet `on('dblclick'` listener in AppMap.web would call onPress
    // a third time after the double-tap action has already fired, queuing a
    // spurious single-tap action on the next 300 ms timer tick.
    assert.ok(
      !webMapSrc.includes("on('dblclick'") && !webMapSrc.includes('on("dblclick"'),
      "AppMap.web must NOT register a Leaflet 'dblclick' listener — Leaflet fires 'click' twice for a double-click so the timer-based detection already handles it",
    );
  });

  test('doubleClickZoom is disabled — prevents native Leaflet zoom from racing with the tap handler', () => {
    assert.ok(
      webMapSrc.includes('doubleClickZoom: false'),
      "AppMap.web must pass doubleClickZoom: false to the Leaflet map constructor",
    );
  });
});

// ---------------------------------------------------------------------------
// map.tsx double-tap integration guards (#double-tap-fix)
// ---------------------------------------------------------------------------

describe('map.tsx double-tap integration guards (#double-tap-fix)', () => {
  test('decideDoubleTapAction is imported from tapTalkDecision', () => {
    assert.ok(
      mapSrc.includes('decideDoubleTapAction'),
      'map.tsx must import and call decideDoubleTapAction from tapTalkDecision',
    );
  });

  test('handleMapDoubleTap calls decideDoubleTapAction to pick the action (not inline logic)', () => {
    const fnStart = mapSrc.indexOf('const handleMapDoubleTap = useCallback');
    assert.ok(fnStart !== -1, 'handleMapDoubleTap must be present in map.tsx');
    const fnEnd = mapSrc.indexOf('}, [cancelPendingMapTap', fnStart);
    const fnBody = mapSrc.slice(fnStart, fnEnd);
    assert.ok(
      fnBody.includes('decideDoubleTapAction('),
      'handleMapDoubleTap must delegate the routing decision to decideDoubleTapAction()',
    );
  });

  test('handleMapDoubleTap checks all four busy refs (voiceTurnBusy || navSpeakBusy || activeTurnPlayer || activeNavPlayer)', () => {
    const fnStart = mapSrc.indexOf('const handleMapDoubleTap = useCallback');
    const fnEnd = mapSrc.indexOf('}, [cancelPendingMapTap', fnStart);
    const fnBody = mapSrc.slice(fnStart, fnEnd);
    assert.ok(fnBody.includes('voiceTurnBusyRef.current'),   'must check voiceTurnBusyRef');
    assert.ok(fnBody.includes('navSpeakBusyRef.current'),    'must check navSpeakBusyRef');
    assert.ok(fnBody.includes('activeTurnPlayerRef.current'), 'must check activeTurnPlayerRef');
    assert.ok(fnBody.includes('activeNavPlayerRef.current'), 'must check activeNavPlayerRef');
  });

  test('GestureDetector is used to wrap MapView for reliable double-tap on Android', () => {
    assert.ok(
      mapSrc.includes('GestureDetector') && mapSrc.includes('mapDoubleTapGesture'),
      'GestureDetector with mapDoubleTapGesture must wrap MapView',
    );
  });

  test('zoomTapEnabled={false} disables iOS MapKit double-tap zoom', () => {
    assert.ok(
      mapSrc.includes('zoomTapEnabled={false}'),
      'zoomTapEnabled={false} must be set on MapView to disable iOS MapKit double-tap zoom',
    );
  });
});

// ---------------------------------------------------------------------------
// Integration-level source guards — critical contracts in map.tsx
//
// These tests grep the component source to confirm that the integration-level
// invariants introduced by #map-tap-talk are present and have not been
// accidentally removed. They are intentionally narrow (constant identifiers,
// not full AST shapes) and explicitly documented as source guards so a future
// engineer knows they enforce a runtime contract, not just style.
// (fs/path already imported above for the web-map source guards.)
// ---------------------------------------------------------------------------
const mapSrc = fs.readFileSync(
  path.resolve(__dirname, '../app/map.tsx'),
  'utf8',
);

describe('map.tsx hand-over integration guards', () => {
  test('chatHandOverInterrupt resolves bargeFired immediately (prevents 45s hang during thinking hand-over)', () => {
    // bargeResolve?.('') must appear inside or adjacent to the chatHandOverInterrupt
    // body so a tap during thinking settles the Promise.race promptly.
    assert.ok(
      mapSrc.includes("bargeResolve?.('')"),
      "bargeResolve?.('') must be called in chatHandOverInterrupt to settle the race",
    );
  });

  test('audio callback guards setVoiceTurn(speaking) with !turnHandedOver (prevents green→red flip after hand-over)', () => {
    // Without this guard, late audio chunks from a still-running background
    // stream would flip the indicator from green back to red after hand-over.
    assert.ok(
      mapSrc.includes('!turnHandedOver') && mapSrc.includes("setVoiceTurn('speaking')"),
      '!turnHandedOver guard must be present in the audio callback before setVoiceTurn(speaking)',
    );
  });

  test('runVoiceCommand checks pendingHandOverRef at the very top (before setVoiceTurn thinking) — covers tap during transcribeClip', () => {
    // If the driver taps while the recorder is transcribing (between listenOnceRaw
    // and runVoiceCommand), runVoiceCommand must bail out before setting the
    // amber indicator.  The guard must therefore precede setVoiceTurn('thinking').
    const fnStart  = mapSrc.indexOf('const runVoiceCommand = useCallback');
    const thinkIdx = mapSrc.indexOf("setVoiceTurn('thinking')", fnStart);
    const guardIdx = mapSrc.indexOf('pendingHandOverRef.current', fnStart);
    assert.ok(fnStart   !== -1, 'runVoiceCommand must be present');
    assert.ok(thinkIdx  !== -1, "setVoiceTurn('thinking') must be present");
    assert.ok(guardIdx  !== -1, 'pendingHandOverRef guard must be present in runVoiceCommand');
    assert.ok(
      guardIdx < thinkIdx,
      `pendingHandOverRef check (idx ${guardIdx}) must come BEFORE setVoiceTurn('thinking') (idx ${thinkIdx})`,
    );
  });

  test('runVoiceCommand checks pendingHandOverRef again after companionCacheReadyRef await (covers tap during hydration wait)', () => {
    // A second guard after the async character-cache wait covers any tap that
    // fired during that await. This is the last async point before the streaming
    // pipeline starts, so it is the critical backstop.
    const fnStart      = mapSrc.indexOf('const runVoiceCommand = useCallback');
    const cacheIdx     = mapSrc.indexOf('companionCacheReadyRef.current', fnStart);
    // Find the next pendingHandOverRef check that comes AFTER the cache await
    const guardAfterCache = mapSrc.indexOf('pendingHandOverRef.current', cacheIdx);
    const streamIdx    = mapSrc.indexOf('if (voiceOn || opts?.forceAudio)', fnStart);
    assert.ok(cacheIdx       !== -1, 'companionCacheReadyRef await must exist');
    assert.ok(guardAfterCache !== -1, 'a pendingHandOverRef guard must follow the cache await');
    assert.ok(streamIdx       !== -1, 'streaming branch must exist');
    assert.ok(
      guardAfterCache < streamIdx,
      `pendingHandOverRef guard after cache (idx ${guardAfterCache}) must come BEFORE the streaming branch (idx ${streamIdx})`,
    );
  });

  test('speakAndWait checks pendingHandOverRef BEFORE the muted-reply storage branch (prevents reply from queuing for replay after hand-over)', () => {
    // Critical ordering: pendingHandOverRef must be checked before the
    // `!voiceOn && !forceAudio` muted branch.  If the muted branch runs
    // first, the reply is stored in pendingVoiceTurnReplyRef and replays
    // when voice is re-enabled — violating the hand-over discard contract.
    const handOverIdx = mapSrc.indexOf('if (pendingHandOverRef.current)');
    const mutedIdx    = mapSrc.indexOf('if (!voiceOn && !opts?.forceAudio)');
    assert.ok(handOverIdx !== -1, 'pendingHandOverRef check must exist in speakAndWait');
    assert.ok(mutedIdx    !== -1, 'muted-path branch must exist in speakAndWait');
    assert.ok(
      handOverIdx < mutedIdx,
      `pendingHandOverRef check (idx ${handOverIdx}) must come BEFORE the muted-path branch (idx ${mutedIdx})`,
    );
  });

  test('pendingHandOverRef discard also wipes pendingVoiceTurnReplyRef (no stale replay)', () => {
    // The discard block must clear pendingVoiceTurnReplyRef so any already-stored
    // muted reply from a prior turn cannot resurface after the driver's hand-over.
    assert.ok(
      mapSrc.includes("pendingVoiceTurnReplyRef.current = ''"),
      "pendingVoiceTurnReplyRef.current = '' must appear inside the pendingHandOverRef discard block",
    );
  });

  test('device-TTS fallback re-checks bargeCancelled inside the cache-ready then() (prevents stale speech after hand-over during hydration)', () => {
    // Scenario: server TTS fails → companion cache is still hydrating → driver taps
    // → handOverSignal resolves race → mic opens (driver is green).
    // Hydration completes → .then() fires → Speech.speak must NOT start.
    // Without the guard inside .then(), stale speech overlaps the open driver turn.
    const speakStart = mapSrc.indexOf('const speakAndWait = useCallback');
    // Find the companionCacheReadyRef.then() continuation inside speakAndWait
    const cacheContIdx = mapSrc.indexOf('companionCacheReadyRef.current ?? Promise.resolve()).then', speakStart);
    assert.ok(cacheContIdx !== -1, 'companionCacheReadyRef.then() continuation must exist in speakAndWait');
    // The bargeCancelled re-check must appear inside that .then() block, before Speech.speak(text,
    // Use the actual call signature to skip any comments that mention Speech.speak by name.
    const thenBodyIdx = mapSrc.indexOf('Speech.speak(text,', cacheContIdx);
    const bargeCancelledInsideIdx = mapSrc.indexOf('if (bargeCancelled)', cacheContIdx);
    assert.ok(
      bargeCancelledInsideIdx !== -1 && bargeCancelledInsideIdx < thenBodyIdx,
      'bargeCancelled must be re-checked inside the .then() continuation, before Speech.speak',
    );
  });

  test('speakAndWait handOverInterrupt resolves handOverSignal (prevents 30s watchdog hang for canned/fallback replies)', () => {
    // For intent confirmations and fallback error replies, speakAndWait is used
    // directly (not streamChatWithAudio). Without handOverSignal in the race,
    // a tap stops the player but speakAndWait still waits up to 30s for the
    // TTS stream to complete before the convo loop can re-open the mic.
    assert.ok(
      mapSrc.includes('handOverSignal') && mapSrc.includes('handOverResolve?.()'),
      'handOverSignal must be declared and resolved in speakAndWait\'s handOverInterrupt',
    );
    // Confirm the signal is actually included in the Promise.race
    const speakStart = mapSrc.indexOf('const speakAndWait = useCallback');
    const raceIdx    = mapSrc.indexOf('Promise.race', speakStart);
    const raceEnd    = mapSrc.indexOf(']);', raceIdx);
    const raceBlock  = mapSrc.slice(raceIdx, raceEnd + 3);
    assert.ok(
      raceBlock.includes('handOverSignal'),
      'handOverSignal must be a racing promise inside speakAndWait\'s streamSpeak race',
    );
  });

  test('eosForceFinishRef is cleared at the start of listenOnce (cross-session stale flag protection)', () => {
    // Ensures a force-finish tap from a prior session cannot skip a new listen.
    // Both listenOnce and listenOnceRaw must clear it before setVoiceTurn('listening').
    const forceFinishClearCount = (mapSrc.match(/eosForceFinishRef\.current = false/g) ?? []).length;
    assert.ok(
      forceFinishClearCount >= 3,
      `eosForceFinishRef.current = false must appear at least 3 times ` +
      `(listenOnce, listenOnceRaw, and waitForEndOfSpeech consumption), got ${forceFinishClearCount}`,
    );
  });

  test('tap-to-finish is guarded by listenRecRef being live (prevents early-tap no-op from consuming a stale flag)', () => {
    // The tap handler only sets eosForceFinishRef when listenRecRef.current !== null
    // so a tap that fires during the recorder-startup window is silently ignored.
    assert.ok(
      mapSrc.includes('listenRecRef.current !== null'),
      'listenRecRef.current !== null guard must protect the tap-to-finish branch',
    );
  });
});
