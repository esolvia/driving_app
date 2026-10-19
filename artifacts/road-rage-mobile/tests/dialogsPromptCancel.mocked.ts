import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

mock.module('react-native', {
  namedExports: {
    Alert: { alert: () => {}, prompt: () => {} },
    Platform: { OS: 'web' },
  },
});

test('showPrompt treats a dismissed browser prompt as cancellation', async () => {
  let submitted = 0;
  let cancelled = 0;
  const originalWindow = globalThis.window;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { prompt: () => null },
  });

  try {
    const { showPrompt } = await import('../lib/dialogs');
    showPrompt({
      title: 'Rename',
      defaultValue: 'Saved place',
      onSubmit: () => { submitted += 1; },
      onCancel: () => { cancelled += 1; },
    });
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.equal(cancelled, 1, 'dismissing window.prompt must call onCancel once');
  assert.equal(submitted, 0, 'dismissing window.prompt must not call onSubmit');
});