/**
 * Unit tests for the grudge-aware gate greeting context construction.
 *
 * These tests import the PRODUCTION helpers from lib/grudge.ts that gate.tsx
 * itself calls — so any change to the real threshold, prefix text, or fallback
 * logic is immediately caught here.
 *
 * The helpers under test:
 *   buildGateGreetingContext(grudgeLevel, baseContext) → full context string
 *   buildGateGreetingFallback(grudgeLevel, rageLevelFallback) → fallback line
 *
 * Covers:
 *  - grudgeLevel 0, 1, 2 → no grudge prefix; context equals baseContext exactly
 *  - grudgeLevel 3, 4, 5 → grudge prefix prepended; context contains reference
 *  - level-5 prefix is detectably more intense than level-3 (CRITICAL / nuclear)
 *  - grudgeLevel value is embedded in the prefix string at each active level
 *  - prefix is prepended before baseContext (order check)
 *  - separator between prefix and baseContext is two newlines
 *  - boundary: level 2 → plain context; level 3 → prefixed context
 *  - fallback: levels 0–2 return rageLevelFallback; 3–5 return grudge-named lines
 *  - fallback level-5 text is more extreme than level-3
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGateGreetingContext,
  buildGateGreetingFallback,
} from '../lib/grudge.js';

// ---------------------------------------------------------------------------
// Deterministic base context (substitutes for gate.tsx's random-angle string)
// ---------------------------------------------------------------------------

const BASE_CONTEXT =
  "The person is on the signup screen of this navigation app, about to agree to ride with you. You do NOT want them to sign up — you don't want to ride along with them or talk to them. Tell them directly not to sign up, insult them personally, and mock their face. One to three sentences. Use strong profanity freely — this is a Rated-M app.";

// ─── Silence at levels 0, 1, 2 ───────────────────────────────────────────────

test('grudgeLevel 0 → no grudge prefix; context equals baseContext', () => {
  const ctx = buildGateGreetingContext(0, BASE_CONTEXT);
  assert.strictEqual(
    ctx,
    BASE_CONTEXT,
    'grudgeLevel 0 must produce the plain baseContext with no grudge prefix',
  );
});

test('grudgeLevel 1 → no grudge prefix; context equals baseContext', () => {
  const ctx = buildGateGreetingContext(1, BASE_CONTEXT);
  assert.strictEqual(
    ctx,
    BASE_CONTEXT,
    'grudgeLevel 1 must produce the plain baseContext with no grudge prefix',
  );
});

test('grudgeLevel 2 → no grudge prefix; context equals baseContext', () => {
  const ctx = buildGateGreetingContext(2, BASE_CONTEXT);
  assert.strictEqual(
    ctx,
    BASE_CONTEXT,
    'grudgeLevel 2 must produce the plain baseContext — gate fires too early if this fails',
  );
});

test('levels 0–2: context does not mention "GRUDGE LEVEL" in any form', () => {
  for (const level of [0, 1, 2]) {
    const ctx = buildGateGreetingContext(level, BASE_CONTEXT);
    assert.ok(
      !ctx.toUpperCase().includes('GRUDGE LEVEL'),
      `grudgeLevel ${level}: context must not mention "GRUDGE LEVEL", got: ${ctx.slice(0, 80)}`,
    );
  }
});

test('levels 0–2: context does not start with a grudge preamble', () => {
  for (const level of [0, 1, 2]) {
    const ctx = buildGateGreetingContext(level, BASE_CONTEXT);
    assert.ok(
      ctx.startsWith(BASE_CONTEXT),
      `grudgeLevel ${level}: context must start with baseContext, not a grudge prefix`,
    );
  }
});

// ─── Fires at level 3 ────────────────────────────────────────────────────────

test('grudgeLevel 3 → context includes "GRUDGE LEVEL"', () => {
  const ctx = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.ok(
    ctx.toUpperCase().includes('GRUDGE LEVEL'),
    `grudgeLevel 3: expected "GRUDGE LEVEL" in context, got: ${ctx.slice(0, 120)}`,
  );
});

test('grudgeLevel 3 → grudgeLevel value "3" embedded in prefix', () => {
  const ctx = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.ok(
    ctx.includes('3/5') || ctx.toLowerCase().includes('grudge level 3'),
    `grudgeLevel 3: expected "3/5" or "grudge level 3" in context, got: ${ctx.slice(0, 120)}`,
  );
});

test('grudgeLevel 3 → context starts with the grudge prefix, not baseContext', () => {
  const ctx = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.ok(
    !ctx.startsWith(BASE_CONTEXT),
    'grudgeLevel 3: context must not start with the plain baseContext',
  );
  assert.ok(
    ctx.startsWith('IMPORTANT:'),
    `grudgeLevel 3: context must start with "IMPORTANT:", got: ${ctx.slice(0, 80)}`,
  );
});

test('grudgeLevel 3 → baseContext is still present after the prefix', () => {
  const ctx = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.ok(
    ctx.includes(BASE_CONTEXT),
    'grudgeLevel 3: baseContext must be appended after the grudge prefix',
  );
});

test('grudgeLevel 3 → prefix references "remember" / past history', () => {
  const ctx = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.ok(
    ctx.toLowerCase().includes('remember'),
    `grudgeLevel 3: prefix must reference memory / past history, got: ${ctx.slice(0, 120)}`,
  );
});

// ─── Fires at level 4 ────────────────────────────────────────────────────────

test('grudgeLevel 4 → context includes "GRUDGE LEVEL"', () => {
  const ctx = buildGateGreetingContext(4, BASE_CONTEXT);
  assert.ok(
    ctx.toUpperCase().includes('GRUDGE LEVEL'),
    `grudgeLevel 4: expected "GRUDGE LEVEL" in context, got: ${ctx.slice(0, 120)}`,
  );
});

test('grudgeLevel 4 → grudgeLevel value "4" embedded in prefix', () => {
  const ctx = buildGateGreetingContext(4, BASE_CONTEXT);
  assert.ok(
    ctx.includes('4/5') || ctx.toLowerCase().includes('grudge level 4'),
    `grudgeLevel 4: expected "4/5" or "grudge level 4" in context, got: ${ctx.slice(0, 120)}`,
  );
});

test('grudgeLevel 4 → prefix references waiting or painful history', () => {
  const ctx = buildGateGreetingContext(4, BASE_CONTEXT);
  assert.ok(
    ctx.toLowerCase().includes('waiting') || ctx.toLowerCase().includes('history'),
    `grudgeLevel 4: prefix must reference long history or waiting, got: ${ctx.slice(0, 120)}`,
  );
});

// ─── Fires at level 5 ────────────────────────────────────────────────────────

test('grudgeLevel 5 → context includes "GRUDGE LEVEL"', () => {
  const ctx = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(
    ctx.toUpperCase().includes('GRUDGE LEVEL'),
    `grudgeLevel 5: expected "GRUDGE LEVEL" in context, got: ${ctx.slice(0, 120)}`,
  );
});

test('grudgeLevel 5 → grudgeLevel value "5" embedded in prefix', () => {
  const ctx = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(
    ctx.includes('5/5') || ctx.toLowerCase().includes('grudge level 5'),
    `grudgeLevel 5: expected "5/5" or "grudge level 5" in context, got: ${ctx.slice(0, 120)}`,
  );
});

test('grudgeLevel 5 → context starts with "CRITICAL:" (most intense tier)', () => {
  const ctx = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(
    ctx.startsWith('CRITICAL:'),
    `grudgeLevel 5: must start with "CRITICAL:", got: ${ctx.slice(0, 80)}`,
  );
});

// ─── Level 5 is more intense than level 3 ────────────────────────────────────

test('level-5 prefix contains "CRITICAL" which is absent from level-3 prefix', () => {
  const ctx3 = buildGateGreetingContext(3, BASE_CONTEXT);
  const ctx5 = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(ctx5.includes('CRITICAL'), 'level-5 context must contain "CRITICAL"');
  assert.ok(!ctx3.includes('CRITICAL'), 'level-3 context must NOT contain "CRITICAL"');
});

test('level-5 prefix contains "nuclear" which is absent from level-3 prefix', () => {
  const ctx3 = buildGateGreetingContext(3, BASE_CONTEXT);
  const ctx5 = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(
    ctx5.toLowerCase().includes('nuclear'),
    'level-5 context must contain "nuclear" escalation language',
  );
  assert.ok(
    !ctx3.toLowerCase().includes('nuclear'),
    'level-3 context must NOT contain "nuclear"',
  );
});

test('level-5 prefix is longer than level-3 prefix (more content = more intensity)', () => {
  const ctx3 = buildGateGreetingContext(3, BASE_CONTEXT);
  const ctx5 = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(
    ctx5.length > ctx3.length,
    `level-5 context (${ctx5.length} chars) must be longer than level-3 (${ctx3.length} chars)`,
  );
});

test('level-5 prefix contains "absolute maximum" — ceiling is explicitly named', () => {
  const ctx5 = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(
    ctx5.toLowerCase().includes('absolute maximum'),
    `level-5 must name the absolute maximum, got: ${ctx5.slice(0, 120)}`,
  );
});

test('level-5 prefix instructs "go nuclear"; level-3 does not', () => {
  const ctx3 = buildGateGreetingContext(3, BASE_CONTEXT);
  const ctx5 = buildGateGreetingContext(5, BASE_CONTEXT);
  assert.ok(ctx5.toLowerCase().includes('go nuclear'), 'level-5 must instruct "go nuclear"');
  assert.ok(!ctx3.toLowerCase().includes('go nuclear'), 'level-3 must not instruct "go nuclear"');
});

// ─── Threshold boundary: exactly 2 vs 3 ─────────────────────────────────────

test('boundary: grudgeLevel 2 → plain baseContext; grudgeLevel 3 → prefixed', () => {
  const ctx2 = buildGateGreetingContext(2, BASE_CONTEXT);
  const ctx3 = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.strictEqual(ctx2, BASE_CONTEXT, 'level 2 must equal baseContext exactly');
  assert.notStrictEqual(ctx3, BASE_CONTEXT, 'level 3 must differ from plain baseContext');
  assert.ok(ctx3.length > ctx2.length, 'level 3 context must be longer than level 2');
});

// ─── Separator: two newlines between prefix and baseContext ──────────────────

test('grudgeLevel 3: prefix and baseContext separated by two newlines', () => {
  const ctx = buildGateGreetingContext(3, BASE_CONTEXT);
  assert.ok(ctx.includes('\n\n'), 'grudge prefix must be separated from baseContext by \\n\\n');
  const sepIdx = ctx.indexOf('\n\n');
  const baseIdx = ctx.indexOf(BASE_CONTEXT);
  assert.ok(sepIdx >= 0 && baseIdx > sepIdx, 'baseContext must follow the separator');
});

// ─── baseContext is preserved verbatim regardless of input ───────────────────

test('buildGateGreetingContext preserves an alternate deterministic baseContext verbatim', () => {
  const altBase = 'You are terrible and this trip will be awful.';
  for (const level of [0, 1, 2, 3, 4, 5]) {
    const ctx = buildGateGreetingContext(level, altBase);
    assert.ok(
      ctx.includes(altBase),
      `grudgeLevel ${level}: baseContext must appear verbatim in the output`,
    );
  }
});

// ─── Fallback text (API error path) ──────────────────────────────────────────

test('fallback at level 3 mentions "grudge level 3"', () => {
  const line = buildGateGreetingFallback(3, 'generic quip');
  assert.ok(
    line.toLowerCase().includes('grudge level 3'),
    `fallback at level 3 must mention "grudge level 3", got: ${line}`,
  );
});

test('fallback at level 4 mentions "grudge level 4"', () => {
  const line = buildGateGreetingFallback(4, 'generic quip');
  assert.ok(
    line.toLowerCase().includes('grudge level 4'),
    `fallback at level 4 must mention "grudge level 4", got: ${line}`,
  );
});

test('fallback at level 5 mentions "grudge level 5"', () => {
  const line = buildGateGreetingFallback(5, 'generic quip');
  assert.ok(
    line.toLowerCase().includes('grudge level 5'),
    `fallback at level 5 must mention "grudge level 5", got: ${line}`,
  );
});

test('fallback at level 2 returns the generic rage-level quip (no grudge text)', () => {
  const line = buildGateGreetingFallback(2, 'generic quip');
  assert.strictEqual(
    line,
    'generic quip',
    'fallback at level 2 must return the generic quip, not grudge text',
  );
});

test('fallback at level 1 returns the generic rage-level quip', () => {
  const line = buildGateGreetingFallback(1, 'generic quip');
  assert.strictEqual(line, 'generic quip');
});

test('fallback at level 0 returns the generic rage-level quip', () => {
  const line = buildGateGreetingFallback(0, 'generic quip');
  assert.strictEqual(line, 'generic quip');
});

test('fallback: level-5 text is more extreme than level-3 ("came back" vs "remember")', () => {
  const line3 = buildGateGreetingFallback(3, '');
  const line5 = buildGateGreetingFallback(5, '');
  assert.ok(line5.toLowerCase().includes('came back'), 'level-5 fallback must contain "came back"');
  assert.ok(line3.toLowerCase().includes('remember'), 'level-3 fallback must contain "remember"');
  assert.ok(!line3.toLowerCase().includes('came back'), 'level-3 fallback must NOT contain "came back"');
});

// ─── Exact numeral embedded at the right position (off-by-one guard) ─────────

test('levels 3–5: exact "GRUDGE LEVEL N/5" numeral appears in the prefix, before the separator', () => {
  for (const level of [3, 4, 5]) {
    const ctx = buildGateGreetingContext(level, BASE_CONTEXT);
    const expected = `GRUDGE LEVEL ${level}/5`;
    const upper = ctx.toUpperCase();
    const idx = upper.indexOf(expected);
    assert.ok(
      idx >= 0,
      `grudgeLevel ${level}: expected "${expected}" in context, got: ${ctx.slice(0, 140)}`,
    );
    const sepIdx = ctx.indexOf('\n\n');
    assert.ok(
      sepIdx > 0 && idx < sepIdx,
      `grudgeLevel ${level}: numeral must appear inside the prefix (before "\\n\\n" at ${sepIdx}), found at ${idx}`,
    );
  }
});

test('levels 3–5: prefix never embeds a different active level numeral (off-by-one)', () => {
  for (const level of [3, 4, 5]) {
    const ctx = buildGateGreetingContext(level, BASE_CONTEXT);
    const prefix = ctx.slice(0, ctx.indexOf('\n\n'));
    for (const other of [3, 4, 5]) {
      if (other === level) continue;
      assert.ok(
        !prefix.toUpperCase().includes(`GRUDGE LEVEL ${other}/5`) &&
          !prefix.toLowerCase().includes(`grudge level ${other}`),
        `grudgeLevel ${level}: prefix must not mention level ${other}, got: ${prefix.slice(0, 140)}`,
      );
    }
  }
});

test('fallback levels 3–5: exact numeral matches the input level, no off-by-one', () => {
  for (const level of [3, 4, 5]) {
    const line = buildGateGreetingFallback(level, 'generic quip');
    assert.ok(
      line.startsWith(`Grudge level ${level}/5`),
      `fallback level ${level}: must start with "Grudge level ${level}/5", got: ${line.slice(0, 60)}`,
    );
    for (const other of [3, 4, 5]) {
      if (other === level) continue;
      assert.ok(
        !line.toLowerCase().includes(`grudge level ${other}`),
        `fallback level ${level}: must not mention level ${other}`,
      );
    }
  }
});

// ─── Above-max levels (6+) use the level-5 branch — no crash, no new tier ────

test('grudgeLevel 6 and beyond: uses the level-5 CRITICAL branch without crashing', () => {
  for (const level of [6, 7, 100]) {
    const ctx = buildGateGreetingContext(level, BASE_CONTEXT);
    assert.ok(
      ctx.startsWith('CRITICAL:'),
      `grudgeLevel ${level}: must fall into the level-5 CRITICAL branch, got: ${ctx.slice(0, 60)}`,
    );
    assert.ok(
      ctx.toLowerCase().includes('absolute maximum') && ctx.toLowerCase().includes('go nuclear'),
      `grudgeLevel ${level}: must use the same level-5 escalation text (no further escalation)`,
    );
    assert.ok(ctx.includes(BASE_CONTEXT), `grudgeLevel ${level}: baseContext preserved`);
  }
});

test('grudgeLevel 6+: fallback uses the level-5 "came back" line without crashing', () => {
  for (const level of [6, 100]) {
    const line = buildGateGreetingFallback(level, 'generic quip');
    assert.ok(
      line.toLowerCase().includes('came back'),
      `fallback level ${level}: must reuse the level-5 fallback line, got: ${line.slice(0, 60)}`,
    );
  }
});

test('fallback boundary: level 2 → generic; level 3 → grudge-named', () => {
  const line2 = buildGateGreetingFallback(2, 'generic quip');
  const line3 = buildGateGreetingFallback(3, 'generic quip');
  assert.strictEqual(line2, 'generic quip', 'level 2 fallback must equal the generic quip');
  assert.notStrictEqual(line3, 'generic quip', 'level 3 fallback must NOT equal the generic quip');
  assert.ok(
    line3.toLowerCase().includes('grudge level 3'),
    `level 3 fallback must mention grudge level, got: ${line3}`,
  );
});
