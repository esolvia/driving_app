/**
 * Regression coverage for saved-place rename dialogs. User-entered names flow
 * through shared iOS callbacks and direct Android/web modal handlers, so this
 * verifies every path that passes trimmed text to a rename API also rejects
 * blank input before persisting it.
 *
 * Voice-command paths (e.g. `renameByName.newName`, `renameTo` from
 * parseRenameRememberedIntent) pass AI-transcribed text and are intentionally
 * exempt from this guard — they are filtered out by checking that the call
 * site passes the local variable `trimmed` as its argument.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

/**
 * Returns the leading context window for every occurrence of `callExpr` in
 * `src` where the call passes `trimmed` as its last argument (`, trimmed)`).
 * This distinguishes user-input dialog paths from voice-command paths that
 * receive AI-transcribed text directly and need no trim guard.
 */
function userInputCallSites(src: string, callExpr: string, windowBefore = 250): string[] {
  const sites: string[] = [];
  let pos = 0;
  while (true) {
    const idx = src.indexOf(callExpr, pos);
    if (idx === -1) break;
    // Capture the call + enough trailing chars to see the argument list end.
    const callWindow = src.slice(idx, idx + callExpr.length + 80);
    if (callWindow.includes(', trimmed)')) {
      const start = Math.max(0, idx - windowBefore);
      sites.push(src.slice(start, idx + callExpr.length + 80));
    }
    pos = idx + 1;
  }
  return sites;
}

function assertGuarded(sites: string[], renameCall: string, label: string): void {
  assert.ok(
    sites.length > 0,
    `${label}: at least one user-input call site (passing trimmed) must exist`,
  );
  for (const site of sites) {
    // The variable must be produced by trimming user input …
    assert.match(
      site,
      /\.trim\(\)/,
      `${label}: each user-input call site must trim the raw input before calling ${renameCall}`,
    );
    // … and a blank guard must appear between the trim and the rename call.
    assert.match(
      site,
      /if\s*\(!trimmed/,
      `${label}: each user-input call site must reject blank trimmed input before calling ${renameCall}`,
    );
  }
}

test('web favorite rename ignores blank and whitespace-only prompt submissions', () => {
  const sites = userInputCallSites(mapSrc, 'await renameFavorite(');
  assertGuarded(sites, 'renameFavorite', 'applyFavoriteRename');
});

test('web remembered-place rename ignores blank and whitespace-only prompt submissions', () => {
  const sites = userInputCallSites(mapSrc, 'await renameRemembered(');
  assertGuarded(sites, 'renameRemembered', 'applyRememberedRename');
});
