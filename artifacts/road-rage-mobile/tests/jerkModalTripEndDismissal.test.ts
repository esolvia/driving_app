/**
 * Regression coverage for the jerk report modal at trip end.
 *
 * The END NAVIGATION control is intentionally disabled while the modal is
 * open, but GPS arrival and unmount cleanup call stopDrive directly. That
 * cleanup must dismiss the modal too, otherwise it can remain permanently
 * visible after navigation returns to idle.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('stopDrive dismisses the jerk report modal when navigation ends', () => {
  const stopDriveStart = mapSrc.indexOf('const stopDrive = useCallback(');
  const stopDriveEnd = mapSrc.indexOf('\n  const stopDriveOnUnmountRef', stopDriveStart);

  assert.ok(stopDriveStart >= 0 && stopDriveEnd > stopDriveStart, 'stopDrive body must be present');

  const stopDriveBody = mapSrc.slice(stopDriveStart, stopDriveEnd);
  assert.match(
    stopDriveBody,
    /setShowJerkModal\(false\)\s*;/,
    'stopDrive must close JerkReportModal so GPS arrival or cleanup cannot leave it stuck on the idle map',
  );
});