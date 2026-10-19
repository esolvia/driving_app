/**
 * Tests that confirm the speak route is reachable at its corrected path
 * /openai/rage/speak and that no client is silently calling the old
 * /openai/rage/transcribe path for TTS.
 *
 * Background: the TTS route was previously registered as
 * /openai/rage/transcribe (copy-paste error). It was renamed to
 * /openai/rage/speak. Any client still calling the old name would receive a
 * 404 with no audio. These tests lock in the correct registrations so a future
 * rename can never go undetected.
 *
 * Covers:
 *  - POST /openai/rage/speak returns a non-404 response for a valid body
 *    (Murf TTS is mocked — no real TTS call is made)
 *  - POST /openai/rage/speak is NOT a 404 — the route is actually mounted
 *  - POST /openai/rage/transcribe is NOT a 404 — it still serves its
 *    audio-to-text purpose (wake-word transcription), it was not removed
 *  - Source-level: router.post("/openai/rage/speak", …) appears in rage.ts
 *  - Source-level: router.post("/openai/rage/transcribe", …) appears in
 *    rage.ts (confirming both routes exist and neither was accidentally dropped)
 *  - Client source: rageApi.ts calls /openai/rage/speak (not any old path)
 *  - Client source: streamSpeak helper uses /openai/rage/speak
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as http from "node:http";

// ---------------------------------------------------------------------------
// Module mocks — declared before any import-under-test so Vitest hoists them.
// ---------------------------------------------------------------------------

vi.mock("./tts", () => ({
  streamTTSSafe: vi.fn(
    async (
      _text: string,
      _voiceId: string,
      onChunk: (chunk: Buffer) => void,
    ) => {
      // Emit a tiny silent PCM chunk so the SSE stream completes normally.
      onChunk(Buffer.alloc(16, 0x00));
      return true;
    },
  ),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn((v: string | undefined) => v ?? "Judith"),
  resolveCharacterVoiceId: vi.fn(() => "Natalie"),
}));

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    audio: {
      speech: { create: vi.fn() },
      transcriptions: { create: vi.fn() },
    },
    chat: { completions: { create: vi.fn() } },
  },
}));

vi.mock("@workspace/integrations-openai-ai-server/audio", () => ({
  ensureCompatibleFormat: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Build a minimal Express test server that mounts the rage router.
// The router uses req.log (pino-http) so we inject a stub logger via
// middleware before delegating to the router.
// ---------------------------------------------------------------------------

import express from "express";
import rageRouter from "./rage";
import { streamTTSSafe } from "./tts";

function buildTestApp() {
  const app = express();
  app.use(express.json());
  // Inject a no-op pino-style logger so req.log calls in route handlers
  // don't throw.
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
  return app;
}

// Spin up a real TCP server on a random port for the duration of this suite.
let server: http.Server;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app = buildTestApp();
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

// ---------------------------------------------------------------------------
// Helper — make a POST and return the status code.
// ---------------------------------------------------------------------------

async function postJson(path: string, body: unknown): Promise<number> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.status;
}

type SpeakSseEvent =
  | { type: "audio"; data: string }
  | { type: "tts_unavailable" }
  | { done: true }
  | { error: true; done: true };

async function postSpeakAndReadEvents(body: {
  text: string;
  voice?: string;
}): Promise<{ status: number; events: SpeakSseEvent[] }> {
  const res = await fetch(`${baseUrl}/openai/rage/speak`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const events = (await res.text())
    .split("\n\n")
    .filter((event) => event.startsWith("data: "))
    .map((event) => JSON.parse(event.slice("data: ".length)) as SpeakSseEvent);
  return { status: res.status, events };
}

// ---------------------------------------------------------------------------
// HTTP-level: /openai/rage/speak is reachable (not a 404)
// ---------------------------------------------------------------------------

describe("POST /openai/rage/speak — route is reachable", () => {
  it("does NOT return 404 for a valid SpeakRageLineBody", async () => {
    const status = await postJson("/openai/rage/speak", {
      text: "Watch where you're going, genius!",
      voice: "coral",
    });
    expect(status).not.toBe(404);
  });

  it("does NOT return 404 when the optional voice field is omitted", async () => {
    const status = await postJson("/openai/rage/speak", {
      text: "Move it or lose it!",
    });
    expect(status).not.toBe(404);
  });

  it("returns 400 for a body missing the required text field — route validation fires, not a routing miss", async () => {
    const status = await postJson("/openai/rage/speak", { voice: "coral" });
    expect(status).toBe(400);
  });

  it("returns 400 when text is blank — blank guard fires before TTS is called", async () => {
    const status = await postJson("/openai/rage/speak", { text: "   " });
    expect(status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// HTTP-level: /openai/rage/speak delivers audio, not merely a successful SSE
// response. This consumes the actual TCP response body so a route that returns
// 200 plus only tts_unavailable cannot silently leave drivers without speech.
// ---------------------------------------------------------------------------

describe("POST /openai/rage/speak — audio SSE stream", () => {
  it("streams an audio event before completing a valid SpeakRageLineBody", async () => {
    const { status, events } = await postSpeakAndReadEvents({
      text: "Watch where you're going, genius!",
      voice: "coral",
    });

    expect(status).toBe(200);
    const audioIndex = events.findIndex(
      (event) => "type" in event && event.type === "audio",
    );
    const doneIndex = events.findIndex((event) => "done" in event && event.done);
    expect(audioIndex).toBeGreaterThanOrEqual(0);
    expect(events[audioIndex]).toMatchObject({
      type: "audio",
      data: Buffer.alloc(16, 0x00).toString("base64"),
    });
    expect(doneIndex).toBeGreaterThan(audioIndex);
  });

  it("emits tts_unavailable when TTS cannot stream any audio", async () => {
    vi.mocked(streamTTSSafe).mockImplementationOnce(async () => false);

    const { status, events } = await postSpeakAndReadEvents({
      text: "Move it or lose it!",
    });

    expect(status).toBe(200);
    expect(events).toContainEqual({ type: "tts_unavailable" });
    expect(
      events.some((event) => "type" in event && event.type === "audio"),
    ).toBe(false);
    expect(events.at(-1)).toEqual({ done: true });
  });
});

// ---------------------------------------------------------------------------
// HTTP-level: /openai/rage/transcribe is still reachable for transcription
//
// The route was NOT removed — it still serves audio-to-text for wake-word
// detection. Confirming it is reachable prevents a regression where someone
// removes or renames it while fixing the speak rename.
// ---------------------------------------------------------------------------

describe("POST /openai/rage/transcribe — route still serves audio-to-text", () => {
  it("does NOT return 404 — the transcribe route is still mounted", async () => {
    // POST an invalid body; we expect 400 (schema rejection), not 404.
    // A 404 would mean the route was accidentally removed.
    const status = await postJson("/openai/rage/transcribe", {});
    expect(status).not.toBe(404);
  });

  it("returns 400 for a missing audio field — schema validation fires, confirming the route is live", async () => {
    const status = await postJson("/openai/rage/transcribe", { voice: "coral" });
    expect(status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Live behavior: speak and transcribe are two DISTINCT handlers.
//
// Instead of grepping rage.ts source for router.post(...) registrations
// (which silently rots if the file is split or refactored), prove
// distinctness behaviorally: each route accepts its own body shape and
// rejects the other's with a validation 400 — impossible if a single
// handler were mounted at both paths.
// ---------------------------------------------------------------------------

describe("rage/* — speak and transcribe are distinct handlers", () => {
  it("speak accepts a text body that transcribe rejects", async () => {
    const speakBody = { text: "Watch it, buddy!" };
    const speakStatus = await postJson("/openai/rage/speak", speakBody);
    const transcribeStatus = await postJson("/openai/rage/transcribe", speakBody);
    expect(speakStatus).not.toBe(404);
    expect(speakStatus).not.toBe(400);
    expect(transcribeStatus).toBe(400); // transcribe requires `audio`, not `text`
  });

  it("transcribe validates an audio body that speak rejects", async () => {
    // A too-short audio clip: transcribe's schema accepts the shape (any
    // failure happens later), while speak's schema 400s on the missing text.
    const audioBody = { audio: Buffer.alloc(8).toString("base64") };
    const speakStatus = await postJson("/openai/rage/speak", audioBody);
    expect(speakStatus).toBe(400); // speak requires `text`
    const transcribeStatus = await postJson("/openai/rage/transcribe", audioBody);
    expect(transcribeStatus).not.toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Client-level: the REAL rageApi.ts client is imported and exercised.
//
// Instead of grepping the client source for substrings (which silently rots
// if rageApi.ts is refactored), we import the actual module — its Expo /
// React Native dependencies are aliased to test stubs in vitest.config.ts —
// call streamSpeak(), and assert which URL it actually fetches. A dynamic
// import is used because the mobile workspace sits outside this package's
// rootDir (a static import would fail `tsc --noEmit`); vitest transforms the
// TS file on the fly, mirroring the voiceChatEvents pattern in
// voice-messages.test.ts.
// ---------------------------------------------------------------------------

const clientModulePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../road-rage-mobile/lib/rageApi.ts",
);
const rageApi = (await import(/* @vite-ignore */ clientModulePath)) as {
  streamSpeak?: (
    params: { text: string; voice?: string },
    onAudioChunk: (b64: string) => void,
    onUnavailable?: () => void,
  ) => Promise<void>;
};

