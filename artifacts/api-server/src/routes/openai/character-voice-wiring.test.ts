/**
 * Character voice wiring tests — confirm the rage/speak and rage/rant routes
 * actually pass the character-resolved Murf voice ID to the TTS layer.
 *
 * The CHARACTER_VOICE_QUARTETS and resolveCharacterVoiceId are unit-tested in
 * isolation elsewhere (voices.test.ts), but the mapping could be correct while
 * the routes still ignore it and fall back to the server-owned default. These
 * tests close that gap by mounting the real router, authenticating with a
 * signed JWT, mocking the companion profile store to return a professor/male
 * companion, and asserting streamTTSSafe receives the professor quartet's
 * whiteMale voice — NOT the Karen/alloy default.
 *
 * Covers:
 *  - POST /openai/rage/speak with an authenticated professor/male profile
 *    calls streamTTSSafe with the professor's voice, not the default
 *  - POST /openai/rage/rant with the same profile does the same wiring
 *  - Unauthenticated /openai/rage/speak falls back to resolveVoiceId(undefined)
 *    — confirming the character path is
 *    auth-gated, not always-on
 *
 * Only streamTTSSafe is mocked in ./tts — resolveVoiceId and
 * resolveCharacterVoiceId in ./voices are the REAL implementations, so this
 * test proves the route → resolver → TTS chain end-to-end.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import * as http from "node:http";
import jwt from "jsonwebtoken";

// ---------------------------------------------------------------------------
// Env must exist before rage.ts is imported — it reads SESSION_SECRET at
// module load time (see vitest-env-hoisting note). vi.hoisted runs before
// the hoisted vi.mock factories and imports.
// ---------------------------------------------------------------------------
const TEST_SECRET = vi.hoisted(() => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-session-secret";
  return process.env.SESSION_SECRET;
});

// ---------------------------------------------------------------------------
// Module mocks — declared before the imports under test (Vitest hoists them).
// ---------------------------------------------------------------------------

// Stub only the network-touching TTS layer; keep the REAL voice resolvers in
// ./voices so this test proves the route → resolver → TTS chain end-to-end.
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

// Companion store — returns a professor/male profile for any authenticated user.
vi.mock("../companion", () => ({
  getCompanionProfile: vi.fn(async () => ({
    character_type: "professor",
    cultural_voice: "southern",
    sex: "male",
    age_bracket: "senior",
    personality_dial: 50,
    tone_dial: 50,
    profanity_level: "mild",
    sexual_content_level: "none",
    frequency_dial: 50,
    companion_name: "The Professor",
    speak_language: "en",
    wizard_completed: true,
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
  ensureCompatibleFormat: vi.fn(async (buffer: Buffer) => ({
    buffer,
    format: "wav",
  })),
}));

// ---------------------------------------------------------------------------
// Imports under test — after the vi.mock declarations.
// ---------------------------------------------------------------------------
import express from "express";
import rageRouter from "./rage";
import * as ttsModule from "./tts";
import { CHARACTER_VOICE_QUARTETS, resolveVoiceId } from "./voices";
import { openai } from "@workspace/integrations-openai-ai-server";

const mockStreamTTS = ttsModule.streamTTSSafe as ReturnType<typeof vi.fn>;
const mockChatCreate = openai.chat.completions.create as ReturnType<typeof vi.fn>;
const mockTranscriptionsCreate = openai.audio.transcriptions.create as ReturnType<typeof vi.fn>;

/**
 * Professor's white-male Murf voice — the profile mock below is
 * professor / male / cultural_voice "southern", so the route must resolve to
 * the professor quartet's whiteMale slot, NOT the Karen default.
 */
const PROFESSOR_MALE_VOICE = CHARACTER_VOICE_QUARTETS.professor!.whiteMale;
/** The server-owned fallback for an unauthenticated request. */
const DEFAULT_VOICE = resolveVoiceId(undefined);

