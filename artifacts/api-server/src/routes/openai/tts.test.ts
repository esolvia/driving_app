/**
 * Tests for murfProvider — the Murf Falcon 2 TTS streaming provider.
 *
 * Covers:
 *  - POST to the Murf stream URL with the api-key header and the fixed
 *    Falcon 2 body (model, format PCM, sampleRate 24000, channelType MONO)
 *  - Streamed chunks are forwarded to onChunk in order
 *  - A leading 44-byte RIFF/WAV header on the first chunk is stripped so the
 *    client's fixed raw-PCM contract holds
 *  - Non-2xx response → throws with the status code in the message
 *  - Empty body → throws
 *  - Missing MURF_API_KEY → throws immediately without touching the network
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { murfProvider, TTS_SAMPLE_RATE } from "./tts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal ReadableStream that emits the provided byte arrays in order. */
function makeStream(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let idx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++]!);
      } else {
        controller.close();
      }
    },
  });
}

/** Build a fake successful fetch Response streaming the given chunks. */
function makeFetchResponse(...chunks: Uint8Array[]): Response {
  return {
    ok: true,
    status: 200,
    body: makeStream(...chunks),
    text: async () => "",
  } as unknown as Response;
}

/** Build a fake error fetch Response. */
function makeErrorResponse(status: number, body: string): Response {
  return {
    ok: false,
    status,
    body: null,
    text: async () => body,
  } as unknown as Response;
}

/** Build a fake 44-byte RIFF/WAV header followed by `payload`. */
function withRiffHeader(payload: Uint8Array): Uint8Array {
  const buf = new Uint8Array(44 + payload.length);
  // "RIFF" magic bytes at the start.
  buf[0] = 0x52; // R
  buf[1] = 0x49; // I
  buf[2] = 0x46; // F
  buf[3] = 0x46; // F
  buf.set(payload, 44);
  return buf;
}

const MURF_STREAM_URL = "https://global.api.murf.ai/v1/speech/stream";

// ---------------------------------------------------------------------------
// Mock global fetch so no real HTTP calls are made
// ---------------------------------------------------------------------------

let mockFetch: ReturnType<typeof vi.fn>;
let savedKey: string | undefined;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
  savedKey = process.env.MURF_API_KEY;
  process.env.MURF_API_KEY = "test-key";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.MURF_API_KEY;
  else process.env.MURF_API_KEY = savedKey;
});

// ---------------------------------------------------------------------------
// Request shape — URL, headers, body
// ---------------------------------------------------------------------------

describe("murfProvider — request shape", () => {
  it("POSTs to the Murf stream URL with the api-key header", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01, 0x02])));

    await murfProvider.stream("Hello!", "Natalie", () => {});

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(MURF_STREAM_URL);
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["api-key"]).toBe("test-key");
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("sends the fixed Falcon 2 body: model, format PCM, sampleRate 24000, channelType MONO", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01, 0x02])));

    await murfProvider.stream("Turn left ahead.", "Maverick", () => {});

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.text).toBe("Turn left ahead.");
    expect(body.voiceId).toBe("Maverick");
    expect(body.model).toBe("falcon-2");
    expect(body.format).toBe("PCM");
    expect(body.sampleRate).toBe(24000);
    expect(body.sampleRate).toBe(TTS_SAMPLE_RATE);
    expect(body.channelType).toBe("MONO");
  });

  it("includes an en-US locale hint for the default (English) language", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01, 0x02])));

    await murfProvider.stream("Hi", "Natalie", () => {}, "en");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.locale).toBe("en-US");
  });

  it("accented English voice (en-UK) sends its own locale, not en-US — Murf rejects en-US for UK voices", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01, 0x02])));

    await murfProvider.stream("Right then, off we go.", "en-UK-theo", () => {}, "en");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.voiceId).toBe("en-UK-theo");
    expect(body.locale).toBe("en-UK");
  });

  it("accented English voice with no languageCode also gets its own locale", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01, 0x02])));

    await murfProvider.stream("Hello.", "en-UK-ruby", () => {});

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.locale).toBe("en-UK");
  });

  it("British voice + Spanish speak language swaps to the native Spanish voice with es-MX locale", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01, 0x02])));

    await murfProvider.stream("Gira a la izquierda.", "en-UK-theo", () => {}, "es");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.voiceId).toBe("es-MX-carlos");
    expect(body.locale).toBe("es-MX");
  });
});

// ---------------------------------------------------------------------------
// Chunk delivery
// ---------------------------------------------------------------------------

