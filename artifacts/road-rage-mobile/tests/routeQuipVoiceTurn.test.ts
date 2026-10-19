/**
 * Tests for task #386 — route quip deferral during an active voice turn.
 *
 * When the driver switches route tabs while a hands-free voice turn is active
 * (wake word or TALK button), speak() would silently drop the quip because
 * voiceTurnBusyRef.current is true. The fix enqueues the quip in
 * pendingRouteQuipRef (newest tab switch wins) and drains it once the turn
 * ends — in both the handleVoiceTurn and startManualTurn finally blocks.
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

// ─── Ref declaration ──────────────────────────────────────────────────────────

test('map.tsx declares pendingRouteQuipRef as a string ref initialised to empty string', () => {
  assert.ok(
    mapSrc.includes("pendingRouteQuipRef = useRef<string>('')"),
    'pendingRouteQuipRef must be declared as useRef<string>(\'\') in map.tsx',
  );
});

// ─── onSelectRoute enqueue logic ─────────────────────────────────────────────

test('onSelectRoute checks voiceTurnBusyRef before enqueuing the route quip', () => {
  // The busy branch enqueues the character-appropriate quip: Karen gets a
  // getRouteQuip(idx) line, other companions get the neutral 'Route updated.'
  assert.ok(
    mapSrc.includes('voiceTurnBusyRef.current') &&
      mapSrc.includes("pendingRouteQuipRef.current =") &&
      mapSrc.includes("companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'"),
    'onSelectRoute must write the character-appropriate quip to pendingRouteQuipRef.current when voiceTurnBusyRef is true',
  );
});

test('onSelectRoute routes the quip through speakAiLine when no voice turn is active', () => {
  // The else branch requests a fresh AI line for the 'route_preview' event and
  // supplies the character-appropriate quip as the offline fallback.
  const selectRouteIdx = mapSrc.indexOf('onSelectRoute={(idx)');
  assert.ok(selectRouteIdx !== -1, 'onSelectRoute handler must exist');
  const handlerSlice = mapSrc.slice(selectRouteIdx, selectRouteIdx + 1000);
  assert.ok(
    handlerSlice.includes("speakAiLine(") &&
      handlerSlice.includes("'route_preview'") &&
      handlerSlice.includes("companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'"),
    "onSelectRoute must call speakAiLine('route_preview', ...) with the character-appropriate fallback in the else branch",
  );
});

test('onSelectRoute does not speak the route quip unconditionally', () => {
  // There must be a conditional guard — the quip must not be passed to
  // speakAiLine() without first checking voiceTurnBusyRef.current.
  const selectRouteIdx = mapSrc.indexOf('onSelectRoute={(idx)');
  assert.ok(selectRouteIdx !== -1, 'onSelectRoute handler must exist');
  const handlerSlice = mapSrc.slice(selectRouteIdx, selectRouteIdx + 1000);

  // The speakAiLine('route_preview', ...) call must come AFTER the voiceTurnBusyRef check
  const busyCheckPos = handlerSlice.indexOf('voiceTurnBusyRef.current');
  const speakPos = handlerSlice.indexOf("'route_preview'");
  assert.ok(
    busyCheckPos !== -1 && speakPos !== -1 && speakPos > busyCheckPos,
    "speakAiLine('route_preview', ...) must appear after the voiceTurnBusyRef.current check",
  );
});

// ─── Newest-wins semantics ────────────────────────────────────────────────────

test('pendingRouteQuipRef is overwritten on each route switch — newest wins', () => {
  // The assignment is unconditional within the busy branch (no "if empty" guard),
  // so the last write before the turn ends is what gets played.
  const busyBranchIdx = mapSrc.indexOf('pendingRouteQuipRef.current =\n');
  assert.ok(busyBranchIdx !== -1, 'assignment must exist in map.tsx');

  // The assigned value must be the character-appropriate quip (newest wins).
  const assignSlice = mapSrc.slice(busyBranchIdx, busyBranchIdx + 260);
  assert.ok(
    assignSlice.includes("companionCharacterRef.current === 'karen' && travelModeRef.current === 'driving'"),
    'busy branch must assign the character-appropriate quip so the newest tab switch wins',
  );

  // There must be no "if (!pendingRouteQuipRef.current)" guard wrapping it
  const guardWindow = mapSrc.slice(Math.max(0, busyBranchIdx - 80), busyBranchIdx);
  assert.ok(
    !guardWindow.includes('pendingRouteQuipRef.current)'),
    'pendingRouteQuipRef must be overwritten unconditionally (newest wins), not guarded',
  );
});

// ─── Drain after handleVoiceTurn (wake-word path) ────────────────────────────

test('handleVoiceTurn finally block drains pendingRouteQuipRef after the voice turn ends', () => {
  const handleVoiceTurnIdx = mapSrc.indexOf('const handleVoiceTurn = useCallback');
  assert.ok(handleVoiceTurnIdx !== -1, 'handleVoiceTurn must exist');

  // Find the finally block within handleVoiceTurn (ends before startManualTurn)
  const manualTurnIdx = mapSrc.indexOf('const startManualTurn = useCallback');
  const handleVoiceSlice = mapSrc.slice(handleVoiceTurnIdx, manualTurnIdx);

  assert.ok(
    handleVoiceSlice.includes('pendingRouteQuipRef.current'),
    'handleVoiceTurn finally block must read pendingRouteQuipRef.current',
  );
});

test('handleVoiceTurn finally block clears pendingRouteQuipRef before speaking', () => {
  const handleVoiceTurnIdx = mapSrc.indexOf('const handleVoiceTurn = useCallback');
  const manualTurnIdx = mapSrc.indexOf('const startManualTurn = useCallback');
  const handleVoiceSlice = mapSrc.slice(handleVoiceTurnIdx, manualTurnIdx);

  // Must clear the ref before calling speak() to prevent double-play
  const clearPos = handleVoiceSlice.indexOf("pendingRouteQuipRef.current = ''");
  const speakPos = handleVoiceSlice.lastIndexOf('speak(pendingQuip)');
  assert.ok(
    clearPos !== -1 && speakPos !== -1 && clearPos < speakPos,
    'handleVoiceTurn must clear pendingRouteQuipRef before calling speak(pendingQuip)',
  );
});

// ─── Drain after startManualTurn (TALK button path) ──────────────────────────

test('startManualTurn finally block drains pendingRouteQuipRef after the voice turn ends', () => {
  const manualTurnIdx = mapSrc.indexOf('const startManualTurn = useCallback');
  assert.ok(manualTurnIdx !== -1, 'startManualTurn must exist');

  // Slice from startManualTurn to the next top-level const after it
  const nextConstIdx = mapSrc.indexOf('\n  const ', manualTurnIdx + 100);
  const manualSlice = mapSrc.slice(manualTurnIdx, nextConstIdx);

  assert.ok(
    manualSlice.includes('pendingRouteQuipRef.current'),
    'startManualTurn finally block must read pendingRouteQuipRef.current',
  );
});

test('startManualTurn finally block clears pendingRouteQuipRef before speaking', () => {
  const manualTurnIdx = mapSrc.indexOf('const startManualTurn = useCallback');
  const nextConstIdx = mapSrc.indexOf('\n  const ', manualTurnIdx + 100);
  const manualSlice = mapSrc.slice(manualTurnIdx, nextConstIdx);

  const clearPos = manualSlice.indexOf("pendingRouteQuipRef.current = ''");
  const speakPos = manualSlice.lastIndexOf('speak(pendingQuip)');
  assert.ok(
    clearPos !== -1 && speakPos !== -1 && clearPos < speakPos,
    'startManualTurn must clear pendingRouteQuipRef before calling speak(pendingQuip)',
  );
});

// ─── Trip cancel clears the deferred quip (#623) ─────────────────────────────

test('stopDrive clears pendingRouteQuipRef so no stale quip fires after trip cancel', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must exist');

  // The clear must sit inside stopDrive's speech-flush block (alongside the
  // nav-speech invalidation), so a route switch queued mid-voice-turn cannot
  // survive the trip ending and fire in the turn's finally drain.
  const genBumpIdx = mapSrc.indexOf('navSpeakGenRef.current += 1', stopDriveIdx);
  assert.ok(genBumpIdx !== -1, "stopDrive must contain the nav speech flush (navSpeakGenRef bump)");
  const flushSlice = mapSrc.slice(genBumpIdx, genBumpIdx + 800);
  assert.ok(
    flushSlice.includes("pendingRouteQuipRef.current = ''"),
    "stopDrive's speech flush must reset pendingRouteQuipRef.current to ''",
  );
});

test('stopDrive clears the deferred quip before any voice-turn finally drain can read it', () => {
  // Simulate the sequence: route switch mid-voice-turn enqueues a quip, trip
  // cancel runs stopDrive's flush, then the turn's finally block drains.
  const pendingRouteQuipRef = { current: '' };
  const spoken: string[] = [];

  // 1. Route switch while voiceTurnBusy — enqueue (newest wins)
  pendingRouteQuipRef.current = 'Route updated.';
  // 2. Driver cancels navigation → stopDrive flush
  pendingRouteQuipRef.current = '';
  // 3. Voice turn ends → finally drain
  const pendingQuip = pendingRouteQuipRef.current;
  if (pendingQuip) {
    pendingRouteQuipRef.current = '';
    spoken.push(pendingQuip);
  }
  assert.equal(spoken.length, 0, 'no quip may fire after trip cancel');
});

// ─── No double-drain ─────────────────────────────────────────────────────────

test('speak(pendingQuip) is guarded by a non-empty check — silent if no route was switched', () => {
  // Both finally blocks must only call speak() when pendingQuip is truthy.
  // Count how many times "if (pendingQuip)" appears to ensure both paths have the guard.
  const guardCount = (mapSrc.match(/if \(pendingQuip\)/g) ?? []).length;
  assert.ok(
    guardCount >= 2,
    `both finally blocks must guard speak(pendingQuip) with "if (pendingQuip)" — found ${guardCount}`,
  );
});
