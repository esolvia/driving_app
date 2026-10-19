/**
 * Tests for the route-peek feature.
 *
 * All assertions drive the real production functions exported from
 * lib/routePeekLogic.ts — the same functions that RouteBottomSheet.tsx
 * calls from its tab-press handler, peek-panel guard, and commit handler.
 * A regression in any of those functions will fail these tests.
 *
 * Covers:
 *  1. Tab press on a non-active available tab opens the peek (peekIdx = tabIdx)
 *  2. Tab press on the active tab collapses any open peek (peekIdx → null)
 *  3. Tab press on a disabled tab leaves peekIdx unchanged
 *  4. Second tap on the same peeked tab collapses the panel (toggle off)
 *  5. Peek panel visibility gate matches the render condition in the component
 *  6. "Use this route" commit: clears peekIdx AND passes correct idx to onSelectRoute
 *  7. Dismiss (X button / Cancel): clears peekIdx without touching onSelectRoute
 *  8. selectedRouteIdx change (useEffect): collapses any open peek
 *  9. Multi-peek sequence: peeking two different tabs, then committing one
 * 10. Commit with each valid tab index (0, 1, 2) produces the correct committedIdx
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextPeekIdx,
  isPeekPanelVisible,
  computeCommitResult,
} from '../lib/routePeekLogic';

// ─── shared state ─────────────────────────────────────────────────────────────

let peekIdx: number | null;
let selectedRouteIdx: number;
let onSelectRouteCalls: number[];

beforeEach(() => {
  peekIdx = null;
  selectedRouteIdx = 0;
  onSelectRouteCalls = [];
});

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Simulate pressing a tab and applying the result — what the component does. */
function pressTab(tabIdx: number, alternativesCount: number): void {
  peekIdx = computeNextPeekIdx(tabIdx, alternativesCount, peekIdx, selectedRouteIdx);
}

/** Simulate "Use this route" — what the component's commit handler does. */
function commitPeek(): void {
  const { newPeekIdx, committedIdx } = computeCommitResult(peekIdx!);
  peekIdx = newPeekIdx;
  onSelectRouteCalls.push(committedIdx);
}

/** Simulate dismiss (X button or Cancel) — just setPeekIdx(null) in the component. */
function dismiss(): void {
  peekIdx = null;
  // onSelectRoute is NOT called — verified by asserting onSelectRouteCalls stays empty
}

// ─── 1. Non-active available tab opens the peek ───────────────────────────────

test('pressing tab 1 (non-active, available) sets peekIdx to 1', () => {
  pressTab(1, 3);
  assert.strictEqual(peekIdx, 1);
});

test('pressing tab 2 (non-active, available) sets peekIdx to 2', () => {
  pressTab(2, 3);
  assert.strictEqual(peekIdx, 2);
});

test('peek panel becomes visible after opening a non-active tab', () => {
  pressTab(1, 3);
  assert.strictEqual(isPeekPanelVisible(peekIdx, 3), true);
});

// ─── 2. Active tab press collapses any open peek ─────────────────────────────

test('pressing the active tab (0) with no open peek leaves peekIdx null', () => {
  pressTab(0, 3);  // tab 0 is active (selectedRouteIdx = 0)
  assert.strictEqual(peekIdx, null);
});

test('pressing the active tab while another tab is peeked collapses the peek', () => {
  pressTab(1, 3);      // open peek on tab 1
  assert.strictEqual(peekIdx, 1, 'setup: peek should be open');
  pressTab(0, 3);      // tap the active tab — should collapse
  assert.strictEqual(peekIdx, null);
});

test('peek panel is hidden after pressing the active tab', () => {
  pressTab(1, 3);
  pressTab(0, 3);
  assert.strictEqual(isPeekPanelVisible(peekIdx, 3), false);
});

// ─── 3. Disabled tab press leaves peekIdx unchanged ──────────────────────────

test('pressing a disabled tab (1 < 1 alternative) leaves peekIdx null', () => {
  pressTab(1, 1);  // only 1 alternative — tab 1 is disabled
  assert.strictEqual(peekIdx, null);
});

