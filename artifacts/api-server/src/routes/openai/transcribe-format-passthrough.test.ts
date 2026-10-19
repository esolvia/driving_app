/**
 * Regression tests for the production ffmpeg outage: the deployment image has
 * no ffmpeg, so wake-word transcription must pass m4a/webm/ogg/mp3/wav audio
 * containers straight through to OpenAI without converting to WAV.
 *
 * These tests use the REAL ensureCompatibleFormat (no mocks). Passthrough is
 * proven by buffer identity: convertToWav always produces a NEW wav buffer,
 * so `result.buffer === input` can only hold when ffmpeg was never invoked.
 *
 * Also tests buildAudioFile — the shared helper that builds the File object
 * passed to OpenAI transcriptions.create.  Covers the regression where
 * voice-messages was labelling every non-mp3 container as clip.wav/audio/wav.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import { Buffer } from "node:buffer";
import {
  detectAudioFormat,
  ensureCompatibleFormat,
} from "@workspace/integrations-openai-ai-server/audio";
import { buildAudioFile, AUDIO_MIME } from "./rage";

// ─── Minimal container headers (magic bytes only — format detection reads
// the first 12 bytes, never the full stream) ─────────────────────────────────

/** MP4/M4A: ....ftyp at offset 4 (what iOS/Safari record). */
function makeM4a(): Buffer {
  const buf = Buffer.alloc(64, 0x00);
  buf.writeUInt32BE(32, 0); // box size
  buf.write("ftypM4A ", 4, "ascii");
  return buf;
}

/** WebM: EBML header (Chrome/Firefox MediaRecorder). */
function makeWebm(): Buffer {
  return Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 0x00)]);
}

/** OGG: OggS capture pattern. */
function makeOgg(): Buffer {
  return Buffer.concat([Buffer.from("OggS", "ascii"), Buffer.alloc(60, 0x00)]);
}

/** WAV: RIFF....WAVE. */
function makeWav(): Buffer {
  const buf = Buffer.alloc(64, 0x00);
  buf.write("RIFF", 0, "ascii");
  buf.write("WAVE", 8, "ascii");
  return buf;
}

/** MP3: ID3 tag. */
function makeMp3(): Buffer {
  return Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.alloc(61, 0x00)]);
}

// ─── detectAudioFormat ────────────────────────────────────────────────────────

describe("detectAudioFormat — container magic bytes", () => {
  it("detects m4a (ftyp) as mp4", () => {
    expect(detectAudioFormat(makeM4a())).toBe("mp4");
  });
  it("detects webm (EBML)", () => {
    expect(detectAudioFormat(makeWebm())).toBe("webm");
  });
  it("detects ogg (OggS)", () => {
    expect(detectAudioFormat(makeOgg())).toBe("ogg");
  });
  it("detects wav (RIFF/WAVE)", () => {
    expect(detectAudioFormat(makeWav())).toBe("wav");
  });
  it("detects mp3 (ID3)", () => {
    expect(detectAudioFormat(makeMp3())).toBe("mp3");
  });
});

// ─── ensureCompatibleFormat — no ffmpeg for known containers ─────────────────

describe("ensureCompatibleFormat — passes known containers through without ffmpeg", () => {
  // Buffer identity is the proof: convertToWav writes temp files and returns
  // a freshly-read wav buffer, so a passthrough MUST return the same object.
  const cases: Array<[string, () => Buffer, string]> = [
    ["m4a/mp4", makeM4a, "mp4"],
    ["webm", makeWebm, "webm"],
    ["ogg", makeOgg, "ogg"],
    ["wav", makeWav, "wav"],
    ["mp3", makeMp3, "mp3"],
  ];

  for (const [label, make, expectedFormat] of cases) {
    it(`${label} input is returned untouched with format "${expectedFormat}"`, async () => {
      const input = make();
      const result = await ensureCompatibleFormat(input);
      expect(result.format).toBe(expectedFormat);
      expect(result.buffer).toBe(input); // same object ⇒ convertToWav never ran
    });
  }
});

// ─── buildAudioFile — correct MIME/filename for every container ───────────────
// Regression: the voice-messages route was labelling every non-mp3 container
// as "clip.wav" / "audio/wav", sending WebM/OGG bytes under WAV metadata.
// buildAudioFile is the shared helper that fixes both routes.

describe("buildAudioFile — filename extension matches container format", () => {
  const cases: Array<[string, "wav" | "mp3" | "mp4" | "webm" | "ogg", string]> = [
    ["wav", "wav", "clip.wav"],
    ["mp3", "mp3", "clip.mp3"],
    ["mp4/m4a", "mp4", "clip.m4a"],   // mp4 token → .m4a extension (iOS/Safari)
    ["webm", "webm", "clip.webm"],
    ["ogg", "ogg", "clip.ogg"],
  ];

  for (const [label, format, expectedName] of cases) {
    it(`${label} produces filename "${expectedName}"`, () => {
      const file = buildAudioFile(Buffer.alloc(8), format);
      expect(file.name).toBe(expectedName);
    });
  }
});

describe("buildAudioFile — MIME type matches container format", () => {
  const cases: Array<[string, "wav" | "mp3" | "mp4" | "webm" | "ogg", string]> = [
    ["wav", "wav", "audio/wav"],
    ["mp3", "mp3", "audio/mpeg"],
    ["mp4/m4a", "mp4", "audio/mp4"],
    ["webm", "webm", "audio/webm"],
    ["ogg", "ogg", "audio/ogg"],
  ];

  for (const [label, format, expectedType] of cases) {
    it(`${label} produces MIME type "${expectedType}"`, () => {
      const file = buildAudioFile(Buffer.alloc(8), format);
      expect(file.type).toBe(expectedType);
    });
  }
});

describe("buildAudioFile — AUDIO_MIME map covers all non-wav containers", () => {
  it("webm is NOT audio/wav (regression guard)", () => {
    expect(AUDIO_MIME["webm"]).not.toBe("audio/wav");
  });
  it("ogg is NOT audio/wav (regression guard)", () => {
    expect(AUDIO_MIME["ogg"]).not.toBe("audio/wav");
  });
  it("mp4 is NOT audio/wav (regression guard)", () => {
    expect(AUDIO_MIME["mp4"]).not.toBe("audio/wav");
  });
});

describe("buildAudioFile — buffer bytes are preserved", () => {
  it("File content matches the input buffer", async () => {
    const input = Buffer.from([0x00, 0x01, 0x02, 0x03]);
    const file = buildAudioFile(input, "webm");
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(Array.from(bytes)).toEqual([0x00, 0x01, 0x02, 0x03]);
  });
});
