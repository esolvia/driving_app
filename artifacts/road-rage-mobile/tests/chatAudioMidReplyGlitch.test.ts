/**
 * Behavioral tests for the combined chat+audio voice-command path when the
 * server hits a mid-reply TTS glitch (Murf failing on sentence 2 after
 * sentence 1 already played).
 *
 * The server's stop-on-failure policy skips later sentences and emits
 * `tts_unavailable`. On the mobile side the rules are:
 *  - processChatAudioEvents must surface every audio chunk, the full reply
 *    text, and the tts_unavailable signal.
 *  - needsSpeakFallback must NOT trigger the speakAndWait fallback when audio
 *    already started — that would double-speak the opening sentence.
 *  - needsSpeakFallback MUST trigger the fallback when no audio ever arrived.
 *
 * Also asserts (source-level) that map.tsx's runVoiceCommand combined path
 * actually gates the fallback on needsSpeakFallback(reply, player.hasStarted).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { strict as assert } from 'node:assert';
import { test, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  processChatAudioEvents,
  needsSpeakFallback,
  type ChatAudioEvent,
} from '../lib/chatAudioEvents.js';

/** Build an AsyncGenerator from a fixed array of SSE event objects. */
async function* fakeStream(events: ChatAudioEvent[]): AsyncGenerator<ChatAudioEvent> {
  for (const evt of events) yield evt;
}

/**
 * A mid-reply glitch stream exactly as the server produces it: sentence 1's
 * audio streamed, sentence 2 failed → tts_unavailable, but ALL reply text
 * still streamed (stop-on-failure never truncates text).
 */
const midReplyGlitchStream = (): ChatAudioEvent[] => [
  { content: 'First one. ' },
  { type: 'audio', data: 'QUFB' }, // sentence 1 audio
  { content: 'Second one. ' },
  { content: 'Third one.' },
  { type: 'tts_unavailable' },
  { done: true } as ChatAudioEvent,
];

describe('processChatAudioEvents — mid-reply TTS glitch', () => {
  test('surfaces audio chunks, full reply text, and the unavailable signal', async () => {
    const audio: string[] = [];
    let unavailable = false;
    const reply = await processChatAudioEvents(
      fakeStream(midReplyGlitchStream()),
      (b64) => audio.push(b64),
      () => {
        unavailable = true;
      },
    );
    assert.equal(reply, 'First one. Second one. Third one.');
    assert.deepEqual(audio, ['QUFB']);
    assert.equal(unavailable, true, 'tts_unavailable must reach the caller');
  });

  test('unavailable signal is optional — omitting the callback does not throw', async () => {
    const reply = await processChatAudioEvents(fakeStream(midReplyGlitchStream()), () => {});
    assert.equal(reply, 'First one. Second one. Third one.');
  });

  test('error events still throw', async () => {
    await assert.rejects(
      processChatAudioEvents(fakeStream([{ content: 'Hi' }, { error: true }]), () => {}),
      /stream error/,
    );
  });
});

describe('needsSpeakFallback — no double-speak after a partial reply', () => {
  test('audio already started → NO fallback (would double-speak sentence 1)', () => {
    assert.equal(needsSpeakFallback('First one. Second one. Third one.', true), false);
  });

  test('no audio ever arrived → fallback fires so the reply is not lost', () => {
    assert.equal(needsSpeakFallback('First one. Second one.', false), true);
  });

  test('empty reply → no fallback regardless of audio state', () => {
    assert.equal(needsSpeakFallback('', false), false);
    assert.equal(needsSpeakFallback('', true), false);
  });
});

// ─── Source-level wiring: map.tsx combined path uses the shared gate ─────────

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

describe('map.tsx runVoiceCommand combined path wiring', () => {
  test('gates the speakAndWait fallback on needsSpeakFallback(reply, player.hasStarted)', () => {
    assert.ok(
      mapSrc.includes('needsSpeakFallback(reply, player.hasStarted)'),
      'map.tsx must gate the fallback on needsSpeakFallback(reply, player.hasStarted)',
    );
  });

  test('imports needsSpeakFallback from the shared chatAudioEvents module', () => {
    assert.ok(
      /import \{ needsSpeakFallback \} from '@\/lib\/chatAudioEvents'/.test(mapSrc),
      'map.tsx must import needsSpeakFallback from @/lib/chatAudioEvents',
    );
  });
});