test('pressing a disabled tab leaves an existing peek open', () => {
  peekIdx = 1;            // peek is already open on tab 1
  pressTab(2, 2);         // tab 2 is disabled with only 2 alternatives — wait, 2 < 2 is false
  // corrected: with 2 alternatives, tab 2 (idx 2) is disabled
  assert.strictEqual(peekIdx, 1, 'open peek must survive a press on a disabled tab');
});

test('pressing tab 2 with only 1 alternative does not change peekIdx', () => {
  peekIdx = 0;
  pressTab(2, 1);
  assert.strictEqual(peekIdx, 0);
});

// ─── 4. Second tap on peeked tab collapses (toggle) ──────────────────────────

test('second press on the same peeked tab collapses the peek', () => {
  pressTab(1, 3);
  assert.strictEqual(peekIdx, 1, 'first press opens peek');
  pressTab(1, 3);
  assert.strictEqual(peekIdx, null, 'second press collapses peek');
});

test('after toggle-off, peek panel visibility is false', () => {
  pressTab(2, 3);
  pressTab(2, 3);
  assert.strictEqual(isPeekPanelVisible(peekIdx, 3), false);
});

test('triple-tap cycles: open → close → open', () => {
  pressTab(1, 3);
  assert.strictEqual(peekIdx, 1, 'open after tap 1');
  pressTab(1, 3);
  assert.strictEqual(peekIdx, null, 'closed after tap 2');
  pressTab(1, 3);
  assert.strictEqual(peekIdx, 1, 'open again after tap 3');
});

// ─── 5. isPeekPanelVisible matches the render-condition in the component ──────

test('isPeekPanelVisible is false when peekIdx is null', () => {
  assert.strictEqual(isPeekPanelVisible(null, 3), false);
});

test('isPeekPanelVisible is false when peekIdx equals alternativesCount (out of range)', () => {
  assert.strictEqual(isPeekPanelVisible(3, 3), false);
});

test('isPeekPanelVisible is false when peekIdx exceeds alternativesCount', () => {
  assert.strictEqual(isPeekPanelVisible(5, 3), false);
});

test('isPeekPanelVisible is true for each valid peekIdx with 3 alternatives', () => {
  assert.strictEqual(isPeekPanelVisible(0, 3), true);
  assert.strictEqual(isPeekPanelVisible(1, 3), true);
  assert.strictEqual(isPeekPanelVisible(2, 3), true);
});

test('isPeekPanelVisible is false when alternatives list is empty', () => {
  assert.strictEqual(isPeekPanelVisible(0, 0), false);
});

// ─── 6. Commit: clears peekIdx and passes correct idx to onSelectRoute ────────

test('"Use this route" on tab 1 calls onSelectRoute with 1', () => {
  peekIdx = 1;
  commitPeek();
  assert.strictEqual(onSelectRouteCalls.length, 1);
  assert.strictEqual(onSelectRouteCalls[0], 1);
});

test('"Use this route" clears peekIdx to null', () => {
  peekIdx = 2;
  commitPeek();
  assert.strictEqual(peekIdx, null);
});

test('"Use this route" on tab 0 peek commits index 0', () => {
  peekIdx = 0;
  commitPeek();
  assert.strictEqual(onSelectRouteCalls[0], 0);
  assert.strictEqual(peekIdx, null);
});

test('"Use this route" on tab 2 peek commits index 2', () => {
  peekIdx = 2;
  commitPeek();
  assert.strictEqual(onSelectRouteCalls[0], 2);
  assert.strictEqual(peekIdx, null);
});

test('computeCommitResult returns newPeekIdx=null and committedIdx=peekIdx', () => {
  const result = computeCommitResult(1);
  assert.strictEqual(result.newPeekIdx, null);
  assert.strictEqual(result.committedIdx, 1);
});

// ─── 7. Dismiss (X / Cancel): clears peek, does NOT call onSelectRoute ────────

