/**
 * Unit tests for the speech queue in src/lib/speechQueue.ts.
 *
 * Three invariants are verified here:
 *  1. Sequential execution — speakLineNow is never called a second time
 *     while a first call is still in-flight (the mutex holds).
 *  2. Queue cap — when MAX_QUEUED pending items are already waiting, the
 *     oldest one is dropped to make room for the newest arrival.
 *  3. clearSpeech — empties the queue and resets the mutex so the next
 *     speakLine can play without waiting.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { createSpeechQueue, MAX_QUEUED } from "../lib/speechQueue";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Resolves after all already-queued microtasks and one extra setTimeout tick. */
const drain = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Build a speak mock that blocks until the returned `release` function is
 * called.  Each call appends `start:<text>` then `end:<text>` to `log`.
 */
function makeBlockingSpeak(log: string[]) {
  let release!: () => void;
  const blocker = new Promise<void>((r) => {
    release = r;
  });

  const speak = vi.fn(async (text: string): Promise<boolean> => {
    log.push(`start:${text}`);
    if (text === "first") await blocker;
    log.push(`end:${text}`);
    return true;
  });

  return { speak, release };
}

// ---------------------------------------------------------------------------
// 1. Sequential execution
// ---------------------------------------------------------------------------

describe("speech queue — sequential execution", () => {
  it("does not start the second speakLineNow while the first is in-flight", async () => {
    const log: string[] = [];
    const { speak, release } = makeBlockingSpeak(log);

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    q.speakLine("second");

    // Give the async machinery a moment to start the first call.
    await drain();

    // Only the first call should have started; the second must not have begun.
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("first", undefined);
    expect(log).toEqual(["start:first"]);

    // Release the first call and let the queue drain.
    release();
    await drain();

    expect(speak).toHaveBeenCalledTimes(2);
    expect(log).toEqual(["start:first", "end:first", "start:second", "end:second"]);
  });

  it("plays the second line immediately after the first resolves", async () => {
    const callOrder: string[] = [];
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      callOrder.push(text);
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    q.speakLine("second");

    await drain();
    expect(callOrder).toEqual(["first"]);

    releaseFirst();
    await drain();
    expect(callOrder).toEqual(["first", "second"]);
  });

  it("isSpeaking is true while a line is being spoken and false afterwards", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");

    await drain();
    expect(q.isSpeaking).toBe(true);

    releaseFirst();
    await drain();
    expect(q.isSpeaking).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Queue cap (MAX_QUEUED)
// ---------------------------------------------------------------------------

describe("speech queue — MAX_QUEUED cap", () => {
  it("MAX_QUEUED is exported as 2", () => {
    expect(MAX_QUEUED).toBe(2);
  });

  it("drops the oldest pending item when the cap is exceeded", async () => {
    const spoken: string[] = [];
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      if (text === "first") await firstDone;
      spoken.push(text);
      return true;
    });

    const q = createSpeechQueue(speak);

    // "first" starts playing immediately — the queue array is now empty.
    q.speakLine("first");
    await drain(); // let "first" start

    // Enqueue two more items (fills the pending cap of 2).
    q.speakLine("second");
    q.speakLine("third");
    // queue is now ["second", "third"] — at MAX_QUEUED.

    // Adding "fourth" must drop "second" (oldest pending) to stay at cap.
    q.speakLine("fourth");
    // queue should now be ["third", "fourth"].

    expect(q.queue.map((i) => i.text)).toEqual(["third", "fourth"]);

    // Let "first" finish; "third" then "fourth" should play; "second" never should.
    releaseFirst();
    await drain();
    await drain(); // extra tick for "fourth" to complete

    expect(spoken).toEqual(["first", "third", "fourth"]);
    expect(spoken).not.toContain("second");
  });

  it("never holds more than MAX_QUEUED items in the queue at once", () => {
    // speak never resolves — keeps isSpeaking=true so queue accumulates.
    const speak = vi.fn(async (): Promise<boolean> => {
      await new Promise(() => {}); // infinite
      return false;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("a");       // starts playing, queue empty
    q.speakLine("b");       // queue = ["b"]
    q.speakLine("c");       // queue = ["b","c"]  → at cap
    q.speakLine("d");       // drops "b" → queue = ["c","d"]
    q.speakLine("e");       // drops "c" → queue = ["d","e"]

    expect(q.queue.length).toBe(MAX_QUEUED);
    expect(q.queue.map((i) => i.text)).toEqual(["d", "e"]);
  });
});

// ---------------------------------------------------------------------------
// 3. clearSpeech
// ---------------------------------------------------------------------------

describe("speech queue — clearSpeech interleaving", () => {
  it("keeps the queue fully reset after two rapid clears during an in-flight line", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    await drain();
    q.speakLine("pending");

    const generationBeforeClears = q.generation;
    q.clearSpeech();
    q.clearSpeech();

    expect(q.generation).toBe(generationBeforeClears + 2);
    expect(q.queue).toEqual([]);
    expect(q.isSpeaking).toBe(false);

    releaseFirst();
    await drain();

    expect(q.generation).toBe(generationBeforeClears + 2);
    expect(q.queue).toEqual([]);
    expect(q.isSpeaking).toBe(false);
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it("plays a fresh line once after two clears even when the stale line finishes later", async () => {
    const callOrder: string[] = [];
    let releaseFirst!: () => void;
    let releaseFresh!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });
    const freshDone = new Promise<void>((r) => { releaseFresh = r; });
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      callOrder.push(`start:${text}`);
      if (text === "first") await firstDone;
      if (text === "fresh") await freshDone;
      callOrder.push(`end:${text}`);
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    await drain();

    q.clearSpeech();
    q.clearSpeech();
    q.speakLine("fresh");
    await drain();
    expect(callOrder).toEqual(["start:first", "start:fresh"]);

    // The old invocation's finally block must not drain or restart anything.
    releaseFirst();
    await drain();
    expect(callOrder).toEqual(["start:first", "start:fresh", "end:first"]);
    expect(speak).toHaveBeenCalledTimes(2);
    expect(q.isSpeaking).toBe(true);

    releaseFresh();
    await drain();

    expect(callOrder).toEqual(["start:first", "start:fresh", "end:first", "end:fresh"]);
    expect(q.queue).toEqual([]);
    expect(q.isSpeaking).toBe(false);
    expect(q.generation).toBe(2);
  });

  it("stale in-flight completion does not drain or start items enqueued after clear", async () => {
    // Sequence:
    //  1. speakLine("first")  → starts immediately, blocks
    //  2. speakLine("second") → queued
    //  3. clearSpeech()       → queue emptied, generation bumped, isSpeaking reset
    //  4. speakLine("fresh")  → starts immediately (mutex is free)
    //  5. "first" promise resolves (stale finally)
    //  6. speakLine("after")  → enqueued while "fresh" is playing
    //  7. "fresh" resolves    → should drain "after" exactly once
    //
    // "second" must never be spoken. "fresh" and "after" each once. No overlaps.

    const callOrder: string[] = [];
    let releaseFirst!: () => void;
    let releaseFresh!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });
    const freshDone = new Promise<void>((r) => { releaseFresh = r; });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      callOrder.push(`start:${text}`);
      if (text === "first") await firstDone;
      if (text === "fresh") await freshDone;
      callOrder.push(`end:${text}`);
      return true;
    });

    const q = createSpeechQueue(speak);

    // 1. Start "first"
    q.speakLine("first");
    await drain();
    expect(callOrder).toEqual(["start:first"]);

    // 2. Queue "second"
    q.speakLine("second");

    // 3. Clear — invalidates in-flight generation
    const genAfterClear = q.generation;
    q.clearSpeech();
    expect(q.generation).toBe(genAfterClear + 1);
    expect(q.queue.length).toBe(0);

    // 4. "fresh" starts immediately (mutex was reset)
    q.speakLine("fresh");
    await drain();
    expect(callOrder).toContain("start:fresh");
    expect(callOrder).not.toContain("start:second");

    // 5. Let the stale "first" promise resolve — its finally must NOT drain
    releaseFirst();
    await drain();

    // 6. Add "after" while "fresh" is still blocking
    q.speakLine("after");

    // 7. Let "fresh" finish — should pick up "after" exactly once
    releaseFresh();
    await drain();
    await drain();

    expect(speak).not.toHaveBeenCalledWith("second", undefined);
    const startCounts = callOrder.filter((e) => e.startsWith("start:"));
    expect(startCounts).toEqual(["start:first", "start:fresh", "start:after"]);
  });
});

