/**
 * Tests for createSentenceTTSQueue — the sentence-pipelined TTS queue used by
 * /messages (speak:true) and /voice-messages — and a route-level check that a
 * mid-reply Murf failure stops the queue and emits `tts_unavailable` so a
 * sentence can never go silently missing from the middle of a reply.
 *
 * Covers:
 *  - Sentence splitting: flush up to the last completed sentence boundary
 *  - Abbreviations ("Mr. Smith", "Dr.", "St.") do NOT split a sentence
 *  - Decimals ("3.5") do NOT split a sentence
 *  - finish() flushes the trailing remainder (no ending punctuation)
 *  - Sentences are synthesized strictly in order (sequential chaining)
 *  - Stop-on-failure: once one sentence fails, later sentences are skipped
 *  - finish() reports ok:false after a failure, queuedAny reflects reality
 *  - Route-level: sentence 2 failing after sentence 1 played → exactly one
 *    audio event, a `tts_unavailable` event, full reply text still streamed
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import * as http from "node:http";

// ---------------------------------------------------------------------------
// Module mocks — declared before the import under test so Vitest hoists them.
// ---------------------------------------------------------------------------

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    audio: {
      transcriptions: { create: vi.fn() },
      speech: { create: vi.fn() },
    },
    chat: { completions: { create: vi.fn() } },
  },
}));

vi.mock("./tts", () => ({
  streamTTSSafe: vi.fn(),
  streamDuoTTSSafe: vi.fn(),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn((v: string | undefined) => v ?? "Judith"),
  resolveCharacterVoiceId: vi.fn(() => "Natalie"),
}));

vi.mock("@workspace/integrations-openai-ai-server/audio", () => ({
  ensureCompatibleFormat: vi.fn(async (buf: Buffer) => ({
    buffer: buf,
    format: "wav",
  })),
}));

import express from "express";
import rageRouter, { createSentenceTTSQueue } from "./rage";
import { openai } from "@workspace/integrations-openai-ai-server";
import { streamTTSSafe } from "./tts";

const mockChatCreate = openai.chat.completions.create as ReturnType<typeof vi.fn>;
const mockStreamTTSSafe = streamTTSSafe as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Unit tests — the queue itself
// ---------------------------------------------------------------------------

/**
 * Synth stub. With the prefetch pipeline, Murf calls may overlap — the
 * queue's guarantee is that EMITTED audio stays in strict sentence order and
 * nothing after a failed sentence is emitted. So we assert on what comes out
 * of the queue's emit (spoken), not on provider call order.
 */
function makeSynth(failOnCall?: number) {
  const spoken: string[] = [];
  let calls = 0;
  const synth = async (text: string, emit: (c: Buffer) => void) => {
    calls += 1;
    if (failOnCall !== undefined && calls === failOnCall) return false;
    emit(Buffer.from(text));
    return true;
  };
  const emit = (c: Buffer) => spoken.push(c.toString());
  return { synth, emit, spoken };
}

describe("createSentenceTTSQueue — sentence splitting", () => {
  it("flushes completed sentences as deltas arrive and the remainder on finish", async () => {
    const { synth, emit, spoken } = makeSynth();
    const q = createSentenceTTSQueue(synth, emit);
    q.push("First one. Second ");
    q.push("one. Third one");
    const res = await q.finish();
    expect(res).toEqual({ ok: true, queuedAny: true });
    expect(spoken).toEqual(["First one.", "Second one.", "Third one"]);
  });

  it("does not split after abbreviations like Mr. / Dr. / St.", async () => {
    const { synth, emit, spoken } = makeSynth();
    const q = createSentenceTTSQueue(synth, emit);
    q.push("Tell Mr. Smith that Dr. Jones lives on Main St. near the park. Got it?");
    await q.finish();
    expect(spoken).toEqual([
      "Tell Mr. Smith that Dr. Jones lives on Main St. near the park.",
      "Got it?",
    ]);
  });

  it("does not split on decimals", async () => {
    const { synth, emit, spoken } = makeSynth();
    const q = createSentenceTTSQueue(synth, emit);
    q.push("That costs 3.5 dollars total. Cheap!");
    await q.finish();
    expect(spoken).toEqual(["That costs 3.5 dollars total.", "Cheap!"]);
  });

  it("handles closing quotes/brackets after end punctuation", async () => {
    const { synth, emit, spoken } = makeSynth();
    const q = createSentenceTTSQueue(synth, emit);
    q.push('She said "stop!" Then we left.');
    await q.finish();
    expect(spoken).toEqual(['She said "stop!"', "Then we left."]);
  });

  it("reports queuedAny:false when nothing but whitespace was pushed", async () => {
    const { synth, emit, spoken } = makeSynth();
    const q = createSentenceTTSQueue(synth, emit);
    q.push("   ");
    const res = await q.finish();
    expect(res).toEqual({ ok: true, queuedAny: false });
    expect(spoken).toEqual([]);
  });
});

