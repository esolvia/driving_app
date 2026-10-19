/**
 * characterHint recovery tests — prove the rage/speak route keeps the driver's
 * chosen persona when the companion profile can't be loaded.
 *
 * synthesizeProfileFromHint is unit-tested in no-karen-default.test.ts, but a
 * wiring regression could leave it unused while those tests still pass. Here
 * we mount the REAL router, make the companion store THROW (DB failure) or
 * omit auth entirely, and assert the TTS layer receives the hinted
 * character's voice — Karen for an explicit "karen" hint, professor for a
 * "professor" hint, and the single default voice when no hint is sent.
 *
 * Only streamTTSSafe is mocked; the voice resolvers in ./voices are real.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import * as http from "node:http";
import jwt from "jsonwebtoken";

const TEST_SECRET = vi.hoisted(() => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-session-secret";
  return process.env.SESSION_SECRET;
});

vi.mock("./tts", () => ({
  streamTTSSafe: vi.fn(
    async (
      _text: string,
      _voiceId: string,
      onChunk: (chunk: Buffer) => void,
    ) => {
      onChunk(Buffer.alloc(16, 0x00));
      return true;
    },
  ),
}));

// Companion store — simulates a DB outage for every authenticated lookup.
vi.mock("../companion", () => ({
  getCompanionProfile: vi.fn(async () => {
    throw new Error("db unavailable");
  }),
  getCompanionMemory: vi.fn(async () => {
    throw new Error("db unavailable");
  }),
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

import express from "express";
import rageRouter from "./rage";
import * as ttsModule from "./tts";
import { CHARACTER_VOICE_QUARTETS, DEFAULT_VOICE } from "./voices";

const mockStreamTTS = ttsModule.streamTTSSafe as ReturnType<typeof vi.fn>;

// KAREN_DEFAULTS is karen / female / american → whiteFemale slot.
const KAREN_VOICE = CHARACTER_VOICE_QUARTETS.karen!.whiteFemale;
// The professor hint synthesizes on the neutral base (female/american) →
// professor quartet's whiteFemale slot.
const PROFESSOR_HINT_VOICE = CHARACTER_VOICE_QUARTETS.professor!.whiteFemale;

let server: http.Server;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app = express();
      app.use(express.json());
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
  mockStreamTTS.mockClear();
});

function authHeader(): Record<string, string> {
  const token = jwt.sign({ userId: 42 }, TEST_SECRET);
  return { Authorization: `Bearer ${token}` };
}

async function postSpeak(
  body: unknown,
  headers: Record<string, string> = {},
): Promise<number> {
  const res = await fetch(`${baseUrl}/openai/rage/speak`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  await res.text();
  return res.status;
}

function ttsVoiceArg(): string {
  expect(mockStreamTTS).toHaveBeenCalledTimes(1);
  return mockStreamTTS.mock.calls[0][1] as string;
}

describe("/openai/rage/speak — characterHint survives profile-load failure", () => {
  it("authenticated + DB down + karen hint → Karen's voice, not neutral", async () => {
    const status = await postSpeak(
      { text: "Turn left.", characterHint: "karen" },
      authHeader(),
    );
    expect(status).toBe(200);
    expect(ttsVoiceArg()).toBe(KAREN_VOICE);
  });

  it("authenticated + DB down + professor hint → professor's voice", async () => {
    const status = await postSpeak(
      { text: "Turn left.", characterHint: "professor" },
      authHeader(),
    );
    expect(status).toBe(200);
    expect(ttsVoiceArg()).toBe(PROFESSOR_HINT_VOICE);
  });

  it("unauthenticated + karen hint → fixed default voice (hints are auth-gated)", async () => {
    const status = await postSpeak({ text: "Turn left.", characterHint: "karen" });
    expect(status).toBe(200);
    const voice = ttsVoiceArg();
    expect(voice).toBe(DEFAULT_VOICE);
    expect(voice).not.toBe(KAREN_VOICE);
  });

  it("no hint at all → the single default voice", async () => {
    const status = await postSpeak({ text: "Turn left." }, authHeader());
    expect(status).toBe(200);
    expect(ttsVoiceArg()).toBe(DEFAULT_VOICE);
  });

  it("unknown hint → the single default voice (never Karen)", async () => {
    const status = await postSpeak({ text: "Turn left.", characterHint: "zzz" });
    expect(status).toBe(200);
    const voice = ttsVoiceArg();
    expect(voice).toBe(DEFAULT_VOICE);
    expect(voice).not.toBe(KAREN_VOICE);
  });
});