describe("speech queue — clearSpeech", () => {
  it("cancels the in-flight speech request before clearing the queue", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const cancelInFlight = vi.fn();
    const speak = vi.fn(async (): Promise<boolean> => {
      await firstDone;
      return true;
    });
    const q = createSpeechQueue(speak, undefined, cancelInFlight);

    q.speakLine("first");
    await drain();
    q.clearSpeech();

    expect(cancelInFlight).toHaveBeenCalledTimes(1);
    expect(q.queue).toEqual([]);

    releaseFirst();
  });

  it("empties the pending queue immediately", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    q.speakLine("second");

    await drain(); // "first" is speaking

    q.clearSpeech();
    expect(q.queue.length).toBe(0);

    // Even after "first" unblocks, "second" must never be spoken.
    releaseFirst();
    await drain();

    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalledWith("second", expect.anything());
  });

  it("resets the mutex so the next speakLine starts without waiting", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    await drain(); // "first" is in-flight

    // While "first" is still running we clear; the mutex must reset.
    q.clearSpeech();
    expect(q.isSpeaking).toBe(false);

    // A fresh line enqueued after clear must begin immediately.
    q.speakLine("fresh");
    await drain();

    expect(speak).toHaveBeenCalledWith("fresh", undefined);
    // "first" was still pending in the async engine but clearSpeech reset
    // isSpeaking, so "fresh" did not have to wait for it.
    expect(speak.mock.calls.map((c) => c[0])).toContain("fresh");
  });

  it("clearSpeech on an already-empty queue is a no-op", () => {
    const speak = vi.fn(async (): Promise<boolean> => true);
    const q = createSpeechQueue(speak);

    expect(() => q.clearSpeech()).not.toThrow();
    expect(q.queue.length).toBe(0);
    expect(q.isSpeaking).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. Mute mid-sentence
// ---------------------------------------------------------------------------

describe("speech queue — mute mid-sentence", () => {
  it("no further speakLine calls occur after clearSpeech is called while a line is in-flight", async () => {
    // Simulates: driver mutes Karen while she is mid-sentence.
    // The in-flight speak() promise resolves after clearSpeech() is called
    // (representing the audio worklet finishing its current chunk).
    // No subsequent speak() invocations should happen.

    let releaseInFlight!: () => void;
    const inFlightDone = new Promise<void>((r) => { releaseInFlight = r; });

    const spoken: string[] = [];
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "mid-sentence") await inFlightDone;
      return true;
    });

    const q = createSpeechQueue(speak);

    // Start a line — it blocks (audio is streaming).
    q.speakLine("mid-sentence");
    await drain();
    expect(spoken).toEqual(["mid-sentence"]);
    expect(q.isSpeaking).toBe(true);

    // Driver hits mute — clearSpeech() is called immediately.
    q.clearSpeech();
    expect(q.isSpeaking).toBe(false);
    expect(q.queue.length).toBe(0);
    const genAfterMute = q.generation;

    // A queued item that arrived just before the mute must not play.
    // (clearSpeech already wiped the queue; this verifies it.)
    expect(speak).toHaveBeenCalledTimes(1);

    // The audio worklet finishes streaming its final chunk — in-flight resolves.
    releaseInFlight();
    await drain();

    // Even after the in-flight line resolves, speak() must not be called again.
    expect(speak).toHaveBeenCalledTimes(1);
    // Generation must not have changed (no new clear happened).
    expect(q.generation).toBe(genAfterMute);
  });

  it("items enqueued before mute are never spoken after clearSpeech", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });

    const spoken: string[] = [];
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);

    // Queue a second line while the first is in-flight.
    q.speakLine("first");
    await drain();
    q.speakLine("second");
    q.speakLine("third");

    expect(q.queue.map((i) => i.text)).toEqual(["second", "third"]);

    // Driver mutes.
    q.clearSpeech();
    expect(q.queue.length).toBe(0);

    // In-flight "first" completes after mute.
    releaseFirst();
    await drain();

    // "second" and "third" must never be spoken.
    expect(spoken).toEqual(["first"]);
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it("a new speakLine after mute+unmute plays correctly", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });

    const spoken: string[] = [];
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);

    q.speakLine("first");
    await drain();

    // Mute mid-sentence.
    q.clearSpeech();

    // In-flight finishes.
    releaseFirst();
    await drain();

    // Unmute: a new line should play immediately (mutex is free).
    q.speakLine("after-unmute");
    await drain();

    expect(spoken).toEqual(["first", "after-unmute"]);
    expect(speak).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// 4. TTL — stale items are dropped at dequeue time
