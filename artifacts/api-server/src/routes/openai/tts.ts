/**
 * TTS provider layer for Road Rage.
 *
 * All speech in the app is synthesized by exactly ONE provider (currently
 * Murf Falcon 2). The provider sits behind the small `TTSProvider` interface
 * so a future vendor swap is a one-module change: implement the interface,
 * point `activeTTSProvider` at it, done.
 *
 * Audio contract (fixed, never guessed):
 *   raw PCM16, mono, 24 kHz — the mobile client wraps it in a WAV header.
 */

import { resolveNativeVoiceId, accentLocaleForVoiceId } from "./voices";

// ─── Provider interface ───────────────────────────────────────────────────────

export interface TTSProvider {
  /** Human-readable provider name, used in logs. */
  readonly name: string;
  /**
   * Synthesize `text` with the provider-native `voiceId`, streaming raw
   * PCM16 mono 24 kHz chunks to `onChunk`. Throws on any failure.
   * `languageCode` is the app's 2-letter speak language (e.g. "es").
   */
  stream(
    text: string,
    voiceId: string,
    onChunk: (chunk: Buffer) => void,
    languageCode?: string,
  ): Promise<void>;
}

// ─── Murf Falcon 2 provider ──────────────────────────────────────────────────

const MURF_STREAM_URL = "https://global.api.murf.ai/v1/speech/stream";

/** The single audio format Murf streams to us. The client assumes this. */
export const TTS_SAMPLE_RATE = 24000;

/**
 * Languages the app's profile can request (companion.ts VALID_SPEAK_LANGUAGES)
 * mapped to Murf locales with native Falcon 2 coverage. Non-English entries
 * must have a matching pair in NATIVE_VOICE_PAIRS_BY_LANGUAGE (voices.ts) —
 * the en-US character voice is swapped for the same-register native voice.
 * Languages absent here (e.g. "ar") log a clear error (below) and are
 * synthesized best-effort with the en-US voice, no locale hint.
 */
export const MURF_LOCALE_BY_LANGUAGE: Record<string, string> = {
  en: "en-US",
  es: "es-MX",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
  pt: "pt-BR",
  zh: "zh-CN",
  ja: "ja-JP",
  ko: "ko-KR",
  hi: "hi-IN",
  nl: "nl-NL",
};

export const murfProvider: TTSProvider = {
  name: "murf-falcon2",

  async stream(text, voiceId, onChunk, languageCode) {
    const apiKey = process.env.MURF_API_KEY;
    if (!apiKey) throw new Error("MURF_API_KEY is not set");

    let locale = MURF_LOCALE_BY_LANGUAGE[languageCode ?? "en"];
    if (languageCode && languageCode !== "en") {
      if (!locale) {
        // Clear, greppable error: the app allowed a speak language Murf does
        // not natively support. We still synthesize (Falcon 2 will read the
        // text with an en-US voice) rather than going silent.
        console.error(
          `[tts] Murf Falcon 2 has no native voices for speak language "${languageCode}" — ` +
            `synthesizing without a locale hint. Add a native voice mapping if this language matters.`,
        );
      } else {
        // Swap the en-US character voice for the same-register native voice
        // so the driver hears their language spoken by a native speaker.
        voiceId = resolveNativeVoiceId(languageCode, voiceId) ?? voiceId;
      }
    } else {
      // Accented English (e.g. British "en-UK-theo"): Murf rejects an en-US
      // locale for a non-US voice — send the voice's own locale instead.
      const accentLocale = accentLocaleForVoiceId(voiceId);
      if (accentLocale) locale = accentLocale;
    }

    const res = await fetch(MURF_STREAM_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        voiceId,
        model: "falcon-2",
        format: "PCM",
        sampleRate: TTS_SAMPLE_RATE,
        channelType: "MONO",
        ...(locale ? { locale } : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Murf TTS error ${res.status}: ${body}`);
    }
    if (!res.body) throw new Error("Murf returned empty body");

    const reader = res.body.getReader();
    let firstChunk = true;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      let buf = Buffer.from(value);
      // Defensive: Murf labels the stream audio/wav. Today the bytes are raw
      // PCM, but if Murf ever prepends a RIFF/WAV header, strip it so the
      // client's fixed-format PCM contract holds (a doubled WAV header is
      // exactly the kind of static this migration exists to kill).
      if (firstChunk) {
        firstChunk = false;
        if (
          buf.length >= 44 &&
          buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 // "RIFF"
        ) {
          buf = buf.subarray(44);
          if (!buf.length) continue;
        }
      }
      onChunk(buf);
    }
  },
};

/** The one provider every spoken line in the app goes through. */
export const activeTTSProvider: TTSProvider = murfProvider;

// ─── Safe wrapper used by routes ─────────────────────────────────────────────

// ─── Cat Ladies duo speech ───────────────────────────────────────────────────

import { CATLADIES_DUO_VOICES } from "./voices";
import { parseDuoTurns } from "./duoSpeech";

type DuoSegment = { voiceId: string; text: string };

/**
 * INTENTIONAL EXCEPTION: Cat Ladies ignore cultural accent voices. Jae and
 * Adrienne are two specific real people whose fixed voices (eventually their
 * cloned voices) ARE the characters — a British cultural voice must not
 * recast them. Accent pairs apply only to the generic character quartets.
 *
 * Split a Cat Ladies reply into per-speaker voice segments. Tags are matched
 * anywhere in the text (quips arrive as a single line); untagged text
 * (nav instructions) defaults to Jae. Consecutive same-speaker turns merge
 * into one TTS call. Parsing lives in duoSpeech.ts.
 */
export function splitDuoSegments(text: string): DuoSegment[] {
  return parseDuoTurns(text).map((turn) => ({
    voiceId: turn.speaker === "jae" ? CATLADIES_DUO_VOICES.jae : CATLADIES_DUO_VOICES.adrienne,
    text: turn.text,
  }));
}

/**
 * Stream a Cat Ladies duo reply: each JAE:/ADRIENNE: segment is synthesized
 * with its own Murf voice, in order, into the same PCM chunk stream (raw
 * PCM16 mono 24 kHz concatenates cleanly). Returns true when every segment
 * streamed; false if any segment failed (caller emits tts_unavailable).
 */
export async function streamDuoTTSSafe(
  text: string,
  onChunk: (chunk: Buffer) => void,
  log: { error: (obj: object, msg: string) => void },
  languageCode?: string,
): Promise<boolean> {
  const segments = splitDuoSegments(text);
  if (!segments.length) return true;
  for (const seg of segments) {
    const ok = await streamTTSSafe(seg.text, seg.voiceId, onChunk, log, languageCode);
    if (!ok) return false;
  }
  return true;
}

/**
 * Stream TTS via the active provider. Returns true when audio streamed
 * successfully, false on failure — the caller should emit the client-facing
 * `tts_unavailable` event. There is deliberately NO fallback provider.
 */
export async function streamTTSSafe(
  text: string,
  voiceId: string,
  onChunk: (chunk: Buffer) => void,
  log: { error: (obj: object, msg: string) => void },
  languageCode?: string,
): Promise<boolean> {
  try {
    await activeTTSProvider.stream(text, voiceId, onChunk, languageCode);
    return true;
  } catch (err) {
    log.error(
      { err, provider: activeTTSProvider.name },
      "TTS provider failed — voice unavailable",
    );
    return false;
  }
}