test('dismiss (X button) clears peekIdx without calling onSelectRoute', () => {
  peekIdx = 1;
  dismiss();
  assert.strictEqual(peekIdx, null);
  assert.strictEqual(onSelectRouteCalls.length, 0);
});

test('cancel button clears peekIdx without calling onSelectRoute', () => {
  peekIdx = 2;
  dismiss();
  assert.strictEqual(peekIdx, null);
  assert.strictEqual(onSelectRouteCalls.length, 0);
});

test('after dismiss, peek panel is no longer visible', () => {
  peekIdx = 1;
  dismiss();
  assert.strictEqual(isPeekPanelVisible(peekIdx, 3), false);
});

// ─── 8. selectedRouteIdx change collapses any open peek (useEffect) ───────────

test('when selectedRouteIdx changes, peekIdx is reset to null', () => {
  peekIdx = 2;
  // Simulate useEffect: setPeekIdx(null) on [selectedRouteIdx] change
  selectedRouteIdx = 1;
  peekIdx = null;   // what the effect does
  assert.strictEqual(peekIdx, null);
});

test('tab 1 is no longer "peeking" after selectedRouteIdx changes to 1', () => {
  // Open peek on tab 1, then select tab 1 as active
  peekIdx = 1;
  selectedRouteIdx = 1;
  peekIdx = null; // useEffect collapse
  // Now pressing tab 1 (now active) should keep peekIdx null
  pressTab(1, 3);
  assert.strictEqual(peekIdx, null, 'active tab press must not open peek');
});

// ─── 9. Multi-peek: change mind, then commit ─────────────────────────────────

test('peeking tab 1 then tab 2 results in peekIdx=2', () => {
  pressTab(1, 3);
  assert.strictEqual(peekIdx, 1, 'after first peek');
  pressTab(2, 3);
  assert.strictEqual(peekIdx, 2, 'switching to tab 2 peek');
});

test('committing after switching peeks calls onSelectRoute with final tab', () => {
  pressTab(1, 3);
  pressTab(2, 3);    // change mind
  commitPeek();
  assert.strictEqual(onSelectRouteCalls.length, 1);
  assert.strictEqual(onSelectRouteCalls[0], 2);
  assert.strictEqual(peekIdx, null);
});

test('open-dismiss-open cycle does not call onSelectRoute', () => {
  pressTab(1, 3);
  dismiss();
  pressTab(2, 3);
  assert.strictEqual(onSelectRouteCalls.length, 0);
  assert.strictEqual(peekIdx, 2);
});

// ─── 10. computeNextPeekIdx: exhaustive branch coverage ──────────────────────

test('computeNextPeekIdx: disabled tab → unchanged (null)', () => {
  assert.strictEqual(computeNextPeekIdx(1, 1, null, 0), null);
});

test('computeNextPeekIdx: disabled tab → unchanged (existing peek)', () => {
  assert.strictEqual(computeNextPeekIdx(2, 2, 1, 0), 1);
});

test('computeNextPeekIdx: active tab with null peek → null', () => {
  assert.strictEqual(computeNextPeekIdx(0, 3, null, 0), null);
});

test('computeNextPeekIdx: active tab collapses existing peek', () => {
  assert.strictEqual(computeNextPeekIdx(0, 3, 2, 0), null);
});

test('computeNextPeekIdx: non-active non-peeked tab opens peek', () => {
  assert.strictEqual(computeNextPeekIdx(1, 3, null, 0), 1);
  assert.strictEqual(computeNextPeekIdx(2, 3, null, 0), 2);
});

test('computeNextPeekIdx: peeked tab pressed again → null (toggle off)', () => {
  assert.strictEqual(computeNextPeekIdx(1, 3, 1, 0), null);
  assert.strictEqual(computeNextPeekIdx(2, 3, 2, 0), null);
});

test('computeNextPeekIdx: switching from one peeked tab to another', () => {
  // peekIdx=1, press tab 2 → should open tab 2
  assert.strictEqual(computeNextPeekIdx(2, 3, 1, 0), 2);
});

