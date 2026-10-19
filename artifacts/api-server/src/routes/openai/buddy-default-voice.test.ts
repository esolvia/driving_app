/**
 * Neutral (buddy) profile voice wiring — a normal authenticated user whose
 * auto-created profile is the neutral "Buddy" persona must hear the buddy
 * quartet's voice, NOT Karen's. Guards against the unknown-character quartet
 * fallback silently mapping buddy → Karen.
 *
 * Mounts the real router with the companion store returning a buddy profile;
 * only streamTTSSafe is mocked, voice resolvers are real.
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

// Companion store — the auto-created neutral profile (Buddy).
vi.mock("../companion", () => ({
  getCompanionProfile: vi.fn(async () => ({
    character_type: "buddy",
    cultural_voice: "american",
    sex: "female",
    age_bracket: "middle",
    personality_dial: 50,
    tone_dial: 50,
    profanity_level: "mild",
    sexual_content_level: "none",
    frequency_dial: 60,
    companion_name: "Buddy",
    speak_language: "en",
    wizard_completed: false,
  })),
  getCompanionMemory: vi.fn(async () => null),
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
import { CHARACTER_VOICE_QUARTETS } from "./voices";

const mockStreamTTS = ttsModule.streamTTSSafe as ReturnType<typeof vi.fn>;

const BUDDY_FEMALE_VOICE = CHARACTER_VOICE_QUARTETS.buddy!.whiteFemale;
const KAREN_FEMALE_VOICE = CHARACTER_VOICE_QUARTETS.karen!.whiteFemale;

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
  const token = jwt.sign({ userId: 7 }, TEST_SECRET);
  return { Authorization: `Bearer ${token}` };
}

describe("/openai/rage/speak — auto-created buddy profile", () => {
  it("speaks with the buddy quartet voice, never Karen's", async () => {
    const res = await fetch(`${baseUrl}/openai/rage/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: JSON.stringify({ text: "Turn left ahead." }),
    });
    await res.text();
    expect(res.status).toBe(200);
    expect(mockStreamTTS).toHaveBeenCalledTimes(1);
    const voiceIdArg = mockStreamTTS.mock.calls[0][1] as string;
    expect(voiceIdArg).toBe(BUDDY_FEMALE_VOICE);
    expect(voiceIdArg).not.toBe(KAREN_FEMALE_VOICE);
  });
});