describe("murfProvider — chunk delivery", () => {
  it("forwards all chunks to onChunk in arrival order", async () => {
    mockFetch.mockResolvedValue(
      makeFetchResponse(
        new Uint8Array([0x01, 0x02]),
        new Uint8Array([0x03, 0x04]),
        new Uint8Array([0x05, 0x06]),
      ),
    );

    const received: number[][] = [];
    await murfProvider.stream("Hi", "Natalie", (c) => received.push(Array.from(c)));

    expect(received).toEqual([
      [0x01, 0x02],
      [0x03, 0x04],
      [0x05, 0x06],
    ]);
  });

  it("skips empty chunks without calling onChunk", async () => {
    mockFetch.mockResolvedValue(
      makeFetchResponse(new Uint8Array(0), new Uint8Array([0x10, 0x20])),
    );

    const received: Buffer[] = [];
    await murfProvider.stream("Hi", "Natalie", (c) => received.push(c));

    expect(received).toHaveLength(1);
    expect(received[0]!.length).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// RIFF/WAV header stripping on the first chunk
// ---------------------------------------------------------------------------

describe("murfProvider — RIFF header stripping", () => {
  it("strips a 44-byte RIFF header from a first chunk that starts with 'RIFF'", async () => {
    const payload = new Uint8Array([0x11, 0x22, 0x33, 0x44]);
    mockFetch.mockResolvedValue(makeFetchResponse(withRiffHeader(payload)));

    const received: Buffer[] = [];
    await murfProvider.stream("Hi", "Natalie", (c) => received.push(c));

    expect(received).toHaveLength(1);
    expect(Array.from(received[0]!)).toEqual([0x11, 0x22, 0x33, 0x44]);
  });

  it("does NOT strip bytes from a first chunk that is raw PCM (no RIFF magic)", async () => {
    const pcm = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    mockFetch.mockResolvedValue(makeFetchResponse(pcm));

    const received: Buffer[] = [];
    await murfProvider.stream("Hi", "Natalie", (c) => received.push(c));

    expect(received).toHaveLength(1);
    expect(Array.from(received[0]!)).toEqual([0x00, 0x01, 0x02, 0x03]);
  });

  it("only strips the header from the first chunk, not subsequent ones", async () => {
    const payload = new Uint8Array([0xaa, 0xbb]);
    const second = new Uint8Array([0x52, 0x49, 0x46, 0x46]); // "RIFF" bytes mid-stream
    mockFetch.mockResolvedValue(
      makeFetchResponse(withRiffHeader(payload), second),
    );

    const received: number[][] = [];
    await murfProvider.stream("Hi", "Natalie", (c) => received.push(Array.from(c)));

    expect(received).toEqual([
      [0xaa, 0xbb],
      [0x52, 0x49, 0x46, 0x46],
    ]);
  });
});

// ---------------------------------------------------------------------------
// Error responses
// ---------------------------------------------------------------------------

describe("murfProvider — HTTP error responses", () => {
  it("throws with the status code when Murf returns 401", async () => {
    mockFetch.mockResolvedValue(makeErrorResponse(401, "Unauthorized"));

    await expect(
      murfProvider.stream("Hi", "Natalie", () => {}),
    ).rejects.toThrow(/401/);
  });

  it("includes the response body in the error message", async () => {
    mockFetch.mockResolvedValue(makeErrorResponse(500, "internal server error"));

    await expect(
      murfProvider.stream("Hi", "Natalie", () => {}),
    ).rejects.toThrow(/internal server error/i);
  });

  it("throws when Murf returns a 200 with no body", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      body: null,
      text: async () => "",
    } as unknown as Response);

    await expect(
      murfProvider.stream("Hi", "Natalie", () => {}),
    ).rejects.toThrow(/empty body/i);
  });
});

// ---------------------------------------------------------------------------
// Missing API key guard
// ---------------------------------------------------------------------------

describe("murfProvider — missing API key", () => {
  it("throws immediately when MURF_API_KEY is not set", async () => {
    delete process.env.MURF_API_KEY;

    await expect(
      murfProvider.stream("Hi", "Natalie", () => {}),
    ).rejects.toThrow(/MURF_API_KEY/i);

    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Native language routing — locale hint + voice swap
// ---------------------------------------------------------------------------

import { MURF_LOCALE_BY_LANGUAGE } from "./tts";
import { NATIVE_VOICE_PAIRS_BY_LANGUAGE } from "./voices";

describe("murfProvider — native language routing", () => {
  it("every non-English locale mapping has a matching native voice pair", () => {
    for (const lang of Object.keys(MURF_LOCALE_BY_LANGUAGE)) {
      if (lang === "en") continue;
      expect(
        NATIVE_VOICE_PAIRS_BY_LANGUAGE[lang],
        `MURF_LOCALE_BY_LANGUAGE has "${lang}" but voices.ts has no native pair`,
      ).toBeDefined();
    }
  });

  it("swaps a female en-US voice for the native female voice and sends the native locale (es)", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01])));

    await murfProvider.stream("Hola, gira a la izquierda.", "Natalie", () => {}, "es");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.locale).toBe("es-MX");
    expect(body.voiceId).toBe(NATIVE_VOICE_PAIRS_BY_LANGUAGE.es!.female);
  });

  it("swaps a male en-US voice for the native male voice (de)", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01])));

    await murfProvider.stream("Links abbiegen.", "Maverick", () => {}, "de");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.locale).toBe("de-DE");
    expect(body.voiceId).toBe(NATIVE_VOICE_PAIRS_BY_LANGUAGE.de!.male);
  });

  it("keeps the en-US voice and omits the locale for unsupported languages (ar)", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01])));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await murfProvider.stream("مرحبا", "Natalie", () => {}, "ar");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.locale).toBeUndefined();
    expect(body.voiceId).toBe("Natalie");
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('"ar"'),
    );
    errSpy.mockRestore();
  });

  it("does not swap the voice for English", async () => {
    mockFetch.mockResolvedValue(makeFetchResponse(new Uint8Array([0x01])));

    await murfProvider.stream("Turn left.", "Maverick", () => {}, "en");

    const [, init] = mockFetch.mock.calls[0]! as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.voiceId).toBe("Maverick");
    expect(body.locale).toBe("en-US");
  });
});