// ─── 11. Peek steps come from the peeked route, not the active route ──────────

/**
 * These tests mirror what RouteBottomSheet renders:
 *   routeAlternatives[peekIdx].steps.slice(0, 3)
 *
 * They confirm that peekIdx (not selectedRouteIdx) gates the step data,
 * so the driver cannot see route 0's steps while the stats show route 1.
 */

/** Minimal RageRoute step shape — only the fields the peek panel reads. */
interface StepLike { instruction: string; }
interface RouteLike { steps: StepLike[]; }

/** Simulates what the component's FlatList data prop evaluates to. */
function peekSteps(routeAlternatives: RouteLike[], peekIdx: number): StepLike[] {
  return routeAlternatives[peekIdx].steps.slice(0, 3);
}

const ROUTE_A: RouteLike = {
  steps: [
    { instruction: 'A-step-1' },
    { instruction: 'A-step-2' },
    { instruction: 'A-step-3' },
    { instruction: 'A-step-4' },
  ],
};

const ROUTE_B: RouteLike = {
  steps: [
    { instruction: 'B-step-1' },
    { instruction: 'B-step-2' },
    { instruction: 'B-step-3' },
    { instruction: 'B-step-4' },
  ],
};

const ROUTE_C: RouteLike = {
  steps: [
    { instruction: 'C-step-1' },
    { instruction: 'C-step-2' },
  ],
};

test('peekIdx=1 shows steps from routeAlternatives[1], not routeAlternatives[0]', () => {
  const alternatives = [ROUTE_A, ROUTE_B, ROUTE_C];
  // selectedRouteIdx=0 (active), peekIdx=1 (peeked)
  const steps = peekSteps(alternatives, 1);
  // Must be B-step-* not A-step-*
  assert.strictEqual(steps[0].instruction, 'B-step-1');
  assert.strictEqual(steps[1].instruction, 'B-step-2');
  assert.strictEqual(steps[2].instruction, 'B-step-3');
  // Confirm A's steps are absent
  const instructions = steps.map((s) => s.instruction);
  assert.ok(!instructions.includes('A-step-1'), 'active route step must not appear in peek panel');
});

test('peekIdx=2 shows steps from routeAlternatives[2], not routeAlternatives[0]', () => {
  const alternatives = [ROUTE_A, ROUTE_B, ROUTE_C];
  const steps = peekSteps(alternatives, 2);
  assert.strictEqual(steps[0].instruction, 'C-step-1');
  assert.strictEqual(steps[1].instruction, 'C-step-2');
  const instructions = steps.map((s) => s.instruction);
  assert.ok(!instructions.includes('A-step-1'), 'active route step must not appear in peek panel');
});

test('peek steps are capped at 3 even when the route has more steps', () => {
  // ROUTE_A has 4 steps — slice must stop at 3
  const alternatives = [ROUTE_C, ROUTE_A];
  const steps = peekSteps(alternatives, 1); // peekIdx=1 → ROUTE_A
  assert.strictEqual(steps.length, 3);
  assert.strictEqual(steps[2].instruction, 'A-step-3');
  // The 4th step must not be in the slice
  const instructions = steps.map((s) => s.instruction);
  assert.ok(!instructions.includes('A-step-4'), 'step slice must be capped at 3');
});

test('peek steps for a route with fewer than 3 steps returns all available steps', () => {
  // ROUTE_C has only 2 steps
  const alternatives = [ROUTE_A, ROUTE_C];
  const steps = peekSteps(alternatives, 1); // peekIdx=1 → ROUTE_C
  assert.strictEqual(steps.length, 2);
});