// ---------------------------------------------------------------------------
// Minimal Express server mounting the real router (same pattern as
// speak-route-path.test.ts) with a stub pino-style req.log.
// ---------------------------------------------------------------------------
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
  mockChatCreate.mockReset();
  mockTranscriptionsCreate.mockReset();
});

function authHeader(): Record<string, string> {
  const token = jwt.sign({ userId: 42 }, TEST_SECRET);
  return { Authorization: `Bearer ${token}` };
}

async function postJson(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

// ---------------------------------------------------------------------------
// /openai/rage/speak — character voice wiring
// ---------------------------------------------------------------------------

describe("/openai/rage/speak — character voice reaches the TTS layer", () => {
  it("calls streamTTSSafe with the professor's voice for a professor/male profile", async () => {
    const { status } = await postJson(
      "/openai/rage/speak",
      // Client still sends the old "alloy" label — the profile must win.
      { text: "Turn left ahead.", voice: "alloy" },
      authHeader(),
    );
    expect(status).toBe(200);
    expect(mockStreamTTS).toHaveBeenCalledTimes(1);
    const voiceIdArg = mockStreamTTS.mock.calls[0][1];
    expect(voiceIdArg).toBe(PROFESSOR_MALE_VOICE);
    expect(voiceIdArg).not.toBe(DEFAULT_VOICE);
  });

  it("uses the server default when unauthenticated even if a legacy label is supplied", async () => {
    const { status } = await postJson("/openai/rage/speak", {
      text: "Turn right ahead.",
      voice: "alloy",
    });
    expect(status).toBe(200);
    expect(mockStreamTTS).toHaveBeenCalledTimes(1);
    expect(mockStreamTTS.mock.calls[0][1]).toBe(DEFAULT_VOICE);
  });
});

// ---------------------------------------------------------------------------
// /openai/rage/rant — same wiring
// ---------------------------------------------------------------------------

describe("/openai/rage/rant — character voice reaches the TTS layer", () => {
  it("calls streamTTSSafe with the professor's voice for a professor/male profile", async () => {
    // The rant route generates text via the chat model before TTS.
    mockChatCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content:
              "That parking attendant had no idea who they were dealing with. You were completely in the right and they know it.",
          },
        },
      ],
    });

    const { status } = await postJson(
      "/openai/rage/rant",
      {
        transcript: "Someone ticketed me while I was still in the car!",
        rageLevel: 3,
        voice: "alloy",
      },
      authHeader(),
    );
    expect(status).toBe(200);
    expect(mockStreamTTS).toHaveBeenCalledTimes(1);
    const voiceIdArg = mockStreamTTS.mock.calls[0][1];
    expect(voiceIdArg).toBe(PROFESSOR_MALE_VOICE);
    expect(voiceIdArg).not.toBe(DEFAULT_VOICE);
  });
});

// ---------------------------------------------------------------------------
// /openai/rage/voice-messages — speech-to-speech character voice wiring
// ---------------------------------------------------------------------------

describe("/openai/rage/voice-messages — character voice reaches the TTS layer", () => {
  it("calls streamTTSSafe with the professor's voice for an authenticated spoken vent", async () => {
    mockTranscriptionsCreate.mockResolvedValue({
      text: "That driver cut me off without signaling.",
    });
    mockChatCreate.mockResolvedValue(
      (async function* () {
        yield {
          choices: [{ delta: { content: "That was an irresponsible maneuver." } }],
        };
      })(),
    );

    const { status } = await postJson(
      "/openai/rage/voice-messages",
      {
        audio: Buffer.alloc(4000, 0x01).toString("base64"),
        rageLevel: 3,
        voice: "alloy",
      },
      authHeader(),
    );

    expect(status).toBe(200);
    expect(mockStreamTTS).toHaveBeenCalledTimes(1);
    const voiceIdArg = mockStreamTTS.mock.calls[0][1];
    expect(voiceIdArg).toBe(PROFESSOR_MALE_VOICE);
    expect(voiceIdArg).not.toBe(DEFAULT_VOICE);
  });
});
