/**
 * Confirms karen.png renders correctly in the RagerQuoteCard identity row.
 *
 * Two invariants:
 *   1. karen.png exists at the exact path required by the component and is a
 *      valid PNG — a broken/missing asset would silently fall back to the
 *      character-initial placeholder and no one would notice until sharing.
 *   2. The avatar-selection logic correctly routes to the karen image when
 *      avatarThumb is null and the image hasn't errored, and falls back to
 *      the character initial when onError fires (karenFailed = true).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Resolve the asset path relative to the component's require() call:
//   require('../assets/images/karen.png')
// Component lives in artifacts/road-rage-mobile/components/
// Asset lives in  artifacts/road-rage-mobile/assets/images/karen.png
const KAREN_PATH = resolve(
  __dirname,
  '../assets/images/karen.png',
);

// ---------------------------------------------------------------------------
// PNG magic bytes: first 8 bytes of every valid PNG file
// ---------------------------------------------------------------------------
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---------------------------------------------------------------------------
// Mirror of RagerQuoteCard's avatar-selection conditional.
// Returns which branch the component would take given the two state values.
// ---------------------------------------------------------------------------
type AvatarBranch = 'uri-thumb' | 'karen-image' | 'character-initial';

function resolveAvatarBranch(
  avatarThumb: string | null,
  karenFailed: boolean,
): AvatarBranch {
  if (avatarThumb) return 'uri-thumb';
  if (karenFailed) return 'character-initial';
  return 'karen-image';
}

// ---------------------------------------------------------------------------
// Asset existence & integrity
// ---------------------------------------------------------------------------
describe('RagerQuoteCard — karen.png asset', () => {
  test('karen.png exists at the path the component requires', () => {
    assert.ok(
      existsSync(KAREN_PATH),
      `karen.png not found at ${KAREN_PATH}.\n` +
        'RagerQuoteCard uses require("../assets/images/karen.png"); ' +
        'a missing file will silently show the character-initial placeholder on every shared card.',
    );
  });

  test('karen.png has valid PNG magic bytes — not a corrupted or zero-byte file', () => {
    // Skip if file doesn't exist (previous test already catches that)
    if (!existsSync(KAREN_PATH)) return;

    const buf = readFileSync(KAREN_PATH);

    assert.ok(
      buf.length >= 8,
      `karen.png is only ${buf.length} bytes — too small to be a valid PNG.`,
    );

    const header = buf.subarray(0, 8);
    assert.deepEqual(
      header,
      PNG_MAGIC,
      `karen.png does not start with PNG magic bytes.\n` +
        `Expected: ${PNG_MAGIC.toString('hex')}\n` +
        `Got:      ${header.toString('hex')}\n` +
        'The file may be corrupted or accidentally replaced with a non-PNG.',
    );
  });
});

// ---------------------------------------------------------------------------
// Avatar-selection logic (mirrors RagerQuoteCard JSX conditional)
// ---------------------------------------------------------------------------
describe('RagerQuoteCard — avatar selection logic', () => {
  test('shows karen image when avatarThumb is null and image has not errored', () => {
    const branch = resolveAvatarBranch(null, false);
    assert.equal(
      branch,
      'karen-image',
      'Expected the karen-image branch when avatarThumb=null and karenFailed=false.',
    );
  });

  test('shows character-initial fallback when onError fires (karenFailed=true)', () => {
    const branch = resolveAvatarBranch(null, true);
    assert.equal(
      branch,
      'character-initial',
      'Expected the character-initial fallback after karen.png onError fires.',
    );
  });

  test('shows CDN uri-thumb when avatarThumb is provided — karen image is bypassed', () => {
    const branch = resolveAvatarBranch('https://cdn.example.com/thumb.jpg', false);
    assert.equal(
      branch,
      'uri-thumb',
      'Expected the uri-thumb branch when a CDN URL is provided.',
    );
  });

  test('CDN uri-thumb takes priority even if karenFailed is true', () => {
    // avatarThumb check comes first in the conditional, so it always wins
    const branch = resolveAvatarBranch('https://cdn.example.com/thumb.jpg', true);
    assert.equal(
      branch,
      'uri-thumb',
      'avatarThumb should take priority over karenFailed — CDN thumb comes first in the conditional.',
    );
  });
});
