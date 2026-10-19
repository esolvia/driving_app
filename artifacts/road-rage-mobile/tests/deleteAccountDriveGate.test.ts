/**
 * Account deletion is destructive and must never be actionable during a trip,
 * even though Settings remains available for navigation preferences.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const mapSource = readFileSync(join(import.meta.dirname, '../app/map.tsx'), 'utf8');
const deleteButtonTestId = 'testID="map-delete-account-btn"';
const deleteButtonStart = mapSource.indexOf(deleteButtonTestId);

function deleteButtonGate(): string {
  assert.notEqual(deleteButtonStart, -1, 'Settings must retain the Delete Account control when no drive is active');
  const gateStart = mapSource.lastIndexOf("{driveMode === 'none' && (", deleteButtonStart);
  assert.notEqual(gateStart, -1, 'Delete Account must be gated by driveMode === none');
  return mapSource.slice(gateStart, deleteButtonStart);
}

test('Settings does not render Delete Account while a drive is active', () => {
  assert.match(
    deleteButtonGate(),
    /\{driveMode === 'none' && \(\s*<Pressable\s*$/,
    'Delete Account must be absent, not merely visually obscured, during simulated or GPS navigation',
  );
});

test('an open deletion confirmation closes when a drive starts', () => {
  assert.match(
    mapSource,
    /if \(driveMode !== 'none'\) setShowDeleteConfirm\(false\);/,
    'Starting a trip must dismiss a confirmation that was opened before navigation began',
  );
  assert.match(
    mapSource,
    /visible=\{showDeleteConfirm && driveMode === 'none'\}/,
    'The confirmation modal must not be interactive during an active drive',
  );
});