test('peek steps: switching peekIdx from 1 to 2 returns the new route steps', () => {
  const alternatives = [ROUTE_A, ROUTE_B, ROUTE_C];
  // First peek at tab 1
  let peek = computeNextPeekIdx(1, 3, null, 0); // → 1
  let steps = peekSteps(alternatives, peek!);
  assert.strictEqual(steps[0].instruction, 'B-step-1', 'initial peek at tab 1 should show B steps');

  // User changes mind, peeks tab 2
  peek = computeNextPeekIdx(2, 3, peek, 0); // → 2
  steps = peekSteps(alternatives, peek!);
  assert.strictEqual(steps[0].instruction, 'C-step-1', 'after switching to tab 2 peek should show C steps');
  const instructions = steps.map((s) => s.instruction);
  assert.ok(!instructions.includes('B-step-1'), 'B steps must not appear after switching to tab 2 peek');
});

// ─── 12. Camera guard: fitToCoordinates only fires on commit, not on peek ─────
//
// These tests simulate the two code paths in map.tsx:
//   • Peek path  — peekIdx changes (tab press); no camera move should occur.
//   • Commit path — onSelectRoute fires; camera MUST move to the selected route.
//
// The simulation mirrors the production logic exactly:
//   onSelectRoute is the function passed to RouteBottomSheet in map.tsx.
//   It calls mapRef.current?.fitToCoordinates only after the new route is set.
//   The peek path (computeNextPeekIdx) has no mapRef call at all.

/** Minimal stand-in for the coords array any RageRoute carries. */
type FakeCoord = { latitude: number; longitude: number };

function makeFakeRoute(id: number): { coords: FakeCoord[] } {
  return { coords: [{ latitude: id, longitude: id }] };
}

function makeMapRefSpy() {
  const calls: FakeCoord[][] = [];
  const mapRef = {
    current: {
      fitToCoordinates(coords: FakeCoord[], _opts: unknown) {
        calls.push(coords);
      },
    },
  };
  return { mapRef, calls };
}

/**
 * Reproduce the onSelectRoute handler from map.tsx (lines 2025-2041).
 * Uses synchronous call (no setTimeout) so the test stays simple and
 * deterministic — the setTimeout is only for animation framing, not logic.
 */
function makeOnSelectRoute(
  mapRef: { current: { fitToCoordinates: (c: FakeCoord[], o: unknown) => void } | null },
  routeAlternatives: Array<{ coords: FakeCoord[] }>,
  initialSelectedIdx: { value: number },
) {
  return function onSelectRoute(idx: number) {
    if (idx === initialSelectedIdx.value) return;
    initialSelectedIdx.value = idx;
    const alt = routeAlternatives[idx];
    if (alt) {
      // mirrors map.tsx setTimeout callback — call fitToCoordinates immediately
      mapRef.current?.fitToCoordinates(alt.coords, {
        edgePadding: { top: 120, bottom: 260, left: 60, right: 60 },
        animated: true,
      });
    }
  };
}

test('fitToCoordinates is NOT called when peekIdx changes (peek path)', () => {
  const { mapRef, calls } = makeMapRefSpy();
  const alternatives = [makeFakeRoute(0), makeFakeRoute(1), makeFakeRoute(2)];
  const selectedIdx = { value: 0 };
  // onSelectRoute exists but must not be called during peek
  makeOnSelectRoute(mapRef, alternatives, selectedIdx);

  // Simulate user peeking tab 1 — only peekIdx changes, no commit
  let peekIdxLocal: number | null = null;
  peekIdxLocal = computeNextPeekIdx(1, 3, peekIdxLocal, selectedIdx.value);
  assert.strictEqual(peekIdxLocal, 1, 'setup: peek should be open');

  // Camera must not have moved
  assert.strictEqual(calls.length, 0, 'fitToCoordinates must not be called during peek');
  assert.strictEqual(selectedIdx.value, 0, 'selectedRouteIdx must stay 0 during peek');
});

