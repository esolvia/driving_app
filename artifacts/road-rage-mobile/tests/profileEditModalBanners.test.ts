/**
 * Regression coverage for clearing profile-editor banners when the modal opens.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(
  join(__dir, '../components/ProfileEditModal.tsx'),
  'utf8',
);

function getModalOpenSeedBlock(source: string): string {
  const guard = 'if (visible && user) {';
  const start = source.indexOf(guard);
  assert.ok(start !== -1, 'Expected the modal-opening seed guard: if (visible && user) {');

  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }

  assert.fail('Expected the modal-opening seed guard to have a closing brace');
}

describe('ProfileEditModal — banner reset when opening', () => {
  const seedBlock = getModalOpenSeedBlock(src);

  test('clears the prior error inside the visible-user seed guard', () => {
    assert.ok(
      seedBlock.includes("setError('')"),
      "Expected setError('') inside if (visible && user), so an old error is cleared on reopen",
    );
  });

  test('clears the prior success banner inside the visible-user seed guard', () => {
    assert.ok(
      seedBlock.includes('setSuccess(false)'),
      'Expected setSuccess(false) inside if (visible && user), so a prior save confirmation is cleared on reopen',
    );
  });

  test('does not clear banners unconditionally before the visible-user guard', () => {
    const effectStart = src.indexOf('useEffect(() => {');
    const guardStart = src.indexOf('if (visible && user) {', effectStart);
    assert.ok(effectStart !== -1 && guardStart !== -1, 'Expected the modal seed useEffect and visible-user guard');

    const beforeGuard = src.slice(effectStart, guardStart);
    assert.ok(
      !beforeGuard.includes("setError('')") && !beforeGuard.includes('setSuccess(false)'),
      'Banner resets must remain inside if (visible && user), not run unconditionally during edits',
    );
  });
});