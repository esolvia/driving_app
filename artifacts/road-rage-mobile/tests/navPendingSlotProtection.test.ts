/**
 * Tests for the nav-pending-slot protection fix (#a8cb91c7).
 *
 * Problem: speak() used "newest wins" for the navPendingRef slot. A Road Rage
 * or Poke Karen tap fires speak(fallback) with no priority while a nav turn
 * instruction ("Turn left in 300 feet") is sitting in navPendingRef waiting to
 * play after the current audio finishes. The tap overwrote the nav line and the
 * driver missed the turn.
 *
 * Fix: nav instruction calls now pass 'nav' priority, which always updates the
 * slot. Tap/fallback calls (no priority) only write to the slot when it is
 * empty. This preserves the "newest nav wins" behaviour for rapid instruction
 * updates while protecting queued nav lines from being evicted by taps.
 *
 * Test approach: mirror the speak() state machine as a pure class so we can
 * exercise every branch without mounting any React UI.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────

test("speak() accepts 'verdict' | 'nav' priority union type", () => {
  assert.ok(
    mapSrc.includes("(text: string, priority?: 'verdict' | 'nav')"),
    "speak() must accept 'verdict' | 'nav' as its priority parameter — " +
      "adding 'nav' is what lets nav calls claim the pending slot without " +
      "being blocked by the tap-protection guard",
  );
});

test("pending slot drops a tap call when a nav line is already queued", () => {
  // The guard: `priority === 'nav' || !navPendingRef.current`
  // When navPendingRef is non-empty AND priority is not 'nav', we fall through
  // to the silent drop.  This assertion confirms the condition is present in
  // the production source so the pure-logic tests below are meaningful.
  assert.ok(
    mapSrc.includes("priority === 'nav' || !navPendingRef.current"),
    "speak() must guard navPendingRef writes with " +
      "`priority === 'nav' || !navPendingRef.current` — " +
      "removing this lets tap calls evict a queued turn instruction",
  );
});

test("simulated-drive far callout passes 'nav' priority", () => {
  // Both helper calls must use 'nav' so they can always refresh the pending
  // slot with a new turn instruction. The sim path keeps the fixed "half a
  // mile" phrase; the GPS path passes its distance-honest farPhrase.
  const simHits = (mapSrc.match(
    /speak\(buildAdvanceStepCallout\(rageLevelRef\.current,\s*'In about half a mile',\s*s\.instruction,\s*companionCharacterRef\.current\),\s*'nav'\)/g,
  ) ?? []).length;
  const gpsHits = (mapSrc.match(
    /speak\(buildAdvanceStepCallout\(rageLevelRef\.current,\s*farPhrase,\s*s\.instruction,\s*companionCharacterRef\.current\),\s*'nav'\)/g,
  ) ?? []).length;
  assert.ok(
    simHits >= 1 && gpsHits >= 1,
    `Both sim-drive (${simHits}) and GPS-drive (${gpsHits}) far-callout speak() calls must pass 'nav'`,
  );
});

test("simulated-drive near callout passes 'nav' priority", () => {
  // The near callout now uses a dynamic distance phrase computed from distToStep (#1192).
  // Both driving paths pass that phrase through buildAdvanceStepCallout.
  const hits = (mapSrc.match(
    /speak\(buildAdvanceStepCallout\(rageLevelRef\.current,\s*`In about \$\{nearFt\} feet`,\s*s\.instruction,\s*companionCharacterRef\.current\),\s*'nav'\)/g,
  ) ?? []).length;
  assert.ok(
    hits >= 2,
    `Both sim-drive and GPS-drive near-callout speak() calls must pass 'nav' — found ${hits}`,
  );
});

test("action-call speak(line, 'nav') present in simulated drive", () => {
  assert.ok(
    mapSrc.includes("speak(line, 'nav')"),
    "The simulated-drive action-call speak(line) must pass 'nav' priority",
  );
});

// ─── Pure state-machine behavioural tests ────────────────────────────────────

type Priority = 'verdict' | 'nav' | undefined;

/**
 * Minimal replica of the speak() queue logic from map.tsx.
 * Records which lines were actually started (spoken) vs queued/dropped.
 */
class SpeakQueue {
  navSpeakBusy = false;
  navPending = '';
  navVerdictPending = '';