describe("createSentenceTTSQueue — ordering and stop-on-failure", () => {
  it("emits audio strictly in sentence order even when a later sentence synthesizes faster", async () => {
    const emitted: string[] = [];
    const q = createSentenceTTSQueue(
      async (t, emit) => {
        // First sentence is the slowest — later ones may synthesize first
        // (prefetch), but their audio must still be emitted after it.
        await new Promise((r) => setTimeout(r, t.startsWith("A") ? 30 : 1));
        emit(Buffer.from(t));
        return true;
      },
      (c) => emitted.push(c.toString()),
    );
    q.push("Aaa. ");
    q.push("Bbb. ");
    q.push("Ccc.");
    await q.finish();
    expect(emitted).toEqual(["Aaa.", "Bbb.", "Ccc."]);
  });

  it("skips all later sentences once one fails, and finish() reports ok:false", async () => {
    const { synth, emit, spoken } = makeSynth(2); // sentence 2 fails
    const q = createSentenceTTSQueue(synth, emit);
    q.push("One. ");
    q.push("Two. ");
    q.push("Three. ");
    q.push("Four.");
    const res = await q.finish();
    expect(res.ok).toBe(false);
    expect(res.queuedAny).toBe(true);
    // Only sentence 1 actually played; 3 and 4 were skipped, not spoken with a gap.
    expect(spoken).toEqual(["One."]);
  });

  it("a failure on the very first sentence skips everything", async () => {
    const { synth, emit, spoken } = makeSynth(1);
    const q = createSentenceTTSQueue(synth, emit);
    q.push("One. ");
    q.push("Two.");
    const res = await q.finish();
    expect(res.ok).toBe(false);
    expect(spoken).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Route-level: /messages with speak:true — mid-reply failure emits
// tts_unavailable and never leaves a silent gap
// ---------------------------------------------------------------------------

describe("/openai/rage/messages speak:true — mid-reply TTS failure", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        const app = express();
        app.use(express.json({ limit: "10mb" }));
        app.use(
          (
            req: express.Request & { log?: object },
            _res: express.Response,
            next: express.NextFunction,
          ) => {
            req.log = {
              info: () => {},
              warn: () => {},
              error: () => {},
              debug: () => {},
            } as unknown as typeof req.log;
            next();
          },
        );
        app.use("/api", rageRouter);
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address() as { port: number };
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
          resolve();
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );

  beforeEach(() => {
    mockChatCreate.mockReset();
    mockStreamTTSSafe.mockReset();
  });

  function makeChatStream(deltas: string[]) {
    return (async function* () {
      for (const d of deltas) {
        yield { choices: [{ delta: { content: d } }] };
      }
    })();
  }

  async function postMessages(): Promise<Array<Record<string, unknown>>> {
    const res = await fetch(`${baseUrl}/openai/rage/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "How far to the exit?",
        rageLevel: 2,
        speak: true,
      }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    return text
      .split("\n\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)));
  }

  it("sentence 2 failing after sentence 1 played → stops queue, emits tts_unavailable, full text intact", async () => {
    mockChatCreate.mockResolvedValueOnce(
      makeChatStream(["First one. ", "Second one. ", "Third one."]),
    );
    let ttsCalls = 0;
    const synthesized: string[] = [];
    mockStreamTTSSafe.mockImplementation(
      async (text: string, _voice: string, onChunk: (b: Buffer) => void) => {
        ttsCalls += 1;
        if (ttsCalls === 2) return false; // Murf glitch on sentence 2
        synthesized.push(text);
        onChunk(Buffer.alloc(8, 0x01));
        return true;
      },
    );

    const events = await postMessages();

    // Stop-on-failure: sentence 3 may have been prefetched (started before
    // sentence 2's failure was known) but its audio must never be emitted.
    expect(ttsCalls).toBeGreaterThanOrEqual(2);
    expect(ttsCalls).toBeLessThanOrEqual(3);
    expect(synthesized[0]).toBe("First one.");

    // Exactly the audio that succeeded, then the unavailable marker.
    const audioEvents = events.filter((e) => e.type === "audio");
    expect(audioEvents).toHaveLength(1);
    expect(events.some((e) => e.type === "tts_unavailable")).toBe(true);

    // The full reply text still streamed — the client can display/fall back.
    const textContent = events
      .filter((e) => typeof e.content === "string")
      .map((e) => e.content)
      .join("");
    expect(textContent).toBe("First one. Second one. Third one.");

    // tts_unavailable is emitted before done, and done terminates the stream.
    const unavailableIdx = events.findIndex((e) => e.type === "tts_unavailable");
    const doneIdx = events.findIndex((e) => e.done === true);
    expect(unavailableIdx).toBeLessThan(doneIdx);
    expect(events[events.length - 1]).toEqual({ done: true });
  });

  it("all sentences succeeding emits no tts_unavailable", async () => {
    mockChatCreate.mockResolvedValueOnce(makeChatStream(["Only one sentence."]));
    mockStreamTTSSafe.mockImplementation(
      async (_t: string, _v: string, onChunk: (b: Buffer) => void) => {
        onChunk(Buffer.alloc(8, 0x01));
        return true;
      },
    );
    const events = await postMessages();
    expect(events.some((e) => e.type === "tts_unavailable")).toBe(false);
    expect(events.filter((e) => e.type === "audio")).toHaveLength(1);
  });
});
