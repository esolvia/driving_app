import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const authDir = join(testDir, '../app/(auth)');

const signInSource = readFileSync(join(authDir, 'sign-in.tsx'), 'utf8');
const signUpSource = readFileSync(join(authDir, 'sign-up.tsx'), 'utf8');
const onboardSource = readFileSync(join(authDir, 'onboard.tsx'), 'utf8');

const APP_NAME = 'Navigator from Hell';

function styleBody(source: string, styleName: string): string {
  const start = source.indexOf(`${styleName}: {`);
  assert.notEqual(start, -1, `${styleName} style must be defined`);
  const end = source.indexOf('\n  },', start);
  assert.notEqual(end, -1, `${styleName} style must have a closing brace`);
  return source.slice(start, end);
}

function assertBrandStyle(source: string, styleName: string): void {
  const style = styleBody(source, styleName);
  assert.match(style, /fontFamily:\s*'Inter_700Bold'/);
  assert.match(style, /color:\s*'#ef4444'/);
}

test('reachable auth screens display the Navigator from Hell headline', () => {
  assert.ok(onboardSource.includes(`<Text style={styles.headline}>${APP_NAME}</Text>`));
  assert.ok(signUpSource.includes(`<Text style={styles.brand}>${APP_NAME}</Text>`));
});

test('auth headlines use the established bold Inter and primary red styling', () => {
  assertBrandStyle(onboardSource, 'headline');
  assertBrandStyle(signUpSource, 'brand');
  assertBrandStyle(signInSource, 'brand');
});

test('the branded sign-in route forwards to the returning-user OTP flow', () => {
  assert.ok(signInSource.includes(`>${APP_NAME}</Text>`));
  assert.match(signInSource, /<Redirect href="\/\(auth\)\/sign-up" \/>/);
});