import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const indexSource = readFileSync(join(testDir, '../app/index.tsx'), 'utf8');

test('startup splash remains dark and fades before redirecting', () => {
  assert.match(indexSource, /const splashOpacity = useRef\(new Animated\.Value\(1\)\)\.current/);
  assert.match(indexSource, /toValue:\s*0,\s*\n\s*duration:\s*200/);
  assert.match(indexSource, /fade\.start\(\(\{\s*finished\s*\}\) => \{\s*\n\s*if \(finished\) setRedirectHref\(target\)/);
  assert.match(indexSource, /if \(redirectHref\) return <Redirect href=\{redirectHref\} \/>/);
  assert.match(indexSource, /<View style=\{styles\.root\}[^>]*>\s*\n\s*<Animated\.View style=\{\[styles\.content, \{ opacity: splashOpacity \}\]\}>/);
  assert.match(indexSource, /backgroundColor:\s*'#0a0a0a'/);
});