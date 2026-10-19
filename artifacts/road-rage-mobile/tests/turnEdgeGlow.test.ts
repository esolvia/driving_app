/**
 * Tests for the TurnEdgeGlow whose-turn indicator shipped in 1.0.50.
 *
 * The component renders a full-screen border-glow overlay that pulses
 * green (listening), amber (thinking), or red (speaking) to let the driver
 * see at a glance whose turn it is to talk. Four properties are critical:
 *
 *   1. pointerEvents="none"  — the overlay must never block a tap.
 *   2. zIndex: 30            — sits below the settings sheet (50) and hazard
 *                              callout (40) so it's ambience, not chrome.
 *   3. `if (!active) return null` — renders nothing at all when idle; no
 *                              invisible layer sitting over the map.
 *   4. Cleanup calls cancelAnimation — an unmount mid-conversation never
 *                              leaves an infinite pulse loop running.
 *
 * Pure source-scan tests — no React Native environment required.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Locate the TurnEdgeGlow function body ───────────────────────────────────

const glowFnStart = src.indexOf('function TurnEdgeGlow(');
assert.ok(glowFnStart !== -1, 'TurnEdgeGlow function must exist in map.tsx');

// Grab a generous window — the function is ~35 lines, 2000 chars is plenty.
const glowFnSrc = src.slice(glowFnStart, glowFnStart + 2000);

// ─── EDGE_GLOW_COLORS constant ───────────────────────────────────────────────

describe('EDGE_GLOW_COLORS palette', () => {
  const colorBlockIdx = src.indexOf('EDGE_GLOW_COLORS');
  const colorBlock = src.slice(colorBlockIdx, colorBlockIdx + 400);

  test('EDGE_GLOW_COLORS constant is defined in map.tsx', () => {
    assert.ok(colorBlockIdx !== -1, 'EDGE_GLOW_COLORS must be defined in map.tsx');
  });

  test('listening maps to a translucent green (rgba with green channel dominant)', () => {
    // Green: rgba(34, 197, 94, …)
    assert.ok(
      /listening.*rgba\(\s*34\s*,\s*197\s*,\s*94/.test(colorBlock),
      'EDGE_GLOW_COLORS.listening must be translucent green rgba(34, 197, 94, …)',
    );
  });

  test('speaking maps to a translucent red (rgba with red channel dominant)', () => {
    // Red: rgba(239, 68, 68, …)
    assert.ok(
      /speaking.*rgba\(\s*239\s*,\s*68\s*,\s*68/.test(colorBlock),
      'EDGE_GLOW_COLORS.speaking must be translucent red rgba(239, 68, 68, …)',
    );
  });

  test('thinking maps to amber (rgba with amber values)', () => {
    // Amber: rgba(245, 158, 11, …)
    assert.ok(
      /thinking.*rgba\(\s*245\s*,\s*158\s*,\s*11/.test(colorBlock),
      'EDGE_GLOW_COLORS.thinking must be translucent amber rgba(245, 158, 11, …)',
    );
  });

  test('all color values are translucent (alpha < 1)', () => {
    // Every rgba entry in the block should have alpha < 1 (a decimal like 0.55)
    const rgbaMatches = [...colorBlock.matchAll(/rgba\([^)]+\)/g)];
    assert.ok(rgbaMatches.length >= 3, 'EDGE_GLOW_COLORS must have at least 3 rgba entries');
    for (const m of rgbaMatches) {
      // Extract the last number in the rgba() — that is the alpha channel
      const nums = m[0].match(/[\d.]+/g) ?? [];
      const alpha = parseFloat(nums[nums.length - 1] ?? '1');
      assert.ok(
        alpha > 0 && alpha < 1,
        `EDGE_GLOW_COLORS alpha must be between 0 and 1 (translucent), got ${alpha} in ${m[0]}`,
      );
    }
  });
});

// ─── FAB ring / edge glow palette parity ──────────────────────────────────────

function extractColorConstant(name: string): string {
  const start = src.indexOf(`const ${name} = {`);
  assert.ok(start !== -1, `${name} must be defined in map.tsx`);
  const end = src.indexOf('} as const;', start);
  assert.ok(end !== -1, `${name} must use a complete as-const object`);
  return src.slice(start, end);
}

function extractFabRgb(block: string, state: 'listening' | 'thinking' | 'speaking'): number[] {
  const match = block.match(new RegExp(`${state}\\s*:\\s*['"]#([\\da-f]{6})['"]`, 'i'));
  assert.ok(match, `FAB_RING_COLORS.${state} must be a six-digit hex color`);
  const hex = match[1];
  return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

function extractEdgeRgb(block: string, state: 'listening' | 'thinking' | 'speaking'): number[] {
  const match = block.match(
    new RegExp(`${state}\\s*:\\s*['"]rgba\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)`, 'i'),
  );
  assert.ok(match, `EDGE_GLOW_COLORS.${state} must be an rgba color`);
  return match.slice(1, 4).map(Number);
}

describe('FAB ring / edge glow palette parity', () => {
  const fabRingBlock = extractColorConstant('FAB_RING_COLORS');
  const edgeGlowBlock = extractColorConstant('EDGE_GLOW_COLORS');

  for (const state of ['listening', 'thinking', 'speaking'] as const) {
    test(`${state} RGB channels match between FAB_RING_COLORS and EDGE_GLOW_COLORS`, () => {
      assert.deepEqual(
        extractEdgeRgb(edgeGlowBlock, state),
        extractFabRgb(fabRingBlock, state),
        `EDGE_GLOW_COLORS.${state} must use the same RGB channels as FAB_RING_COLORS.${state}`,
      );
    });
  }
});

// ─── Tap-through: pointerEvents="none" ───────────────────────────────────────

describe('TurnEdgeGlow — never blocks touches', () => {
  test('the Animated.View renders with pointerEvents="none"', () => {
    assert.ok(
      glowFnSrc.includes('pointerEvents="none"'),
      'TurnEdgeGlow Animated.View must have pointerEvents="none" so it never intercepts taps',
    );
  });
});

// ─── Z-order: below sheets and callouts ──────────────────────────────────────

describe('TurnEdgeGlow — z-index sits below dialogs', () => {
  const styleIdx = src.indexOf('turnEdgeGlow:');
  const styleBlock = src.slice(styleIdx, styleIdx + 300);

  test('turnEdgeGlow style block exists in StyleSheet.create', () => {
    assert.ok(styleIdx !== -1, 'turnEdgeGlow must be defined in the StyleSheet');
  });

  test('zIndex is 30 — below settings sheet (50) and hazard callout (40)', () => {
    assert.ok(
      /zIndex\s*:\s*30\b/.test(styleBlock),
      'turnEdgeGlow zIndex must be 30 so it sits beneath the settings sheet (50) and hazard callout (40)',
    );
  });

  test('NO elevation — Android paints a screen-wide pulsing shadow with it (#glow-flicker)', () => {
    assert.ok(
      !/elevation\s*:/.test(styleBlock),
      'turnEdgeGlow must NOT set elevation: on Android a full-screen view with ' +
        'elevation casts a drop shadow that pulses with the animated opacity, ' +
        'making the whole map brighten/darken (#glow-flicker)',
    );
  });

  test('style uses absoluteFillObject so the glow covers the full screen', () => {
    assert.ok(
      styleBlock.includes('absoluteFillObject') || styleBlock.includes('absoluteFill'),
      'turnEdgeGlow must use StyleSheet.absoluteFillObject to cover the full screen',
    );
  });
});

// ─── Idle guard: returns null when not active ─────────────────────────────────

describe('TurnEdgeGlow — hidden when idle', () => {
  test('component returns null when voiceTurn is idle', () => {
    // Must bail out with `if (!active) return null` (or equivalent)
    // before rendering so there is zero DOM node over the map when idle.
    assert.ok(
      /if\s*\(\s*!active\s*\)\s*return\s*null/.test(glowFnSrc),
      'TurnEdgeGlow must return null when not active (voiceTurn === "idle") — no invisible overlay',
    );
  });

  test('active is derived as voiceTurn !== "idle"', () => {
    assert.ok(
      glowFnSrc.includes("voiceTurn !== 'idle'"),
      'active flag must be set to voiceTurn !== \'idle\'',
    );
  });
});

// ─── Pulse animation ─────────────────────────────────────────────────────────

describe('TurnEdgeGlow — pulse animation wires', () => {
  test('animation uses withRepeat for the continuous pulse', () => {
    assert.ok(
      glowFnSrc.includes('withRepeat('),
      'pulse must use withRepeat so it loops continuously while active',
    );
  });

  test('animation uses withSequence to alternate opacity levels', () => {
    assert.ok(
      glowFnSrc.includes('withSequence('),
      'pulse must use withSequence to transition between peak and trough opacity',
    );
  });

  test('the repeat count is -1 (infinite loop while active)', () => {
    // withRepeat's second argument is -1, but it appears on its own line after
    // the closing ) of withSequence — use a dotAll search across the whole
    // glow function body instead of a single [^)]* group.
    assert.ok(
      /withRepeat\([\s\S]*?,\s*-1\s*,/.test(glowFnSrc),
      'withRepeat must be called with -1 (infinite) while the voice turn is active',
    );
  });
});

// ─── Fade-out when conversation ends ─────────────────────────────────────────

describe('TurnEdgeGlow — fades out cleanly when conversation ends', () => {
  test('cancelAnimation is called in the else branch (when active becomes false)', () => {
    assert.ok(
      glowFnSrc.includes('cancelAnimation(glowOpacity)'),
      'cancelAnimation(glowOpacity) must be called when the turn goes idle',
    );
  });

  test('glowOpacity fades to 0 via withTiming on idle', () => {
    assert.ok(
      glowFnSrc.includes('withTiming(0,'),
      'glowOpacity must animate to 0 with withTiming when voiceTurn becomes idle',
    );
  });

  test('the fade-out duration is 250 ms (fast enough to feel responsive)', () => {
    assert.ok(
      /withTiming\(\s*0\s*,\s*\{[^}]*duration\s*:\s*250/.test(glowFnSrc),
      'fade-out withTiming must use duration: 250',
    );
  });
});

// ─── Unmount cleanup ─────────────────────────────────────────────────────────

describe('TurnEdgeGlow — unmount mid-turn stops the pulse loop', () => {
  test('useEffect cleanup returns cancelAnimation so unmount stops the infinite loop', () => {
    // The cleanup must be `return () => cancelAnimation(glowOpacity)` so React
    // cancels the withRepeat loop when the component unmounts mid-conversation.
    assert.ok(
      /return\s*\(\s*\)\s*=>\s*cancelAnimation\(\s*glowOpacity\s*\)/.test(glowFnSrc),
      'TurnEdgeGlow useEffect must return () => cancelAnimation(glowOpacity) as its cleanup',
    );
  });

  test('the useEffect dependency array includes active', () => {
    assert.ok(
      /,\s*\[[^\]]*active[^\]]*\]/.test(glowFnSrc),
      'TurnEdgeGlow useEffect must list active in its dependency array',
    );
  });
});

// ─── JSX wiring — component placed in the map render tree ────────────────────

describe('TurnEdgeGlow — wired into the map render tree', () => {
  test('<TurnEdgeGlow voiceTurn={voiceTurn} /> is rendered in map.tsx', () => {
    assert.ok(
      src.includes('<TurnEdgeGlow voiceTurn={voiceTurn} />'),
      'TurnEdgeGlow must be rendered in map.tsx with the live voiceTurn state',
    );
  });
});

// ─── Pure-logic state machine: active / idle transitions ─────────────────────
//
// Mirror the animation state machine in pure JS to verify the transition
// invariants without needing a Reanimated environment.

describe('TurnEdgeGlow state machine — pure logic', () => {
  type VoiceTurn = 'idle' | 'listening' | 'thinking' | 'speaking';

  /**
   * Mirrors the TurnEdgeGlow logic:
   *   active = voiceTurn !== 'idle'
   *   animating = repeating while active, fading to 0 and cancelling when idle
   */
  class GlowStateMachine {
    private _turn: VoiceTurn;
    readonly events: string[] = [];

    constructor(initial: VoiceTurn = 'idle') {
      this._turn = initial;
      this._apply(initial);
    }

    private _apply(turn: VoiceTurn) {
      const active = turn !== 'idle';
      if (active) {
        this.events.push(`start-pulse:${turn}`);
      } else {
        this.events.push('cancel-animation');
        this.events.push('fade-to-0');
      }
    }

    set turn(next: VoiceTurn) {
      const wasActive = this._turn !== 'idle';
      const willBeActive = next !== 'idle';
      this._turn = next;
      // useEffect re-runs whenever `active` changes
      if (wasActive !== willBeActive) {
        this._apply(next);
      } else if (willBeActive) {
        // active→active with a different state: pulse color changes but loop
        // continues — no cancel/restart (deps only track active, not voiceTurn)
        this.events.push(`color-change:${next}`);
      }
    }

    get active(): boolean {
      return this._turn !== 'idle';
    }

    get rendersNull(): boolean {
      return !this.active;
    }
  }

  test('idle initial state: no pulse, renders null', () => {
    const m = new GlowStateMachine('idle');
    assert.ok(m.rendersNull, 'should return null when voiceTurn is idle');
    assert.ok(m.events.includes('cancel-animation'), 'should cancel animation on idle');
    assert.ok(m.events.includes('fade-to-0'), 'should fade to 0 on idle');
    assert.ok(!m.events.some(e => e.startsWith('start-pulse')), 'no pulse started when idle');
  });

  test('idle → listening: pulse starts, glow renders', () => {
    const m = new GlowStateMachine('idle');
    m.turn = 'listening';
    assert.ok(!m.rendersNull, 'should render when listening');
    assert.ok(m.events.includes('start-pulse:listening'), 'pulse must start on listening');
  });

  test('idle → speaking: red pulse starts', () => {
    const m = new GlowStateMachine('idle');
    m.turn = 'speaking';
    assert.ok(!m.rendersNull, 'should render when speaking');
    assert.ok(m.events.includes('start-pulse:speaking'));
  });

  test('listening → idle: animation cancelled, glow fades and renders null', () => {
    const m = new GlowStateMachine('listening');
    m.turn = 'idle';
    assert.ok(m.rendersNull, 'must render null when back to idle');
    // The most recent events must include cancel + fade
    const tail = m.events.slice(-2);
    assert.deepEqual(tail, ['cancel-animation', 'fade-to-0']);
  });

  test('speaking → idle: cancels cleanly (no ghost pulse after trip ends)', () => {
    const m = new GlowStateMachine('speaking');
    m.turn = 'idle';
    assert.ok(m.rendersNull);
    assert.ok(m.events.at(-1) === 'fade-to-0', 'last event must be fade-to-0');
  });

  test('listening → speaking: color changes without re-running the full effect (active stays true)', () => {
    const m = new GlowStateMachine('listening');
    m.turn = 'speaking';
    assert.ok(!m.rendersNull, 'still renders during speaking');
    // No cancel/restart — only a color change because `active` never toggled
    const afterInit = m.events.slice(1);
    assert.ok(afterInit.includes('color-change:speaking'), 'should note color change');
    assert.ok(!afterInit.includes('cancel-animation'), 'should not cancel when active stays true');
  });

  test('thinking → idle → listening: two full transitions, each clean', () => {
    const m = new GlowStateMachine('thinking');
    m.turn = 'idle';
    assert.ok(m.rendersNull, 'idle between turns');
    m.turn = 'listening';
    assert.ok(!m.rendersNull, 'listening again');
    // start-pulse fired at construction (thinking) and again on → listening
    assert.ok(m.events.filter(e => e.startsWith('start-pulse')).length === 2,
      'should have pulsed twice (thinking start + listening start)');
    // cancel-animation fires once: on the thinking → idle transition.
    // (The constructor starts active so there is no idle-init cancel.)
    assert.ok(m.events.filter(e => e === 'cancel-animation').length === 1,
      'should have cancelled once (on the idle transition between turns)');
  });

  test('unmount mid-listen: cleanup fires cancelAnimation (no ghost loop)', () => {
    // On unmount the cleanup `() => cancelAnimation(glowOpacity)` fires.
    // We model this as: set turn to idle (same branch), which must cancel.
    const m = new GlowStateMachine('listening');
    // Force-cleanup by driving to idle
    m.turn = 'idle';
    assert.ok(m.events.includes('cancel-animation'),
      'cancelAnimation must be called on cleanup/unmount to stop the repeat loop');
  });
});