  /** Lines that reached the "start speaking" path. */
  started: string[] = [];
  /** Simulate speech finishing — plays any pending line. */
  release() {
    this.navSpeakBusy = false;
    if (this.navVerdictPending) {
      const v = this.navVerdictPending;
      this.navVerdictPending = '';
      this.navPending = '';
      this.speak(v, 'verdict');
    } else {
      const pending = this.navPending;
      this.navPending = '';
      if (pending) this.speak(pending);
    }
  }

  speak(text: string, priority?: Priority) {
    if (!text) return;
    if (this.navSpeakBusy) {
      if (priority === 'verdict') {
        this.navVerdictPending = text;
      } else if (this.navVerdictPending) {
        // verdict already waiting — drop
      } else if (priority === 'nav' || !this.navPending) {
        // nav refreshes the slot; tap only writes when slot is free
        this.navPending = text;
      }
      // else: slot occupied by nav line and this is a tap — drop
      return;
    }
    this.navSpeakBusy = true;
    this.started.push(text);
    // caller must call release() to simulate audio finishing
  }
}

// ── Scenario 1: tap while nav is pending ─────────────────────────────────────

test('tap speak does NOT evict a queued nav instruction', () => {
  const q = new SpeakQueue();

  // Something is already playing
  q.speak('Route started.', 'nav');
  assert.strictEqual(q.started.length, 1);

  // Nav instruction queued while first line plays
  q.speak('In 500 feet, turn left.', 'nav');
  assert.strictEqual(q.navPending, 'In 500 feet, turn left.');

  // User taps Road Rage → immediate fallback fires with no priority
  q.speak('Watch the road, not your phone!');
  // Tap must NOT overwrite the pending nav line
  assert.strictEqual(
    q.navPending,
    'In 500 feet, turn left.',
    'navPending must still hold the turn instruction after a tap speak()',
  );

  // When the first line finishes, the nav instruction plays — not the tap line
  q.release();
  assert.strictEqual(
    q.started[1],
    'In 500 feet, turn left.',
    'nav instruction must play after release(), not the tap fallback',
  );
  assert.strictEqual(q.started.length, 2, 'exactly two lines started');
});

// ── Scenario 2: tap fills the slot when it is empty ──────────────────────────

test('tap speak CAN fill the pending slot when nothing is queued', () => {
  const q = new SpeakQueue();

  // Something is playing, pending slot is empty
  q.speak('Route started.', 'nav');

  // No nav instruction pending — tap is allowed to take the slot
  q.speak('You missed a light, genius.');
  assert.strictEqual(
    q.navPending,
    'You missed a light, genius.',
    'tap speak() must fill the pending slot when it is empty',
  );

  q.release();
  assert.strictEqual(q.started[1], 'You missed a light, genius.');
});

// ── Scenario 3: newer nav replaces older nav in the pending slot ─────────────

test("newer 'nav' speak replaces an older nav instruction in the pending slot", () => {
  const q = new SpeakQueue();

  q.speak('In half a mile, turn right.', 'nav');
  // A closer callout arrives — it should update the slot
  q.speak('In 500 feet, turn right.', 'nav');
  assert.strictEqual(
    q.navPending,
    'In 500 feet, turn right.',
    "'nav' priority must overwrite an older nav line in the pending slot",
  );
});

// ── Scenario 4: verdict still has priority over a pending nav line ────────────

test('verdict priority evicts any pending nav line when released', () => {
  const q = new SpeakQueue();

  q.speak('Route started.', 'nav');
  q.speak('In 500 feet, turn left.', 'nav'); // nav pending
  q.speak('VERDICT: clean run!', 'verdict');  // verdict queued

  // nav pending slot must be cleared when verdict fires
  q.release();
  assert.strictEqual(
    q.started[1],
    'VERDICT: clean run!',
    'verdict must play before any queued nav line',
  );
  assert.strictEqual(q.navPending, '', 'nav pending must be cleared when verdict fires');
});

// ── Scenario 5: tap after release (slot free) works normally ─────────────────

test('tap speak works normally when the queue is fully idle', () => {
  const q = new SpeakQueue();

  q.speak('Hey, bad merge!'); // starts immediately (no audio playing)
  assert.strictEqual(q.started[0], 'Hey, bad merge!');
  assert.strictEqual(q.navPending, '');

  q.release(); // audio done, nothing queued — queue goes idle

  // Now a tap fires while the queue is idle — must start immediately
  q.speak('You left your blinker on.');
  assert.strictEqual(q.started[1], 'You left your blinker on.');
});
