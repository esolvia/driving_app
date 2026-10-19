/**
 * Calibration-badge refresh contract (task: badge must not go stale).
 *
 * HISTORY: map.tsx once contained an AvatarChips settings component that
 * scanned localStorage (`chroma-thresh-<id>` / `chroma-ratio-<id>`) via a
 * `hasCalibration()` helper and rendered a green `calibrationBadge` dot on
 * tuned avatar chips. That component scanned ONLY on mount, so a driver who
 * adjusted the viewer's chroma sliders and then switched CHARACTER chips
 * without closing the settings panel saw a stale badge until the next open.
 *
 * The component (AvatarChips + hasCalibration) was removed when character
 * selection moved into the companion wizard — chroma calibration now lives
 * exclusively in the api-server viewer page, which re-reads localStorage on
 * every page load, so the stale-badge window no longer exists in the mobile
 * app. Only the orphaned `characterChip` / `calibrationBadge` style entries
 * remain in map.tsx.
 *
 * CONTRACT ENFORCED HERE: if anyone reintroduces a calibration badge that
 * reads localStorage from map.tsx (or any app/components file), these tests
 * fail and force the author to (a) re-scan on every panel open — not just
 * initial mount — or refresh live on slider change, and (b) replace this
 * removal-guard with a real refresh test for the new component.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app', 'map.tsx'), 'utf8');

/** Recursively list .ts/.tsx source files under a directory. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe('calibration badge refresh contract', () => {
  test('AvatarChips / hasCalibration remain removed from map.tsx (mount-only localStorage scan was stale)', () => {
    assert.ok(
      !mapSrc.includes('hasCalibration'),
      'hasCalibration reappeared in map.tsx — its old mount-only localStorage scan left the ' +
        'calibration badge stale until panel close. If reintroducing it, the scan must re-run ' +
        'on every panel open (or live on slider change), and this guard must be replaced with ' +
        'a test asserting that refresh behavior.',
    );
    assert.ok(
      !mapSrc.includes('AvatarChips'),
      'AvatarChips reappeared in map.tsx — add a badge-refresh test (re-scan on reopen or a ' +
        'useEffect dependency that fires on slider change) and retire this removal guard.',
    );
  });

  test('no mobile source component reads the chroma calibration keys', () => {
    // The chroma-thresh/chroma-ratio localStorage keys are owned by the
    // api-server viewer page, which rebuilds its UI from localStorage on
    // every load (no stale window). Any mobile-side reader would need its
    // own refresh story — flag it.
    const files = [
      ...sourceFiles(join(ROOT, 'app')),
      ...sourceFiles(join(ROOT, 'components')),
    ];
    const offenders = files.filter((f) =>
      /chroma-(thresh|ratio)/.test(readFileSync(f, 'utf8')),
    );
    assert.deepEqual(
      offenders,
      [],
      `mobile source now reads chroma calibration keys (${offenders.join(', ')}) — ` +
        'ensure the badge re-scans on every panel open (not just mount) and add a refresh test.',
    );
  });

  test('orphaned calibrationBadge style is not wired to any renderer in map.tsx', () => {
    // styles.calibrationBadge may remain as a leftover definition, but nothing
    // should reference it in JSX — a reference without hasCalibration logic
    // would mean a badge rendering from stale or undefined state.
    const usages = mapSrc.match(/styles\.calibrationBadge/g) ?? [];
    assert.equal(
      usages.length,
      0,
      'styles.calibrationBadge is referenced in map.tsx JSX — the badge is back; ' +
        'add a live-refresh (or reopen-rescan) test for it and retire this guard.',
    );
  });
});
