/**
 * Tests for streamTTSSafe — the single-provider safe wrapper.
 *
 * Since the two-provider fallback was removed, there is exactly ONE
 * provider (Murf Falcon 2). streamTTSSafe returns true when audio streamed and
 * false when the provider failed — the caller then emits `tts_unavailable`.
 * There is deliberately NO second provider to fall back to.
 *
 * Covers:
 *  - Provider succeeds → onChunk receives audio and streamTTSSafe returns true
 *  - Provider succeeds → nothing is logged at error level
 *  - Provider throws → streamTTSSafe returns false (no re-throw)
 *  - Provider throws → the error is logged at error level with the provider name
 *  - Provider throws → no audio chunks are delivered
 *  - The provider is invoked exactly once (no retry / no second provider)
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { streamTTSSafe, activeTTSProvider } from "./tts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal pino-style logger that records error calls. */
function makeLogger() {
  const errors: Array<{ obj: object; msg: string }> = [];
  return {
    error(obj: object, msg: string) {
      errors.push({ obj, msg });
    },
    errors,
  };
}

// Spy on the single active provider's stream method — this is the only
// provider streamTTSSafe ever calls.
let streamSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  streamSpy = vi.spyOn(activeTTSProvider, "stream");
});

afterEach(() => {
  streamSpy.mockRestore();
});

// ---------------------------------------------------------------------------
// Happy path — provider succeeds
// ---------------------------------------------------------------------------

describe("streamTTSSafe — provider succeeds", () => {
  it("delivers chunks from the provider and returns true", async () => {
    const fakeChunk = Buffer.from("fake-pcm-audio");
    streamSpy.mockImplementation(
      async (_text: string, _voiceId: string, onChunk: (b: Buffer) => void) => {
        onChunk(fakeChunk);
      },
    );

    const chunks: Buffer[] = [];
    const log = makeLogger();
    const result = await streamTTSSafe(
      "Hello!",
      "Natalie",
      (c) => chunks.push(c),
      log,
    );

    expect(result).toBe(true);
    expect(chunks).toEqual([fakeChunk]);
    expect(log.errors).toHaveLength(0);
  });

  it("invokes the provider exactly once", async () => {
    streamSpy.mockResolvedValue(undefined);

    await streamTTSSafe("Hello!", "Natalie", () => {}, makeLogger());

    expect(streamSpy).toHaveBeenCalledTimes(1);
  });

  it("forwards the voiceId and languageCode to the provider", async () => {
    streamSpy.mockResolvedValue(undefined);

    await streamTTSSafe("Hola", "Maverick", () => {}, makeLogger(), "es");

    const call = streamSpy.mock.calls[0]!;
    expect(call[0]).toBe("Hola");
    expect(call[1]).toBe("Maverick");
    // languageCode is the 4th positional arg (onChunk is the 3rd).
    expect(call[3]).toBe("es");
  });
});

// ---------------------------------------------------------------------------
// Failure path — provider throws
// ---------------------------------------------------------------------------

describe("streamTTSSafe — provider fails", () => {
  it("returns false when the provider throws (no re-throw)", async () => {
    streamSpy.mockRejectedValue(new Error("Murf TTS error 402: out of credits"));

    const result = await streamTTSSafe(
      "Rage text",
      "Natalie",
      () => {},
      makeLogger(),
    );

    expect(result).toBe(false);
  });

  it("logs the provider error at error level with the provider name", async () => {
    const providerErr = new Error("Murf TTS error 402: out of credits");
    streamSpy.mockRejectedValue(providerErr);

    const log = makeLogger();
    await streamTTSSafe("Rage text", "Natalie", () => {}, log);

    expect(log.errors).toHaveLength(1);
    expect(log.errors[0]!.msg).toMatch(/voice unavailable/i);
    const obj = log.errors[0]!.obj as { err: unknown; provider: string };
    expect(obj.err).toBe(providerErr);
    expect(obj.provider).toBe(activeTTSProvider.name);
  });

  it("delivers no audio chunks when the provider fails", async () => {
    streamSpy.mockRejectedValue(new Error("provider down"));

    const chunks: Buffer[] = [];
    await streamTTSSafe("Rage text", "Natalie", (c) => chunks.push(c), makeLogger());

    expect(chunks).toHaveLength(0);
  });

  it("does not invoke any second provider — the single provider is called once", async () => {
    streamSpy.mockRejectedValue(new Error("provider down"));

    await streamTTSSafe("Rage text", "Natalie", () => {}, makeLogger());

    expect(streamSpy).toHaveBeenCalledTimes(1);
  });
});
