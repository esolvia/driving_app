/**
 * Tests for task #520: Confirm speak() waits for the previous clip to finish
 * before starting the next — catch overlapping Karen voices.
 *
 * speak() in map.tsx uses navSpeakBusyRef as a mutex so two clips never play
 * at the same time. A second speak() issued while the first is still playing
 * must queue (navPendingRef / navVerdictPendingRef) rather than start its own
 * player, and the queued line must play only after the first clip's release()
 * runs.
 *
 * What we verify:
 * 1. Source-level: navSpeakBusyRef.current = true is set BEFORE the player is
 *    created / play() is called, so the mutex is claimed before any audio can
 *    start.
 * 2. Source-level: navSpeakBusyRef.current = false lives in release(), and
 *    release() is invoked from the stream chain's .finally() so the flag
 *    always clears when the clip settles (success, error, or wedge).
 * 3. Behavioural (pure state machine): a second speak() during playback does
 *    NOT start a second player — it queues, and play-start count stays 1.
 * 4. Behavioural: the queued line starts only after the first clip finishes,
 *    and at no point are two players active concurrently.
 * 5. Behavioural: multiple nav lines queued during one clip drain "newest
 *    wins" — exactly one follow-up plays, and it's the latest nav line.
 * 6. Behavioural: verdict + nav queued together drain verdict-first, nav
 *    dropped (verdict slot priority), still never overlapping.
 *
 * Test approach: mirror the speak()/release() state machine as a pure class
 * (same technique as navPendingSlotProtection.test.ts) so every branch is
 * exercised without mounting React UI.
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

test('navSpeakBusyRef is set true BEFORE the player is created and play() called', () => {
  const busySetIdx = mapSrc.indexOf('navSpeakBusyRef.current = true;');
  assert.ok(busySetIdx !== -1, 'speak() must set navSpeakBusyRef.current = true');

  const playerNewIdx = mapSrc.indexOf('const player = new StreamingPcmPlayer();');
  assert.ok(playerNewIdx !== -1, 'speak() must construct its StreamingPcmPlayer');

  const playIdx = mapSrc.indexOf('const playPromise = player.play();');
  assert.ok(playIdx !== -1, 'speak() must start playback via player.play()');

  assert.ok(
    busySetIdx < playerNewIdx && busySetIdx < playIdx,
    'navSpeakBusyRef.current = true must be claimed BEFORE the player exists / play() starts — ' +
      'otherwise a concurrent speak() could slip past the mutex and two Karen clips would overlap',
  );
});

test('the busy check gates queueing before the mutex is claimed', () => {
  const busyCheckIdx = mapSrc.indexOf('if (navSpeakBusyRef.current) {');
  const busySetIdx = mapSrc.indexOf('navSpeakBusyRef.current = true;');
  assert.ok(busyCheckIdx !== -1, 'speak() must check navSpeakBusyRef.current');
  assert.ok(
    busyCheckIdx < busySetIdx,
    'speak() must check the busy flag (and queue instead) BEFORE claiming the mutex',
  );
});

test('navSpeakBusyRef is cleared in release(), and release() is called from .finally()', () => {
  // release() clears the flag…
  const releaseIdx = mapSrc.indexOf('const release = () => {');
  const busyClearIdx = mapSrc.indexOf('navSpeakBusyRef.current = false;');
  assert.ok(releaseIdx !== -1, 'speak() must define release()');
  assert.ok(
    busyClearIdx > releaseIdx,
    'navSpeakBusyRef.current = false must live inside release()',
  );
  // …and the stream chain's .finally() invokes release() so the flag always
  // clears when the clip settles, whether the stream succeeded or failed.
  assert.ok(
    /\.finally\(\(\) => \{[\s\S]{0,700}?release\(\);\s*\}\);/.test(mapSrc),
    'the streamSpeak chain .finally() must call release() — the finally block is what ' +
      'guarantees the mutex is dropped after every clip',
  );
});

// ─── Pure state-machine mirror of speak()/release() ──────────────────────────

type Priority = 'verdict' | 'nav' | undefined;

/**
 * Mirrors map.tsx speak(): busy mutex, two-tier pending queue, and release()
 * drain. Playback is modeled explicitly so tests can assert on concurrency.
 */
