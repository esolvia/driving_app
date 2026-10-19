import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STREAM_MIN_SEGMENT_BYTES,
  StreamingPcmBuffer,
  findQuietCut,
} from '../lib/streamingPcmBuffer';

const __dir = dirname(fileURLToPath(import.meta.url));

function pcmSample(value: number): number[] {
  const unsigned = value < 0 ? value + 0x10000 : value;
  return [unsigned & 0xff, unsigned >> 8];
}

test('findQuietCut returns an even offset at the quietest PCM16 sample', () => {
  const bytes = new Uint8Array([
    ...pcmSample(300),
    ...pcmSample(200),
    ...pcmSample(1),
    ...pcmSample(0),
    ...pcmSample(100),
  ]);

  const cut = findQuietCut(bytes);
  assert.equal(cut, 8, 'cut must land immediately after the zero-amplitude sample');
  assert.equal(cut % 2, 0, 'PCM16 segment boundaries must remain sample aligned');
});

test('takeSegment preserves the exact post-cut remainder for the next segment', () => {
  const buffer = new StreamingPcmBuffer();
  const prefix = new Uint8Array(STREAM_MIN_SEGMENT_BYTES - 6).fill(0x55);
  const quietAndTail = new Uint8Array([
    ...pcmSample(100),
    ...pcmSample(0),
    0xde,
    0xad,
    0xbe,
    0xef,
  ]);
  const original = new Uint8Array(prefix.length + quietAndTail.length);
  original.set(prefix);
  original.set(quietAndTail, prefix.length);
  buffer.add(original);

  const first = buffer.takeSegment();
  assert.ok(first, 'a buffer at the minimum segment size must produce a segment');
  assert.equal(first.length % 2, 0, 'mid-stream segment must be PCM16 aligned');

  buffer.end();
  const tail = buffer.takeSegment();
  assert.ok(tail, 'the re-queued remainder must flush after end()');

  const reassembled = new Uint8Array(first.length + tail.length);
  reassembled.set(first);
  reassembled.set(tail, first.length);
  assert.deepEqual(
    [...reassembled],
    [...original],
    'splitting and re-queuing must not alter or drop any PCM bytes',
  );
});

test('end drains a final partial segment instead of waiting for the normal threshold', () => {
  const buffer = new StreamingPcmBuffer();
  const tail = new Uint8Array([1, 2, 3, 4, 5, 6]);
  buffer.add(tail);
  assert.equal(buffer.takeSegment(), null, 'short mid-stream tail waits for more audio');

  buffer.end();
  assert.deepEqual(
    [...buffer.takeSegment()!],
    [...tail],
    'end() must flush the exact final partial segment',
  );
  assert.equal(buffer.isEmpty, true, 'tail drain must leave no hidden bytes behind');
});

test('an empty stream waiting to start resolves when end() fires with zero chunks', async () => {
  const buffer = new StreamingPcmBuffer();
  let settled = false;
  const waiting = buffer.waitForStart().then(() => {
    settled = true;
  });

  await Promise.resolve();
  assert.equal(settled, false, 'play-before-add must wait until the stream settles');
  buffer.end();
  await waiting;
  assert.equal(buffer.isEmpty, true, 'empty stream must still have zero queued chunks');
});

test('real StreamingPcmPlayer resolves an empty ended stream without touching audio', () => {
  const target = join(__dir, 'streamingPcmEmpty.mocked.ts');
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-test-module-mocks',
      '--import',
      'tsx',
      '--test',
      '--test-force-exit',
      target,
    ],
    {
      cwd: join(__dir, '..'),
      encoding: 'utf8',
      timeout: 120_000,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('NODE_TEST')),
      ) as NodeJS.ProcessEnv,
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, `mocked empty-stream test failed:\n${output}`);
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
});