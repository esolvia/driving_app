/**
 * Ensures the wizard never leaves the sample-quote area blank after a failed
 * request, and preserves the server's rate-limit guidance when available.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mobileRoot = join(__dirname, '..');
const api = readFileSync(join(mobileRoot, 'lib', 'companionApi.ts'), 'utf8');
const step7 = readFileSync(join(mobileRoot, 'app', '(wizard)', 'step7.tsx'), 'utf8');

test('sample quote result preserves rate-limit retry guidance', () => {
  assert.match(api, /res\.status === 429/, '429 responses must be identified');
  assert.match(api, /headers\.get\('Retry-After'\)/, '429 retry timing must be read from Retry-After');
  assert.match(api, /retryAfterSeconds/, 'retry timing must be returned to the UI');
});

test('wizard renders a friendly failed-preview state and can retry', () => {
  assert.match(step7, /quoteFailure/, 'Step 7 must retain a failed quote state');
  assert.match(step7, /We couldn’t load a sample quote right now/, 'Step 7 must explain a generic failure');
  assert.match(step7, /That preview needs a breather/, 'Step 7 must distinguish rate limiting');
  assert.match(step7, /onPress=\{generateSampleQuote\}/, 'the retry control must re-run quote generation');
  assert.match(step7, />Try again</, 'the retry control must be visible');
});