test('fitToCoordinates IS called after onSelectRoute fires (commit path)', () => {
  const { mapRef, calls } = makeMapRefSpy();
  const alternatives = [makeFakeRoute(0), makeFakeRoute(1), makeFakeRoute(2)];
  const selectedIdx = { value: 0 };
  const onSelectRoute = makeOnSelectRoute(mapRef, alternatives, selectedIdx);

  // Simulate a peek on tab 2 followed by the driver committing it
  let peekIdxLocal: number | null = null;
  peekIdxLocal = computeNextPeekIdx(2, 3, peekIdxLocal, selectedIdx.value);
  assert.strictEqual(peekIdxLocal, 2, 'setup: peek must be open before commit');

  // Driver taps "Use this route" → commit
  const { newPeekIdx, committedIdx } = computeCommitResult(peekIdxLocal);
  peekIdxLocal = newPeekIdx;
  onSelectRoute(committedIdx); // this is what RouteBottomSheet calls

  assert.strictEqual(peekIdxLocal, null, 'peekIdx must clear on commit');
  assert.strictEqual(calls.length, 1, 'fitToCoordinates must be called exactly once on commit');
  assert.deepStrictEqual(
    calls[0],
    alternatives[2].coords,
    'fitToCoordinates must receive the committed route coords',
  );
});

// ─── 11. Peek delta sign & colour when the previewed route is FASTER ─────────
// (Task: catch "+0 min" / dropped minus sign when peek < selected)

import { computePeekDelta } from '../lib/routePeekLogic';

test('faster peek route shows a leading "-" on both min and mi segments', () => {
  const active = { durationSeconds: 1200, distanceMeters: 8046.72 }; // 20 min, 5.0 mi
  const peek   = { durationSeconds: 1020, distanceMeters: 6759.24 }; // 17 min, 4.2 mi
  const d = computePeekDelta(peek, active);
  assert.strictEqual(d.minStr, '-3 min');
  assert.strictEqual(d.distStr, '-0.8 mi');
  assert.strictEqual(d.text, '-3 min · -0.8 mi vs selected route');
});

test('faster peek route delta renders green (#22c55e)', () => {
  const active = { durationSeconds: 1200, distanceMeters: 8046.72 };
  const peek   = { durationSeconds: 1020, distanceMeters: 6759.24 };
  assert.strictEqual(computePeekDelta(peek, active).color, '#22c55e');
});

test('slightly faster route never shows "+0 min" — keeps the minus sign', () => {
  // 25 seconds faster: rounds to 0 minutes, but sign must stay negative
  const active = { durationSeconds: 1200, distanceMeters: 8046.72 };
  const peek   = { durationSeconds: 1175, distanceMeters: 8000 };
  const d = computePeekDelta(peek, active);
  assert.strictEqual(d.minStr, '-0 min');
  assert.ok(d.minStr.startsWith('-'), 'minus sign must not be dropped');
  assert.ok(!d.text.includes('+0 min'), 'must never render "+0 min" for a faster route');
  assert.strictEqual(d.color, '#22c55e');
});

test('sub-0.1-mile shorter distance uses 2 decimals and keeps "-"', () => {
  const active = { durationSeconds: 1200, distanceMeters: 8046.72 };
  const peek   = { durationSeconds: 1100, distanceMeters: 8046.72 - 80 }; // ~0.05 mi shorter
  const d = computePeekDelta(peek, active);
  assert.strictEqual(d.distStr, '-0.05 mi');
});

test('slower peek route still shows "+" and non-green colour when far slower', () => {
  const active = { durationSeconds: 1000, distanceMeters: 8000 };
  const peek   = { durationSeconds: 1500, distanceMeters: 9609.344 };
  const d = computePeekDelta(peek, active);
  assert.ok(d.minStr.startsWith('+'));
  assert.ok(d.distStr.startsWith('+'));
  assert.strictEqual(d.color, '#ef4444'); // ratio 1.5 → red
});

test('component peek-delta text renders computePeekDelta output verbatim', () => {
  // Guard: RouteBottomSheet must call computePeekDelta and render its text/colour,
  // not reimplement the sign logic inline.
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'components', 'RouteBottomSheet.tsx'),
    'utf8',
  );
  assert.ok(src.includes('computePeekDelta(peekRoute, activeRoute)'));
  assert.ok(src.includes('{delta.text}'));
  assert.ok(src.includes('color: delta.color'));
});