// ---------------------------------------------------------------------------

describe("speech queue — TTL staleness gate", () => {
  it("does not recursively drain after clearSpeech interrupts a stale-item drop", async () => {
    const spoken: string[] = [];
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });
    const q = createSpeechQueue(speak);

    q.speakLine("first");
    await drain();
    q.speakLine("stale");
    q.queue[0].enqueuedAt = Date.now() - 20_000;
    q.speakLine("fresh");

    // The stale-drop debug hook gives this test a deterministic interleaving:
    // clearSpeech runs after "stale" is shifted, but before that processQueue
    // invocation considers recursively draining. Re-populating the exposed
    // test queue models an item becoming visible after the clear; the stale
    // invocation must not claim it using a newly captured generation.
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {
      q.clearSpeech();
      q.queue.push({ text: "post-clear", enqueuedAt: Date.now() });
    });

    try {
      releaseFirst();
      await drain();

      expect(q.queue.map((item) => item.text)).toEqual(["post-clear"]);
      expect(q.generation).toBe(1);
      expect(spoken).toEqual(["first"]);
      expect(speak).toHaveBeenCalledTimes(1);
    } finally {
      debugSpy.mockRestore();
      q.clearSpeech();
    }
  });

  it("drops a stale item and plays the following fresh item exactly once", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });
    const spoken: string[] = [];
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });
    const q = createSpeechQueue(speak);

    q.speakLine("first");
    await drain();
    q.speakLine("stale");
    q.queue[0].enqueuedAt = Date.now() - 20_000;
    q.speakLine("fresh");

    releaseFirst();
    await drain();
    await drain();

    expect(spoken).toEqual(["first", "fresh"]);
    expect(speak).toHaveBeenCalledTimes(2);
    expect(speak).not.toHaveBeenCalledWith("stale", undefined);
  });

  it("drops an item whose enqueuedAt is past the TTL and does not speak it", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });

    const spoken: string[] = [];
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);

    // "first" starts playing and holds the mutex.
    q.speakLine("first");
    await drain();
    expect(spoken).toEqual(["first"]);

    // Enqueue a line, then backdate it 20s (past the 15s SPEECH_TTL_MS) —
    // simulating a queue that sat around while a long clip played.
    q.speakLine("stale");
    q.queue[0].enqueuedAt = Date.now() - 20_000;

    // A fresh line enqueued right after must still play.
    q.speakLine("fresh");

    releaseFirst();
    await drain();

    // The stale item was silently dropped; the fresh one played.
    expect(spoken).toEqual(["first", "fresh"]);
    expect(speak).not.toHaveBeenCalledWith("stale", undefined);
    expect(speak).toHaveBeenCalledTimes(2);
    expect(q.queue.length).toBe(0);
  });

  it("drops a stale item even when it is the only queued item", async () => {
    const spoken: string[] = [];
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });

    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });

    const q = createSpeechQueue(speak);
    q.speakLine("first");
    await drain();

    q.speakLine("stale");
    q.queue[0].enqueuedAt = Date.now() - 20_000;

    releaseFirst();
    await drain();

    expect(spoken).toEqual(["first"]);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(q.queue.length).toBe(0);
  });

  it("respects a custom ttlMs passed to createSpeechQueue", async () => {
    const spoken: string[] = [];
    const speak = vi.fn(async (text: string): Promise<boolean> => {
      spoken.push(text);
      return true;
    });

    // 1-hour TTL: a 20s-old item is NOT stale and must still be spoken.
    const q = createSpeechQueue(speak, 3_600_000);
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });
    speak.mockImplementation(async (text: string) => {
      spoken.push(text);
      if (text === "first") await firstDone;
      return true;
    });

    q.speakLine("first");
    await drain();

    q.speakLine("old-but-ok");
    q.queue[0].enqueuedAt = Date.now() - 20_000;

    releaseFirst();
    await drain();

    expect(spoken).toEqual(["first", "old-but-ok"]);
  });
});
