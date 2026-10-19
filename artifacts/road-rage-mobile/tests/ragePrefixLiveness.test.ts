/**
 * Confirm advance turn quips use the live rage level at the time they speak.
 *
 * Guards two things:
 *
 * 1. BEHAVIOURAL — stepJab() always returns a jab from the pool that matches
 *    the level passed to it.  Running many draws confirms no level bleeds into
 *    another, and that the level-1 and level-3 pools are distinct enough to
 *    make the test meaningful.
 *
 * 2. STRUCTURAL — The action callout in map.tsx calls
 *    `stepJab(rageLevelRef.current)` at the moment of speaking, so a driver
 *    whose rage climbed from 1 → 3 mid-trip hears a level-3 jab.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stepJab, STEP_JABS } from '../lib/nav';
import type { RageLevel } from '../lib/rageConstants';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

const simTickSrc = mapSrc.slice(
  mapSrc.indexOf('const startSimulatedDrive = () =>'),
  mapSrc.indexOf('const startGpsDrive = async () =>'),
);
const navSrc = readFileSync(join(ROOT, 'lib/nav.ts'), 'utf8');
const routeSheetSrc = readFileSync(join(ROOT, 'components/RouteBottomSheet.tsx'), 'utf8');
const gpsCalloutSrc = mapSrc.slice(
  mapSrc.indexOf('// advance turn warnings + lane guidance in GPS mode'),
  mapSrc.indexOf('// Release reroute lock once driver is confirmed back on the new route'),
);

// ── 1. BEHAVIOURAL: stepJab returns from the correct level pool ───────────────

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

describe('stepJab — always returns a jab from the correct level pool', () => {
  for (const level of RAGE_LEVELS) {
    test(`level ${level}: every draw belongs to STEP_JABS[${level}]`, () => {
      const pool = STEP_JABS[level];
      assert.ok(Array.isArray(pool) && pool.length > 0,
        `STEP_JABS[${level}] must be a non-empty array`);
      // 60 draws covers the full pool many times over and catches any index
      // miscalculation that might dip into the wrong level's array.
      for (let i = 0; i < 60; i++) {
        const jab = stepJab(level);
        assert.ok(
          pool.includes(jab),
          `stepJab(${level}) returned "${jab}" which is NOT in STEP_JABS[${level}]. ` +
          `Likely a wrong level was passed or the pool indexing is broken.`,
        );
      }
    });
  }
});

describe('stepJab — level-1 and level-3 pools are distinct', () => {
  test('at least one level-1 jab is absent from the level-3 pool', () => {
    const pool1 = STEP_JABS[1];
    const pool3 = STEP_JABS[3];
    const uniqueToL1 = pool1.filter((j) => !pool3.includes(j));
    assert.ok(
      uniqueToL1.length > 0,
      'STEP_JABS[1] and STEP_JABS[3] are identical — the behavioural tests above ' +
      'would pass even with a stale level, making them meaningless. ' +
      'Add at least one level-specific jab to each pool.',
    );
  });

  test('at least one level-3 jab is absent from the level-1 pool', () => {
    const pool1 = STEP_JABS[1];
    const pool3 = STEP_JABS[3];
    const uniqueToL3 = pool3.filter((j) => !pool1.includes(j));
    assert.ok(
      uniqueToL3.length > 0,
      'STEP_JABS[3] has no jabs exclusive to level 3 — drivers at maximum rage ' +
      'would hear the same calm quip as a level-1 driver. Add furious level-3 jabs.',
    );
  });

  test('drawing many times at level 1 eventually yields a jab absent from level 3', () => {
    const pool3Set = new Set(STEP_JABS[3]);
    let foundDistinct = false;
    for (let i = 0; i < 200; i++) {
      if (!pool3Set.has(stepJab(1))) {
        foundDistinct = true;
        break;
      }
    }
    assert.ok(
      foundDistinct,
      'After 200 draws, stepJab(1) never returned a jab distinct from the level-3 pool. ' +
      'Either the pools are identical or the random draw is broken.',
    );
  });

  test('drawing many times at level 3 eventually yields a jab absent from level 1', () => {
    const pool1Set = new Set(STEP_JABS[1]);
    let foundDistinct = false;
    for (let i = 0; i < 200; i++) {
      if (!pool1Set.has(stepJab(3))) {
        foundDistinct = true;
        break;
      }
    }
    assert.ok(
      foundDistinct,
      'After 200 draws, stepJab(3) never returned a jab distinct from the level-1 pool. ' +
      'Either the pools are identical or the random draw is broken.',
    );
  });
});

describe('stepJab — mid-trip rage escalation simulation', () => {
  test('jab drawn at level 3 belongs to level-3 pool, not level-1 pool', () => {
    // Simulate a driver reaching level 3 before the step callout fires.
    // The callout must draw from the live level.
    const pool1Set = new Set(STEP_JABS[1]);
    const pool3 = STEP_JABS[3];
    let gotLevel3Exclusive = false;
    for (let i = 0; i < 200; i++) {
      const jab = stepJab(3); // callout time: live rage level
      assert.ok(pool3.includes(jab),
        `stepJab(3) returned "${jab}" which is not in STEP_JABS[3] — wrong pool`);
      if (!pool1Set.has(jab)) gotLevel3Exclusive = true;
    }
    assert.ok(
      gotLevel3Exclusive,
      'stepJab(3) never drew a jab exclusive to level-3 after 200 tries — ' +
      'the escalation simulation cannot distinguish level-1 from level-3 output.',
    );
  });
});

// ── 2. STRUCTURAL: action callouts use live rage, route steps do not cache it ──

describe('map.tsx — action callout uses stepJab(rageLevelRef.current)', () => {
  test('stepJab is imported from @/lib/nav in map.tsx', () => {
    assert.ok(
      mapSrc.includes('stepJab,') || mapSrc.includes('stepJab }'),
      'stepJab must be imported in map.tsx so the action callout can call it ' +
      'with the live rage level.',
    );
  });

  test('simulated action callout speaks a line with stepJab(rageLevelRef.current)', () => {
    assert.ok(
      simTickSrc.includes('stepJab(rageLevelRef.current)'),
      'The simulated action callout must call stepJab(rageLevelRef.current) at speak-time ' +
      'so the jab reflects the driver\'s live rage.',
    );
    assert.ok(
      simTickSrc.includes("speak(line, 'nav')"),
      'The simulated action callout must send the rage-jab line to navigation speech.',
    );
  });

  test('route steps do not cache a rage opener', () => {
    assert.ok(
      !navSrc.includes('ragePrefix'),
      'lib/nav.ts must not add a route-calculation-time rage opener to RouteStep.',
    );
    assert.ok(
      !routeSheetSrc.includes('ragePrefix'),
      'RouteBottomSheet must not display a cached rage opener from a route step.',
    );
  });

  test('stepJab import is alongside the other nav helpers', () => {
    // Confirm it is imported from the same @/lib/nav block, not a new import.
    const navImportIdx = mapSrc.indexOf("from '@/lib/nav'");
    assert.ok(navImportIdx !== -1, "'@/lib/nav' import block not found in map.tsx");
    // Scan backwards from the import statement to find the opening brace.
    const blockStart = mapSrc.lastIndexOf('{', navImportIdx);
    assert.ok(blockStart !== -1, 'nav import block opening brace not found');
    const block = mapSrc.slice(blockStart, navImportIdx + 20);
    assert.ok(
      block.includes('stepJab'),
      'stepJab must appear inside the @/lib/nav import block, not as a separate import. ' +
      `Block found: "${block.slice(0, 200)}"`,
    );
  });
});

describe('map.tsx — simulated and GPS maneuver callouts both use the live rage jab', () => {
  test('sim tick speaks its live rage jab inside the action-distance threshold', () => {
    const actionStart = simTickSrc.indexOf('if (!stepPreviewFiredRef.current.has(`${idx}:action`) && distToStep < actionBoundary)');
    assert.ok(actionStart !== -1,
      'The simulated tick must retain an action callout inside actionBoundary.');
    const actionBlock = simTickSrc.slice(actionStart, actionStart + 700);
    assert.ok(
      actionBlock.includes('stepJab(rageLevelRef.current)'),
      'The simulated action callout must draw its jab from the live rage level.',
    );
    assert.ok(
      actionBlock.includes("speak(line, 'nav')"),
      'The simulated-drive action callout must send its rage-jab line to navigation speech.',
    );
  });

  test('GPS tick speaks a live rage jab in its action-tier branch', () => {
    const actionStart = gpsCalloutSrc.indexOf("decision.speak === 'action'");
    assert.ok(actionStart !== -1,
      'The GPS tick must have an action-tier callout for the maneuver threshold.');
    const actionBlock = gpsCalloutSrc.slice(actionStart, actionStart + 700);
    assert.ok(
      actionBlock.includes('stepJab(rageLevelRef.current)'),
      'The GPS action-tier callout must draw its jab from the live rage level.',
    );
    assert.ok(
      actionBlock.includes("speak(line, 'nav')"),
      'The GPS action-tier callout must actually send the rage-jab line to navigation speech.',
    );
  });
});