// The expo/fetch stub records every call the client makes.
import * as expoFetchStub from "../../test-stubs/expo-fetch";

describe("rageApi.ts — real client calls /openai/rage/speak", () => {
  it("streamSpeak is still the exported TTS entry point", () => {
    expect(typeof rageApi.streamSpeak).toBe("function");
  });

  it("streamSpeak fetches /openai/rage/speak and forwards audio chunks", async () => {
    expoFetchStub.resetCalls();
    expoFetchStub.setNextSseEvents([
      { type: "audio", data: "AAAA" },
      { type: "done" },
    ]);

    const chunks: string[] = [];
    await rageApi.streamSpeak!({ text: "Watch it, buddy!" }, (b64) =>
      chunks.push(b64),
    );

    expect(expoFetchStub.calls).toHaveLength(1);
    const { url, init } = expoFetchStub.calls[0];
    expect(url.endsWith("/openai/rage/speak")).toBe(true);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body ?? "{}")).toMatchObject({
      text: "Watch it, buddy!",
    });
    expect(chunks).toEqual(["AAAA"]);
  });

  it("streamSpeak does NOT call the old /openai/rage/transcribe path", async () => {
    expoFetchStub.resetCalls();
    expoFetchStub.setNextSseEvents([{ type: "audio", data: "BBBB" }]);

    await rageApi.streamSpeak!({ text: "Move it or lose it!" }, () => {});

    for (const call of expoFetchStub.calls) {
      expect(call.url).not.toContain("/openai/rage/transcribe");
    }
  });

  it("streamSpeak surfaces tts_unavailable via the onUnavailable callback", async () => {
    expoFetchStub.resetCalls();
    expoFetchStub.setNextSseEvents([{ type: "tts_unavailable" }]);

    let unavailable = false;
    await rageApi.streamSpeak!({ text: "Hello" }, () => {}, () => {
      unavailable = true;
    });

    expect(unavailable).toBe(true);
  });
});
