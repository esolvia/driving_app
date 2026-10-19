import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { hasCompanionMemoryState } from '../lib/companionMemoryDisplay';

const mapSource = readFileSync(join(import.meta.dirname, '../app/map.tsx'), 'utf8');

test('a count-only legacy memory remains visible and resettable', () => {
  const legacyMemory = { summary: null, tripCount: 3 };
  assert.equal(hasCompanionMemoryState(legacyMemory), true);

  const memoryBranch = mapSource.indexOf('hasCompanionMemoryState(companionMemory) ? (');
  const tripCount = mapSource.indexOf('testID="settings-memory-trip-count"', memoryBranch);
  const emptySummary = mapSource.indexOf('testID="settings-memory-summary-empty"', tripCount);
  const noMemoryBranch = mapSource.indexOf('testID="settings-memory-empty"', emptySummary);
  const resetButton = mapSource.indexOf('testID="settings-forget-memory-btn"', noMemoryBranch);

  assert.notEqual(memoryBranch, -1);
  assert.ok(memoryBranch < tripCount);
  assert.ok(tripCount < emptySummary);
  assert.ok(emptySummary < noMemoryBranch);
  assert.ok(noMemoryBranch < resetButton);
});

test('the successful reset state stays resettable while showing the empty message', () => {
  const clearedMemory = { summary: null, tripCount: 0 };
  assert.equal(hasCompanionMemoryState(clearedMemory), false);
  assert.ok(
    mapSource.includes('setCompanionMemory({ summary: null, tripCount: 0, resetEpoch });'),
    'successful reset must clear both the summary and displayed trip count',
  );
  const emptyState = mapSource.indexOf('testID="settings-memory-empty"');
  const resetButton = mapSource.indexOf('testID="settings-forget-memory-btn"', emptyState);
  assert.ok(emptyState !== -1 && emptyState < resetButton);
});