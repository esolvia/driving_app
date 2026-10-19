import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

let audioModeCalls = 0;
let soundCreateCalls = 0;
let fileWriteCalls = 0;
let appStateListenerCalls = 0;

mock.module('react-native', {
  namedExports: {
    Platform: { OS: 'ios', select: (options: any) => options.ios ?? options.default },
    AppState: {
      addEventListener: () => {
        appStateListenerCalls += 1;
        return { remove: () => {} };
      },
    },
  },
});

mock.module('expo-av', {
  namedExports: {
    Audio: {
      setAudioModeAsync: async () => {
        audioModeCalls += 1;
      },
      Sound: {
        createAsync: async () => {
          soundCreateCalls += 1;
          return { sound: {} };
        },
      },
    },
  },
});

mock.module('expo-file-system/legacy', {
  namedExports: {
    cacheDirectory: 'file:///cache/',
    writeAsStringAsync: async () => {
      fileWriteCalls += 1;
    },
    EncodingType: { Base64: 'base64' },
  },
});

const audioPromise = import('../lib/audio');

test('play before add resolves done when end fires empty without touching audio', async () => {
  const { StreamingPcmPlayer } = await audioPromise;
  const player = new StreamingPcmPlayer();
  let settled = false;
  const done = player.play().then((result) => {
    settled = true;
    return result;
  });

  await Promise.resolve();
  assert.equal(settled, false, 'play() must wait while the stream is still open');

  player.end();
  assert.equal(await done, 'done');
  assert.equal(player.hasStarted, false);
  assert.equal(audioModeCalls, 0, 'empty playback must not configure the audio session');
  assert.equal(soundCreateCalls, 0, 'empty playback must not create a native sound');
  assert.equal(fileWriteCalls, 0, 'empty playback must not write an audio file');
  assert.equal(appStateListenerCalls, 0, 'empty playback must not install audio listeners');
});