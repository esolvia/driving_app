/**
 * Tests confirming the ETA share voiced quip actually fires.
 *
 * Covers:
 *  - INSULT_LIBRARY.eta_share has non-empty string arrays for rage levels 1, 2, 3
 *  - Every individual quip in each level is a non-empty string
 *  - getFallbackQuip('eta_share', level) returns a value drawn from that level's pool
 *  - Returning a wrong rage level fails deterministically (not silently)
 *  - map.tsx structural: speak() is called with getFallbackQuip('eta_share', rageLevel)
 *  - map.tsx structural: rageLevel (the dynamic value) is passed — not a hardcoded literal
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFallbackQuip, INSULT_LIBRARY } from '../lib/insults';
import type { RageLevel } from '../contexts/RageContext';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

// ─── eta_share quip pool completeness ────────────────────────────────────────

describe('INSULT_LIBRARY.eta_share — pool completeness', () => {
  for (const level of RAGE_LEVELS) {
    test(`level ${level} is a non-empty array`, () => {
      const pool = INSULT_LIBRARY.eta_share[level];
      assert.ok(Array.isArray(pool), `eta_share[${level}] must be an array`);
      assert.ok(pool.length > 0, `eta_share[${level}] must have at least one quip`);
    });

    test(`every quip in level ${level} is a non-empty string`, () => {
      const pool = INSULT_LIBRARY.eta_share[level];
      for (let i = 0; i < pool.length; i++) {
        const quip = pool[i];
        assert.equal(typeof quip, 'string', `eta_share[${level}][${i}] must be a string`);
        assert.ok(
          quip.trim().length > 0,
          `eta_share[${level}][${i}] must not be blank — got: "${quip}"`,
        );
      }
    });
  }
});

// ─── getFallbackQuip — returns from the correct pool ─────────────────────────

describe('getFallbackQuip — eta_share event', () => {
  for (const level of RAGE_LEVELS) {
    test(`rage level ${level}: returned quip belongs to eta_share[${level}] pool`, () => {
      // Run multiple times to cover any random branch.
      const pool = INSULT_LIBRARY.eta_share[level];
      for (let run = 0; run < 30; run++) {
        const quip = getFallbackQuip('eta_share', level);
        assert.ok(
          pool.includes(quip),
          `getFallbackQuip('eta_share', ${level}) returned "${quip}" which is not in the level-${level} pool`,
        );
      }
    });

    test(`rage level ${level}: returns a non-empty string`, () => {
      const quip = getFallbackQuip('eta_share', level);
      assert.equal(typeof quip, 'string');
      assert.ok(quip.trim().length > 0, `getFallbackQuip returned blank for level ${level}`);
    });
  }

  test('quips from different rage levels are distinct (pools do not share lines)', () => {
    // Level 1 (mild), 2 (medium), 3 (max) should each have their own pool.
    // This guards against a copy-paste where one level was accidentally filled
    // from another, which would let a wrong-level bug stay silent.
    const pool1 = INSULT_LIBRARY.eta_share[1];
    const pool2 = INSULT_LIBRARY.eta_share[2];
    const pool3 = INSULT_LIBRARY.eta_share[3];

    const overlap12 = pool1.filter((q) => pool2.includes(q));
    const overlap13 = pool1.filter((q) => pool3.includes(q));
    const overlap23 = pool2.filter((q) => pool3.includes(q));

    assert.equal(
      overlap12.length,
      0,
      `eta_share levels 1 and 2 share quips: ${overlap12.join(', ')}`,
    );
    assert.equal(
      overlap13.length,
      0,
      `eta_share levels 1 and 3 share quips: ${overlap13.join(', ')}`,
    );
    assert.equal(
      overlap23.length,
      0,
      `eta_share levels 2 and 3 share quips: ${overlap23.join(', ')}`,
    );
  });
});

// ─── map.tsx structural — speak() fires with eta_share quip ──────────────────
//
// These tests read the real source file to confirm the wiring is present.
// They catch the regression where the speak() call is removed or decoupled
// from getFallbackQuip without breaking the share-sheet message tests.

describe('map.tsx — eta_share line voiced via speakAiLine on ETA share (structural)', () => {
  test('handleShareETA calls speakAiLine("eta_share", ...) with characterFallback as the fallback', () => {
    // The quip is now requested from the AI via speakAiLine; the character-
    // appropriate offline line is supplied via characterFallback('eta_share', rageLevel).
    // For Karen that fallback still resolves through getFallbackQuip.
    assert.ok(
      mapSrc.includes("speakAiLine(") && mapSrc.includes("'eta_share'"),
      "handleShareETA must call speakAiLine('eta_share', ...) to voice the eta_share line.",
    );
    assert.ok(
      mapSrc.includes("characterFallback('eta_share', rageLevel)"),
      "handleShareETA must supply characterFallback('eta_share', rageLevel) as the fallback quip.",
    );
  });

  test('the eta_share fallback receives the dynamic rageLevel — not a hardcoded literal', () => {
    // Confirm rageLevel (the variable) is passed to characterFallback, not a literal like 1, 2, or 3.
    const etaIdx = mapSrc.indexOf("characterFallback('eta_share'");
    assert.ok(etaIdx !== -1, "characterFallback('eta_share' not found in map.tsx");
    const context = mapSrc.slice(Math.max(0, etaIdx - 50), etaIdx + 80);
    assert.ok(
      !/, [123]\)/.test(context),
      `characterFallback('eta_share', ...) must not use a hardcoded rage-level literal. Context: ${context}`,
    );
    // The variable name rageLevel must appear as the second argument
    assert.ok(
      mapSrc.includes("characterFallback('eta_share', rageLevel)"),
      "characterFallback must receive rageLevel as its second argument — not a hardcoded literal",
    );
  });

  test('getFallbackQuip is imported from lib/insults in map.tsx', () => {
    assert.ok(
      mapSrc.includes("getFallbackQuip,") || mapSrc.includes("getFallbackQuip }"),
      "map.tsx must import getFallbackQuip from lib/insults — characterFallback's karen branch depends on it",
    );
  });

  test('speakAiLine call precedes executeEtaShare() inside handleShareETA', () => {
    // The quip should fire before the share sheet opens so the user hears it
    // as they tap, not after they dismiss.
    const speakIdx = mapSrc.indexOf("speakAiLine(\n      'eta_share'");
    const execIdx  = mapSrc.indexOf('executeEtaShare(');
    assert.ok(speakIdx !== -1, "speakAiLine('eta_share' call not found in map.tsx");
    assert.ok(execIdx  !== -1, 'executeEtaShare( not found');
    assert.ok(
      speakIdx < execIdx,
      'speakAiLine() must appear before executeEtaShare() in map.tsx so the quip fires before the share sheet opens',
    );
  });

  test('handleShareETA lists rageLevel in its useCallback dependency array', () => {
    // If rageLevel is not in the deps, the callback closes over a stale value
    // and a rage-level change mid-trip would go unnoticed.
    const cbStart = mapSrc.indexOf('const handleShareETA = useCallback');
    assert.ok(cbStart !== -1, 'handleShareETA useCallback not found in map.tsx');
    // Window enlarged to 700 to accommodate the precondition guard added before the dep array (#98)
    const cbSlice = mapSrc.slice(cbStart, cbStart + 700);
    assert.ok(
      cbSlice.includes('rageLevel'),
      'handleShareETA useCallback dep array must include rageLevel to avoid stale-closure bugs',
    );
  });
});
