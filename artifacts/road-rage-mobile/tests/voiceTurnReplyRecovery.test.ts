/**
 * Tests for the voice-command reply recovery path.
 *
 * When the user mutes while Rager is about to reply to a voice command,
 * speakAndWait stores the text in pendingVoiceTurnReplyRef instead of
 * discarding it silently. Re-enabling voice replays it via speak().
 *
 * This mirrors the pendingVerdictRef / verdict-recovery pattern added in #228.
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
// These read map.tsx directly and fail immediately if a production line is
// removed or mistyped.

test('map.tsx declares pendingVoiceTurnReplyRef as a string ref initialised to empty string', () => {
  assert.ok(
    mapSrc.includes("pendingVoiceTurnReplyRef = useRef<string>('')"),
    'pendingVoiceTurnReplyRef must be declared as useRef<string>(\'\') in map.tsx',
  );
});

test('speakAndWait stores text in pendingVoiceTurnReplyRef when voiceOn is false', () => {
  assert.ok(
    mapSrc.includes('pendingVoiceTurnReplyRef.current = text'),
    'speakAndWait must assign text to pendingVoiceTurnReplyRef.current when voiceOn is false',
  );
});

test('speakAndWait clears pendingVoiceTurnReplyRef before speaking', () => {
  // When voiceOn is true we must clear any stale stored reply before streaming
  assert.ok(
    mapSrc.includes("pendingVoiceTurnReplyRef.current = ''"),
    'speakAndWait must clear pendingVoiceTurnReplyRef.current before streaming audio',
  );
});

test('map.tsx has a recovery useEffect that calls speak() when voiceOn and pendingVoiceTurnReplyRef has content', () => {
  assert.ok(
    mapSrc.includes('pendingVoiceTurnReplyRef.current') &&
      mapSrc.includes('speak(reply)'),
    'recovery useEffect must read pendingVoiceTurnReplyRef and call speak(reply)',
  );
});

test('recovery useEffect clears pendingVoiceTurnReplyRef before replaying', () => {
  // Must clear the ref before speak() so it cannot be replayed twice
  const recoveryIdx = mapSrc.indexOf(
    'Voice-command reply recovery',
  );
  assert.ok(recoveryIdx !== -1, 'recovery comment must exist in map.tsx');

  const clearIdx = mapSrc.indexOf(
    "pendingVoiceTurnReplyRef.current = ''",
    recoveryIdx,
  );
  const speakIdx = mapSrc.indexOf('speak(reply)', recoveryIdx);

  assert.ok(clearIdx !== -1, 'pendingVoiceTurnReplyRef must be cleared inside recovery effect');
  assert.ok(speakIdx !== -1, 'speak(reply) must be called inside recovery effect');
  assert.ok(clearIdx < speakIdx, 'ref must be cleared before speak() is called to prevent double-replay');
});

test('recovery useEffect depends on [voiceOn, speak]', () => {
  const recoveryIdx = mapSrc.indexOf('Voice-command reply recovery');
  assert.ok(recoveryIdx !== -1);

  // The deps array must follow the effect body
  const depsIdx = mapSrc.indexOf('}, [voiceOn, speak]);', recoveryIdx);
  assert.ok(
    depsIdx !== -1,
    'voice-turn reply recovery useEffect must have [voiceOn, speak] in its deps array',
  );
});

// ─── Pure logic tests ────────────────────────────────────────────────────────
// Mirror the speakAndWait + recovery logic as a pure state machine so we can
// drive it without mounting any React UI.

/**
 * Mirrors the relevant parts of MapScreen:
 *   pendingVoiceTurnReplyRef — stores the queued reply text
 *   voiceOn                  — current mute state
 *   speak()                  — observable side-effect (counts calls & captures text)
 *
 * speakAndWait() and recoverIfNeeded() model the useCallback and useEffect bodies.
 */
class VoiceTurnReply {
  private pendingRef = '';
  private voiceOn: boolean;
  readonly spoken: string[] = [];

  constructor(voiceOn: boolean) {
    this.voiceOn = voiceOn;
  }

  /** Models speakAndWait() from map.tsx */
  async speakAndWait(text: string): Promise<void> {
    if (!text) return;
    if (!this.voiceOn) {
      this.pendingRef = text;
      return;
    }
    this.pendingRef = '';
    // Simulate successful audio playback
    this.spoken.push(text);
  }