class SpeakMachine {
  busy = false;
  pending = '';
  verdictPending = '';
  /** lines whose player is currently active */
  playing: string[] = [];
  /** every play start, in order */
  started: string[] = [];
  /** resolvers to finish the active clip */
  private finishers: Array<() => void> = [];

  speak(text: string, priority?: Priority): boolean {
    if (!text) return false;
    if (this.busy) {
      if (priority === 'verdict') {
        this.verdictPending = text;
        return true;
      } else if (this.verdictPending) {
        return false;
      } else if (priority === 'nav' || !this.pending) {
        this.pending = text;
        return true;
      }
      return false;
    }
    this.busy = true;
    this.playing.push(text);
    this.started.push(text);
    this.finishers.push(() => {
      this.playing = this.playing.filter((t) => t !== text);
      this.release();
    });
    return true;
  }

  /** Finish the oldest active clip (player settles → .finally → release()). */
  finishCurrent(): void {
    const f = this.finishers.shift();
    assert.ok(f, 'finishCurrent called with no active clip');
    f!();
  }

  private release(): void {
    this.busy = false;
    if (this.verdictPending) {
      const v = this.verdictPending;
      this.verdictPending = '';
      this.pending = '';
      this.speak(v, 'verdict');
    } else {
      const p = this.pending;
      this.pending = '';
      if (p) this.speak(p);
    }
  }
}

// ─── Behavioural tests ────────────────────────────────────────────────────────

test('a second speak() during playback queues instead of starting a second player', () => {
  const m = new SpeakMachine();
  assert.equal(m.speak('First clip'), true);
  assert.equal(m.playing.length, 1, 'first clip is playing');

  // Second call while busy: accepted (queued) but must NOT start playing.
  assert.equal(m.speak('Second clip'), true);
  assert.equal(m.started.length, 1, 'second clip must not start while the first is playing');
  assert.equal(m.playing.length, 1, 'never two active players — that is the overlap bug');
  assert.equal(m.pending, 'Second clip', 'second line waits in the pending slot');
});

test('the queued line plays after the first clip finishes — in order, never overlapping', () => {
  const m = new SpeakMachine();
  m.speak('First clip');
  m.speak('Second clip');

  m.finishCurrent(); // first clip's player settles → release() drains queue

  assert.deepEqual(m.started, ['First clip', 'Second clip'], 'queue drained in order');
  assert.deepEqual(m.playing, ['Second clip'], 'only the queued line is now playing');
  assert.equal(m.pending, '', 'pending slot cleared after drain');

  m.finishCurrent();
  assert.equal(m.playing.length, 0);
  assert.equal(m.busy, false, 'mutex released after the last clip');
});

test('rapid nav updates during one clip drain newest-wins — exactly one follow-up plays', () => {
  const m = new SpeakMachine();
  m.speak('Clip A');
  m.speak('Turn left in 500 feet', 'nav');
  m.speak('Turn left in 300 feet', 'nav'); // newest nav wins the slot

  m.finishCurrent();

  assert.deepEqual(m.started, ['Clip A', 'Turn left in 300 feet']);
  assert.equal(m.playing.length, 1, 'stale nav line never plays, no overlap');
});

test('verdict queued during playback plays after the clip; queued nav line is discarded', () => {
  const m = new SpeakMachine();
  m.speak('Clip A');
  assert.equal(m.speak('Turn right soon', 'nav'), true);
  assert.equal(m.speak('Trip verdict: chaos', 'verdict'), true);

  m.finishCurrent();

  assert.deepEqual(m.started, ['Clip A', 'Trip verdict: chaos']);
  assert.equal(m.playing.length, 1, 'verdict plays alone — nav line dropped, no overlap');
  assert.equal(m.pending, '', 'nav slot cleared when the verdict drains');

  m.finishCurrent();
  assert.equal(m.busy, false);
});

test('at no point across a multi-line burst are two clips active concurrently', () => {
  const m = new SpeakMachine();
  const lines = ['one', 'two', 'three', 'four'];
  for (const l of lines) {
    m.speak(l, 'nav');
    assert.ok(m.playing.length <= 1, `overlap after speaking "${l}"`);
  }
  while (m.playing.length > 0) {
    m.finishCurrent();
    assert.ok(m.playing.length <= 1, 'overlap while draining');
  }
  // newest-wins: 'one' played, then 'four' (two/three superseded in the slot)
  assert.deepEqual(m.started, ['one', 'four']);
});