  /** Models the voice-turn reply recovery useEffect body — call after toggling voiceOn */
  setVoiceOn(value: boolean) {
    this.voiceOn = value;
    // Effect fires on voiceOn change
    if (this.voiceOn && this.pendingRef) {
      const reply = this.pendingRef;
      this.pendingRef = '';
      this.spoken.push(reply); // speak(reply)
    }
  }

  get pending() {
    return this.pendingRef;
  }
}

test('speakAndWait speaks immediately when voice is on', async () => {
  const vm = new VoiceTurnReply(true);
  await vm.speakAndWait('Turn right in 500 feet.');
  assert.deepEqual(vm.spoken, ['Turn right in 500 feet.']);
  assert.equal(vm.pending, '', 'no pending reply when voice was on');
});

test('speakAndWait stores reply when voice is off (mute mid-conversation)', async () => {
  const vm = new VoiceTurnReply(false);
  await vm.speakAndWait('You are hopeless behind the wheel.');
  assert.deepEqual(vm.spoken, [], 'nothing spoken while muted');
  assert.equal(vm.pending, 'You are hopeless behind the wheel.');
});

test('re-enabling voice replays the stored reply', async () => {
  const vm = new VoiceTurnReply(false);
  await vm.speakAndWait('You are hopeless behind the wheel.');
  assert.equal(vm.spoken.length, 0);

  vm.setVoiceOn(true);
  assert.deepEqual(vm.spoken, ['You are hopeless behind the wheel.']);
  assert.equal(vm.pending, '', 'pending ref cleared after replay');
});

test('re-enabling voice with no stored reply does nothing', () => {
  const vm = new VoiceTurnReply(false);
  vm.setVoiceOn(true);
  assert.deepEqual(vm.spoken, []);
  assert.equal(vm.pending, '');
});

test('mute-then-unmute-then-mute: second mute stores latest reply and clears the old one', async () => {
  const vm = new VoiceTurnReply(false);

  // First reply stored while muted
  await vm.speakAndWait('First reply.');
  assert.equal(vm.pending, 'First reply.');

  // Voice re-enabled — replays first reply
  vm.setVoiceOn(true);
  assert.deepEqual(vm.spoken, ['First reply.']);

  // Muted again — second voice command reply stored
  vm.setVoiceOn(false);
  await vm.speakAndWait('Second reply.');
  assert.equal(vm.pending, 'Second reply.');

  // Voice re-enabled — replays second reply
  vm.setVoiceOn(true);
  assert.deepEqual(vm.spoken, ['First reply.', 'Second reply.']);
  assert.equal(vm.pending, '');
});

test('only the latest reply is stored — the previous one is overwritten', async () => {
  const vm = new VoiceTurnReply(false);

  // Two speakAndWait calls while muted (e.g. name command then fallback quip)
  await vm.speakAndWait('First reply.');
  await vm.speakAndWait('Second reply.');

  // Only the second survives (newest wins, same as nav speak queue behaviour)
  assert.equal(vm.pending, 'Second reply.');

  vm.setVoiceOn(true);
  assert.deepEqual(vm.spoken, ['Second reply.']);
});

test('speakAndWait with empty string never stores nor speaks', async () => {
  const vm = new VoiceTurnReply(false);
  await vm.speakAndWait('');
  assert.equal(vm.pending, '');
  assert.equal(vm.spoken.length, 0);
});

test('speakAndWait clears the stored ref when voice is on at call time', async () => {
  const vm = new VoiceTurnReply(false);

  // Store something while muted
  await vm.speakAndWait('Stale reply.');
  assert.equal(vm.pending, 'Stale reply.');

  // Voice re-enabled externally (not via setVoiceOn — simulates direct prop change)
  // Now a new speakAndWait call arrives with voice already on
  (vm as any).voiceOn = true;
  await vm.speakAndWait('Fresh reply while voice is on.');

  // The stale pending must be gone and only the fresh one spoken
  assert.equal(vm.pending, '', 'stale pending cleared by speakAndWait when voiceOn=true');
  assert.deepEqual(vm.spoken, ['Fresh reply while voice is on.']);
});
