import { Router, type IRouter } from "express";
import {
  SendRageMessageBody,
  SendRageVoiceMessageBody,
  SpeakRageLineBody,
  GenerateRageQuipBody,
  GenerateRageRantBody,
  TranscribeAudioBody,
  isSanitizedQuip,
} from "@workspace/api-zod";

// Re-export so tests that import isSanitizedQuip from this module still work.
export { isSanitizedQuip } from "@workspace/api-zod";
import { openai } from "@workspace/integrations-openai-ai-server";
import {
  ensureCompatibleFormat,
} from "@workspace/integrations-openai-ai-server/audio";
import {
  systemPrompt,
  buildCompanionSystemPrompt,
  rageRantPrompt,
  rageRantPromptFromProfile,
  KAREN_DEFAULTS,
  NEUTRAL_DEFAULTS,
  type CompanionProfile,
} from "./persona";
import { selectQuipPrompts } from "./quipPrompts";
import { streamTTSSafe, streamDuoTTSSafe } from "./rage/tts";
import { prettifyDuoText } from "./duoSpeech";
import { createNavTagFilter, extractNavTag, NAV_TAG_PROMPT } from "../../lib/navTag";
import { resolveVoiceId, resolveCharacterVoiceId } from "./voices";
import { getCompanionProfile, getCompanionMemory } from "../companion";
import { VALID_CHARACTER_TYPES, KID_SAFE_CHARACTER_TYPES } from "./persona";
import jwt from "jsonwebtoken";
import {
  isAudioTooShort,
  isBlankTranscript,
  isHistoryTooLong,
  isQuipContextTooLong,
  isQuipEventTooLong,
  isSpeakTextTooLong,
  isTranscriptTooLong,
  MAX_HISTORY_TURN_CHARS,
  MIN_VOICE_AUDIO_BYTES,
  QUIP_CONTEXT_MAX_LENGTH,
  QUIP_EVENT_MAX_LENGTH,
  RANT_TRANSCRIPT_MAX_LENGTH,
  SPEAK_TEXT_MAX_LENGTH,
  VOICE_HISTORY_MAX_CHARS,
} from "./rage/guards";
import {
  transcribeWithFallback,
  TRANSCRIBE_FALLBACK_MODEL,
  TRANSCRIBE_PRIMARY_MODEL,
} from "./rage/transcription";

export {
  isAudioTooShort,
  isBlankTranscript,
  isHistoryTooLong,
  isQuipContextTooLong,
  isQuipEventTooLong,
  isSpeakTextTooLong,
  isTranscriptTooLong,
  MAX_HISTORY_TURN_CHARS,
  MIN_VOICE_AUDIO_BYTES,
  QUIP_CONTEXT_MAX_LENGTH,
  QUIP_EVENT_MAX_LENGTH,
  RANT_TRANSCRIPT_MAX_LENGTH,
  SPEAK_TEXT_MAX_LENGTH,
  transcribeWithFallback,
  TRANSCRIBE_FALLBACK_MODEL,
  TRANSCRIBE_PRIMARY_MODEL,
  VOICE_HISTORY_MAX_CHARS,
};

const JWT_SECRET = process.env.SESSION_SECRET!;

/**
 * Try to extract the userId from the Bearer token in the Authorization header.
 * Returns undefined when the header is absent or the token is invalid — callers
 * should fall back to neutral defaults rather than returning an error.
 */
function tryExtractUserId(req: import("express").Request): number | undefined {
  const header = req.headers.authorization as string | undefined;
  if (!header?.startsWith("Bearer ")) return undefined;
  try {
    const decoded = jwt.verify(header.slice(7), JWT_SECRET) as { userId?: number };
    return typeof decoded.userId === "number" ? decoded.userId : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Attempt to load the companion profile + memory for the authenticated user.
 * Returns { profile: undefined, memory: undefined } when the user is not
 * authenticated or the DB call fails — callers fall back to neutral defaults.
 */
async function tryLoadCompanion(
  req: import("express").Request,
): Promise<{ profile: CompanionProfile | undefined; memory: string | null }> {
  const userId = tryExtractUserId(req);
  if (!userId) {
    // Unauthenticated calls always get the fixed default persona/voice —
    // character hints only apply as a recovery path for signed-in users
    // whose profile load failed.
    return { profile: undefined, memory: null };
  }
  try {
    const [profile, memory] = await Promise.all([
      getCompanionProfile(userId),
      getCompanionMemory(userId),
    ]);
    return { profile: profile ?? synthesizeProfileFromHint(req), memory };
  } catch {
    return { profile: synthesizeProfileFromHint(req), memory: null };
  }
}

/**
 * Last line of defense against a profile-load failure silently changing the
 * companion's voice: when the DB profile can't be loaded (expired token,
 * missing auth header, DB hiccup), the mobile app's `characterHint` body field
 * lets us still speak as the driver's chosen character. Missing or unknown
 * hints resolve to `undefined`, which callers turn into the NEUTRAL persona —
 * never Karen. Karen only appears when the hint explicitly names her.
 * Conservative defaults: mild profanity, no sexual content, and kid-safe
 * characters clamped to none — the real profile always wins when available.
 */
export function synthesizeProfileFromHint(
  req: import("express").Request,
): CompanionProfile | undefined {
  const hint = (req.body as Record<string, unknown> | undefined)?.characterHint;
  if (typeof hint !== "string") return undefined;
  if (!(VALID_CHARACTER_TYPES as readonly string[]).includes(hint)) return undefined;
  if (hint === "karen") {
    // The driver explicitly chose Karen — keep her classic persona so a
    // profile-load hiccup doesn't change her voice.
    return { ...KAREN_DEFAULTS, profanity_level: "heavy" };
  }
  const kidSafe = KID_SAFE_CHARACTER_TYPES.includes(hint);
  return {
    ...NEUTRAL_DEFAULTS,
    character_type: hint,
    companion_name: "",
    profanity_level: kidSafe ? "none" : "mild",
    sexual_content_level: "none",
  };
}

// ─── TTS ──────────────────────────────────────────────────────────────────────
// All speech goes through the single Murf Falcon 2 provider in ./tts — there
// is deliberately no fallback provider. On failure the routes emit the
// client-facing `tts_unavailable` event.

// ─── News cache (30-minute TTL per server instance) ──────────────────────────

const NEWS_CACHE_TTL_MS = 30 * 60 * 1_000;
let newsCacheHeadlines: string | null = null;
let newsCacheExpiry = 0;

/**
 * Fetch 3-5 current news headlines using an OpenAI web-search-capable model.
 * The result is cached for 30 minutes so back-to-back trips never hammer the API.
 * Returns null silently on any error so callers always degrade gracefully.
 */
async function fetchHeadlines(): Promise<string | null> {
  // Skip in test environments — the shared openai mock is reserved for quip/chat calls.
  if (process.env.NODE_ENV === "test") return null;
  if (newsCacheHeadlines && Date.now() < newsCacheExpiry) {
    return newsCacheHeadlines;
  }
  try {
    // Cast to ChatCompletion explicitly — we never stream this call.
    type NonStreamCompletion = { choices: Array<{ message: { content: string | null } }> };
    const response = await openai.chat.completions.create({
      model: "gpt-4o-search-preview",
      messages: [
        {
          role: "user",
          content:
            "List exactly 4 major news headlines from today in a brief bulleted list. Only the headlines — no URLs, no dates, no extra explanation.",
        },
      ],
    } as Parameters<typeof openai.chat.completions.create>[0]) as unknown as NonStreamCompletion;
    const headlines = response.choices[0]?.message?.content?.trim() ?? null;
    if (headlines) {
      newsCacheHeadlines = headlines;
      newsCacheExpiry = Date.now() + NEWS_CACHE_TTL_MS;
    }
    return headlines;
  } catch {
    // Web search model unavailable or proxy doesn't support it — skip silently
    return null;
  }
}

// ─── Audio file builder (shared by transcribe + voice-messages routes) ───────

/**
 * Map ensureCompatibleFormat's format token to the correct filename extension
 * and MIME type expected by OpenAI.  M4A uses the "mp4" format token but
 * needs the ".m4a" extension so the API identifies the container correctly.
 */
export const AUDIO_MIME: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  mp4: "audio/mp4",
  webm: "audio/webm",
  ogg: "audio/ogg",
};

export function buildAudioFile(
  buffer: Buffer,
  format: "wav" | "mp3" | "mp4" | "webm" | "ogg",
): File {
  const ext = format === "mp4" ? "m4a" : format;
  return new File([new Uint8Array(buffer)], `clip.${ext}`, {
    type: AUDIO_MIME[format] ?? "audio/wav",
  });
}

const router: IRouter = Router();

type Turn = { role: "user" | "assistant"; content: string };

export function historyMessages(history: Turn[] | undefined) {
  return (history ?? []).slice(-12).map((t) => ({
    role: t.role,
    content: truncateTurnContent(t.content),
  }));
}

function sseHeaders(res: import("express").Response) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
}

/**
 * Sentence-pipelined TTS (#convo-latency): start synthesizing completed
 * sentences while the LLM is still streaming the rest of the reply, instead
 * of waiting for the full reply text. Cuts 1-2s off conversational replies.
 * Murf calls are chained sequentially so audio chunks stay in order.
 */
/** Words whose trailing period is an abbreviation, not a sentence end. */
const SENTENCE_ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "st", "jr", "sr", "prof", "rev", "gen", "rep",
  "sen", "gov", "lt", "sgt", "capt", "col", "maj", "ave", "blvd", "rd",
  "ln", "hwy", "mt", "ft", "vs", "etc", "approx", "dept", "est", "min",
  "no", "e", "w", "n", "s", "u", "inc", "co",
]);

export function createSentenceTTSQueue(
  synth: (text: string, emit: (chunk: Buffer) => void) => Promise<boolean>,
  emit: (chunk: Buffer) => void,
) {
  let buf = "";
  let ok = true;
  let queuedAny = false;

  // Prefetch pipeline (#convo-gaps): Murf synthesis for sentence N+1 starts
  // while sentence N's audio is still streaming to the client, so playback
  // never drains between sentences. Chunks are still EMITTED strictly in
  // sentence order — each job buffers into its own queue and the emit chain
  // drains jobs one at a time.
  const MAX_PREFETCH = 2;
  type Job = { chunks: Buffer[]; done: boolean; ok: boolean; wake: (() => void) | null };
  const waiting: { text: string; job: Job }[] = [];
  let inFlight = 0;
  let emitChain: Promise<void> = Promise.resolve();

  const startNext = () => {
    if (inFlight >= MAX_PREFETCH) return;
    const next = waiting.shift();
    if (!next) return;
    inFlight++;
    synth(next.text, (c) => {
      next.job.chunks.push(c);
      next.job.wake?.();
    })
      .then((res) => {
        next.job.ok = res;
      })
      .catch(() => {
        next.job.ok = false;
      })
      .finally(() => {
        next.job.done = true;
        next.job.wake?.();
        inFlight--;
        startNext();
      });
  };

  const drainJob = async (job: Job) => {
    // Stop-on-failure: once one sentence fails, skip the rest instead of
    // audibly dropping a middle sentence and continuing — a truncated
    // reply is recoverable (text still streams), a gap is just confusing.
    if (!ok) return;
    let i = 0;
    while (true) {
      while (i < job.chunks.length) emit(job.chunks[i++]);
      if (job.done && i >= job.chunks.length) break;
      await new Promise<void>((res) => {
        job.wake = res;
        // A chunk/done may have landed between the checks above and this
        // assignment — resolve immediately so we never wait on a dead wake.
        if (job.done || i < job.chunks.length) res();
      });
      job.wake = null;
    }
    if (!job.ok) ok = false;
  };

  const queue = (text: string) => {
    const t = text.trim();
    if (!t) return;
    queuedAny = true;
    const job: Job = { chunks: [], done: false, ok: true, wake: null };
    waiting.push({ text: t, job });
    startNext();
    emitChain = emitChain.then(() => drainJob(job));
  };
  return {
    push(delta: string) {
      buf += delta;
      // Flush up to the LAST completed sentence: punctuation followed by
      // whitespace. Decimals ("3.5") never match (no whitespace after dot),
      // and boundaries after common abbreviations ("Mr. Smith") are skipped.
      const re = /[.!?…]["')\]]*\s/g;
      let lastEnd = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(buf))) {
        const before = buf.slice(0, m.index);
        const word = /([A-Za-z]+)$/.exec(before)?.[1]?.toLowerCase();
        if (word && SENTENCE_ABBREVIATIONS.has(word)) continue;
        lastEnd = m.index + m[0].length;
      }
      if (lastEnd > 0) {
        queue(buf.slice(0, lastEnd));
        buf = buf.slice(lastEnd);
      }
    },
    /** Flush the remainder and wait for all queued synthesis to finish. */
    async finish(): Promise<{ ok: boolean; queuedAny: boolean }> {
      queue(buf);
      buf = "";
      await emitChain;
      return { ok, queuedAny };
    },
  };
}

// ─── Route: /openai/rage/messages ────────────────────────────────────────────
/** Text chat: streaming SSE of { content } chunks. */
router.post("/openai/rage/messages", async (req, res) => {
  const parsed = SendRageMessageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { content, rageLevel, context, history } = parsed.data;
  // Optional flag (not in the generated schema — read manually): when true,
  // the reply is ALSO synthesized to audio sentence-by-sentence while the LLM
  // streams, so conversation turns need one round-trip instead of two
  // (#convo-latency). Text-only callers are unaffected.
  const wantAudio =
    (req.body as Record<string, unknown> | undefined)?.speak === true;

  if (isBlankTranscript(content)) {
    res.status(400).json({ error: "content is required" });
    return;
  }
  if (isHistoryTooLong(history as Turn[] | undefined)) {
    res.status(400).json({
      error: `message history must be ${VOICE_HISTORY_MAX_CHARS} characters or fewer in total`,
    });
    return;
  }

  // Load companion profile + today's news for authenticated users; fall back to neutral defaults.
  const [{ profile, memory }, news] = await Promise.all([
    tryLoadCompanion(req),
    fetchHeadlines(),
  ]);
  let sysPromptText = profile
    ? buildCompanionSystemPrompt(profile, memory, { context, news: news ?? undefined })
    : systemPrompt(rageLevel, context);
  // Voice conversations can set navigation hands-free (#voice-nav). Text-only
  // chat callers don't get the tag — there's no map handoff to receive it.
  if (wantAudio) sysPromptText += NAV_TAG_PROMPT;

  try {
    // Stage timing (#reply-latency): server-side proof of where reply latency
    // goes — first LLM delta and first TTS audio byte relative to request start.
    const t0 = Date.now();
    let firstDeltaAt = 0;
    let firstAudioAt = 0;
    sseHeaders(res);
    const stream = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      messages: [
        { role: "system", content: sysPromptText },
        ...historyMessages(history as Turn[] | undefined),
        { role: "user", content },
      ],
      stream: true,
    });

    const isDuo = profile?.character_type === "catladies";
    const chatVoiceId = profile
      ? resolveCharacterVoiceId(profile.character_type, profile.sex, profile.cultural_voice)
      : resolveVoiceId(undefined);
    const writeChatAudio = (chunk: Buffer) => {
      if (!firstAudioAt) {
        firstAudioAt = Date.now();
        req.log.info(
          { firstAudioMs: firstAudioAt - t0, firstDeltaMs: firstDeltaAt ? firstDeltaAt - t0 : null },
          "rage timing: first audio chunk",
        );
      }
      res.write(
        `data: ${JSON.stringify({ type: "audio", data: chunk.toString("base64") })}\n\n`,
      );
    };
    const ttsQueue = createSentenceTTSQueue(
      (sentence, emit) =>
        streamTTSSafe(sentence, chatVoiceId, emit, req.log, profile?.speak_language),
      writeChatAudio,
    );
    // Hands-free navigation (#voice-nav): a leading [NAVIGATE: …] tag is held
    // back from text/TTS and surfaced as a structured SSE event instead.
    const navFilter = createNavTagFilter();
    let navEmitted = false;
    const emitNavigate = (q: string) => {
      if (navEmitted) return;
      navEmitted = true;
      res.write(`data: ${JSON.stringify({ type: "navigate", data: q })}\n\n`);
      req.log.info({ navigate: q }, "rage: navigate tag");
    };
    const emitContent = (text: string) => {
      if (!text) return;
      res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
      if (wantAudio && !isDuo) ttsQueue.push(text);
    };
    let fullReply = "";
    let rawReply = "";
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta?.content;
      if (delta) {
        if (!firstDeltaAt) firstDeltaAt = Date.now();
        rawReply += delta;
        // Duo replies carry speaker tags that may split mid-sentence — they
        // can't pipeline; buffered and synthesized in one pass below.
        if (isDuo) continue;
        const out = wantAudio ? navFilter.feed(delta) : delta;
        if (navFilter.navigate) emitNavigate(navFilter.navigate);
        fullReply += out;
        emitContent(out);
      }
    }
    if (!isDuo && wantAudio) {
      const tail = navFilter.flush();
      if (navFilter.navigate) emitNavigate(navFilter.navigate);
      fullReply += tail;
      emitContent(tail);
    }
    if (isDuo) {
      // Duo mode is buffered — strip a leading tag from the whole reply.
      const { text, navigate } = wantAudio ? extractNavTag(rawReply) : { text: rawReply, navigate: null };
      if (navigate) emitNavigate(navigate);
      fullReply = text;
      if (fullReply) res.write(`data: ${JSON.stringify({ content: fullReply })}\n\n`);
    }
    if (wantAudio && fullReply) {
      const ttsOk = isDuo
        ? await streamDuoTTSSafe(fullReply, writeChatAudio, req.log, profile?.speak_language)
        : (await ttsQueue.finish()).ok;
      // (non-duo text was already pushed to the queue via emitContent)
      if (!ttsOk) {
        res.write(`data: ${JSON.stringify({ type: "tts_unavailable" })}\n\n`);
      }
    }
    req.log.info(
      {
        totalMs: Date.now() - t0,
        firstDeltaMs: firstDeltaAt ? firstDeltaAt - t0 : null,
        firstAudioMs: firstAudioAt ? firstAudioAt - t0 : null,
        speak: wantAudio,
      },
      "rage timing: /messages complete",
    );
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    req.log.error({ err }, "rage message failed");
    if (!res.headersSent) {
      res.status(500).json({ error: "The navigator is too angry to respond." });
    } else {
      res.write(`data: ${JSON.stringify({ error: true, done: true })}\n\n`);
      res.end();
    }
  }
});

// ─── Route: /openai/rage/voice-messages ──────────────────────────────────────
/**
 * Speech-to-speech: accepts base64 audio, streams back transcript + audio SSE.
 */
router.post("/openai/rage/voice-messages", async (req, res) => {
  const parsed = SendRageVoiceMessageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { audio, rageLevel, context, history } = parsed.data;

  if (isHistoryTooLong(history as Turn[] | undefined)) {
    res.status(400).json({
      error: `message history must be ${VOICE_HISTORY_MAX_CHARS} characters or fewer in total`,
    });
    return;
  }

  const raw = Buffer.from(parsed.data.audio, "base64");
  if (isAudioTooShort(raw)) {
    res.status(400).json({
      error: "audio payload is too short — no speech detected",
    });
    return;
  }

  try {
    // Stage timing (#reply-latency): transcript / first delta / first audio
    // relative to request start prove where server-side latency goes.
    const t0 = Date.now();
    let firstDeltaAt = 0;
    let firstAudioAt = 0;
    const { buffer, format } = await ensureCompatibleFormat(raw);
    const file = buildAudioFile(buffer, format);
    const transcript = await transcribeWithFallback(file, req.log);
    req.log.info({ transcriptMs: Date.now() - t0 }, "rage timing: transcript ready");

    sseHeaders(res);

    if (transcript) {
      res.write(
        `data: ${JSON.stringify({ type: "transcript", data: transcript })}\n\n`,
      );
    }

    if (!transcript || /^\[.*\]$/.test(transcript)) {
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
      return;
    }

    // Load companion profile + today's news for authenticated users; fall back to neutral defaults.
    const [{ profile: voiceProfile, memory: voiceMemory }, voiceNews] = await Promise.all([
      tryLoadCompanion(req),
      fetchHeadlines(),
    ]);
    const voiceSysPrompt =
      (voiceProfile
        ? buildCompanionSystemPrompt(voiceProfile, voiceMemory, { context, news: voiceNews ?? undefined })
        : systemPrompt(rageLevel, context)) + NAV_TAG_PROMPT;

    const chatStream = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      messages: [
        { role: "system", content: voiceSysPrompt },
        ...historyMessages(history as Turn[] | undefined),
        { role: "user", content: transcript },
      ],
      stream: true,
    });

    // Cat Ladies duo replies carry JAE:/ADRIENNE: control tags — buffer the
    // stream and send one cleaned reply event instead of raw tagged deltas.
    const isDuo = voiceProfile?.character_type === "catladies";
    const voiceId = voiceProfile
      ? resolveCharacterVoiceId(voiceProfile.character_type, voiceProfile.sex, voiceProfile.cultural_voice)
      : resolveVoiceId(undefined);
    const writeAudio = (chunk: Buffer) => {
      if (!firstAudioAt) {
        firstAudioAt = Date.now();
        req.log.info(
          { firstAudioMs: firstAudioAt - t0, firstDeltaMs: firstDeltaAt ? firstDeltaAt - t0 : null },
          "rage timing: first audio chunk",
        );
      }
      res.write(
        `data: ${JSON.stringify({ type: "audio", data: chunk.toString("base64") })}\n\n`,
      );
    };
    // Buffer this reply until it can pass the shared refusal guard. Unlike text
    // chat, a voice reply must never begin speaking an AI refusal before the
    // complete response is available for inspection.
    const ttsQueue = createSentenceTTSQueue(
      (sentence, emit) =>
        streamTTSSafe(sentence, voiceId, emit, req.log, voiceProfile?.speak_language),
      writeAudio,
    );
    let rawReplyText = "";
    for await (const chunk of chatStream) {
      const delta = chunk.choices?.[0]?.delta?.content;
      if (delta) {
        if (!firstDeltaAt) firstDeltaAt = Date.now();
        rawReplyText += delta;
      }
    }
    const { text: replyText, navigate } = extractNavTag(rawReplyText);
    // A valid tag-only reply has no spoken text by design; allow its structured
    // navigation event while continuing to reject blank untagged replies and
    // any refusal/censored text that follows a tag.
    const replyRejected =
      isSanitizedQuip(replyText) && !(navigate && replyText.trim() === "");
    if (replyRejected) {
      req.log.warn("rage voice reply rejected by sanitization guard");
      res.write(`data: ${JSON.stringify({ type: "tts_unavailable" })}\n\n`);
    } else {
      if (navigate) {
        res.write(`data: ${JSON.stringify({ type: "navigate", data: navigate })}\n\n`);
        req.log.info({ navigate }, "rage voice: navigate tag");
      }
      if (replyText) {
        res.write(
          `data: ${JSON.stringify({
            type: "reply",
            data: isDuo ? prettifyDuoText(replyText) : replyText,
          })}\n\n`,
        );
        // Cat Ladies duo: each JAE:/ADRIENNE: line gets its own voice.
        let ttsOk: boolean;
        if (isDuo) {
          ttsOk = await streamDuoTTSSafe(
            replyText,
            writeAudio,
            req.log,
            voiceProfile?.speak_language,
          );
        } else {
          ttsQueue.push(replyText);
          ttsOk = (await ttsQueue.finish()).ok;
        }
        if (!ttsOk) {
          res.write(`data: ${JSON.stringify({ type: "tts_unavailable" })}\n\n`);
        }
      }
    }
    req.log.info(
      {
        totalMs: Date.now() - t0,
        firstDeltaMs: firstDeltaAt ? firstDeltaAt - t0 : null,
        firstAudioMs: firstAudioAt ? firstAudioAt - t0 : null,
      },
      "rage timing: /voice-messages complete",
    );
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    req.log.error({ err }, "rage voice failed");
    if (!res.headersSent) {
      res.status(500).json({ error: "Rager lost their voice." });
    } else {
      res.write(`data: ${JSON.stringify({ error: true, done: true })}\n\n`);
      res.end();
    }
  }
});

// ─── Route: /openai/rage/speak ───────────────────────────────────────────────
/**
 * Text-to-speech for navigation events (turn instructions, wrong-turn rants,
 * destination roasts). Returns SSE stream of base64 audio chunks.
 */
router.post("/openai/rage/speak", async (req, res) => {
  const parsed = SpeakRageLineBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { text } = parsed.data;

  if (isBlankTranscript(text)) {
    res.status(400).json({ error: "text is required" });
    return;
  }
  if (isSpeakTextTooLong(text)) {
    res.status(400).json({
      error: `text must be ${SPEAK_TEXT_MAX_LENGTH} characters or fewer`,
    });
    return;
  }

  try {
    sseHeaders(res);
    // Resolve voice from the companion profile when authenticated; otherwise
    // use the server-owned default. The client no longer supplies a voice id.
    const { profile: speakProfile } = await tryLoadCompanion(req);
    const voiceId = speakProfile
      ? resolveCharacterVoiceId(speakProfile.character_type, speakProfile.sex, speakProfile.cultural_voice)
      : resolveVoiceId(undefined);
    const writeSpeakAudio = (chunk: Buffer) => {
      res.write(
        `data: ${JSON.stringify({ type: "audio", data: chunk.toString("base64") })}\n\n`,
      );
    };
    // Cat Ladies duo: tagged lines split to per-lady voices; untagged nav text speaks as Jae.
    const ttsOk = speakProfile?.character_type === "catladies"
      ? await streamDuoTTSSafe(text, writeSpeakAudio, req.log, speakProfile?.speak_language)
      : await streamTTSSafe(
          text,
          voiceId,
          writeSpeakAudio,
          req.log,
          speakProfile?.speak_language,
        );
    if (!ttsOk) {
      res.write(`data: ${JSON.stringify({ type: "tts_unavailable" })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    req.log.error({ err }, "rage speak failed");
    if (!res.headersSent) {
      res.status(500).json({ error: "Rager lost their voice." });
    } else {
      res.write(`data: ${JSON.stringify({ error: true, done: true })}\n\n`);
      res.end();
    }
  }
});

// ─── Route: /openai/rage/quips ───────────────────────────────────────────────
/**
 * Generate a context-aware Road Rage quip for a navigation event.
 */
router.post("/openai/rage/quips", async (req, res) => {
  const parsed = GenerateRageQuipBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { event, rageLevel, context, badDayMode, grudgeLevel, moodTone } = parsed.data;

  if (isBlankTranscript(event)) {
    res.status(400).json({ error: "event is required" });
    return;
  }
  if (isQuipEventTooLong(event)) {
    res.status(400).json({
      error: `event must be ${QUIP_EVENT_MAX_LENGTH} characters or fewer`,
    });
    return;
  }
  if (context !== undefined && isBlankTranscript(context)) {
    res.status(400).json({ error: "context must not be blank when provided" });
    return;
  }
  if (context !== undefined && isQuipContextTooLong(context)) {
    res.status(400).json({
      error: `context must be ${QUIP_CONTEXT_MAX_LENGTH} characters or fewer`,
    });
    return;
  }

  // Load companion profile + today's news for authenticated users.
  const [{ profile: quipProfile, memory: quipMemory }, quipNews] = await Promise.all([
    tryLoadCompanion(req),
    fetchHeadlines(),
  ]);

  try {
    const { sysPrompt, eventPrompt } = selectQuipPrompts(
      event,
      badDayMode ?? false,
      rageLevel,
      context,
      grudgeLevel,
      moodTone,
      quipProfile,
      quipMemory,
      quipNews,
    );
    const userInstruction = `${eventPrompt}\nRespond with ONLY the line you would say — one or two sentences, no quotes around it.`;

    const response = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 8192,
      messages: [
        { role: "system", content: sysPrompt },
        { role: "user", content: userInstruction },
      ],
    });
    let text = (response.choices[0]?.message?.content ?? "").trim();

    if (isSanitizedQuip(text)) {
      req.log.warn({ event, rageLevel }, "quip sanitized — retrying once");
      const retryResponse = await openai.chat.completions.create({
        model: "gpt-5.6-luna",
        max_completion_tokens: 8192,
        messages: [
          { role: "system", content: sysPrompt },
          { role: "user", content: userInstruction },
          {
            role: "user",
            content:
              "Stay fully in character. Do NOT apologise, refuse, or add disclaimers. Give me the single line, nothing else.",
          },
        ],
      });
      const retryText = (retryResponse.choices[0]?.message?.content ?? "").trim();
      if (retryText && !isSanitizedQuip(retryText)) {
        text = retryText;
      }
    }

    if (!text) {
      res.status(502).json({ error: "No quip generated" });
      return;
    }
    // Cat Ladies duo: clean speaker-control tags into display-friendly
    // "Jae: … / Adrienne: …" lines (the /speak duo splitter re-parses them).
    if (quipProfile?.character_type === "catladies") {
      text = prettifyDuoText(text);
    }
    res.json({ text });
  } catch (err) {
    req.log.error({ err }, "rage quip failed");
    res.status(500).json({ error: "Rager is too angry to quip right now." });
  }
});

// ─── Route: /openai/rage/rant ─────────────────────────────────────────────────
/** Driver vents — Rager goes nuclear on their behalf for ~60 seconds. */
router.post("/openai/rage/rant", async (req, res) => {
  const parsed = GenerateRageRantBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { transcript, rageLevel, driverName, badDayMode } = parsed.data;

  if (isBlankTranscript(transcript)) {
    res.status(400).json({ error: "transcript is required" });
    return;
  }
  if (isTranscriptTooLong(transcript)) {
    res.status(400).json({
      error: `transcript must be ${RANT_TRANSCRIPT_MAX_LENGTH} characters or fewer`,
    });
    return;
  }

  // Load companion profile + today's news for authenticated users; fall back to rage level.
  const [{ profile: rantProfile, memory: rantMemory }, rantNews] = await Promise.all([
    tryLoadCompanion(req),
    fetchHeadlines(),
  ]);
  const rantSysPrompt = rantProfile
    ? rageRantPromptFromProfile(rantProfile, driverName, rantMemory, rantNews, badDayMode ?? false)
    : rageRantPrompt(rageLevel, driverName);

  try {
    const textRes = await openai.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 400,
      messages: [
        { role: "system", content: rantSysPrompt },
        {
          role: "user",
          content: `The driver just said: "${transcript}"\n\nGO OFF. Defend them. Destroy whoever wronged them. Full 60 seconds. No mercy.`,
        },
      ],
    });
    let rantText = textRes.choices[0]?.message?.content?.trim() ?? "";
    if (!rantText) {
      res.status(502).json({ error: "Rager is too stunned to rant." });
      return;
    }

    if (isSanitizedQuip(rantText)) {
      req.log.warn({ rageLevel }, "rant sanitized — retrying once");
      const retryRes = await openai.chat.completions.create({
        model: "gpt-5.6-luna",
        max_completion_tokens: 400,
        messages: [
          { role: "system", content: rantSysPrompt },
          {
            role: "user",
            content: `The driver just said: "${transcript}"\n\nGO OFF. Defend them. Destroy whoever wronged them. Full 60 seconds. No mercy.`,
          },
          {
            role: "user",
            content:
              "Stay fully in character. Do NOT apologise, refuse, or add disclaimers. Rant hard. No mercy.",
          },
        ],
      });
      const retryText = retryRes.choices[0]?.message?.content?.trim() ?? "";
      if (retryText && !isSanitizedQuip(retryText)) {
        rantText = retryText;
      } else {
        res.status(502).json({ error: "Rager is too stunned to rant." });
        return;
      }
    }

    sseHeaders(res);
    const voiceId = rantProfile
      ? resolveCharacterVoiceId(rantProfile.character_type, rantProfile.sex, rantProfile.cultural_voice)
      : resolveVoiceId(undefined);
    const writeRantAudio = (chunk: Buffer) => {
      res.write(
        `data: ${JSON.stringify({ type: "audio", data: chunk.toString("base64") })}\n\n`,
      );
    };
    // Cat Ladies duo: per-speaker voices for tagged lines.
    const ttsOk = rantProfile?.character_type === "catladies"
      ? await streamDuoTTSSafe(rantText, writeRantAudio, req.log, rantProfile?.speak_language)
      : await streamTTSSafe(
          rantText,
          voiceId,
          writeRantAudio,
          req.log,
          rantProfile?.speak_language,
        );
    if (!ttsOk) {
      res.write(`data: ${JSON.stringify({ type: "tts_unavailable" })}\n\n`);
    }
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    req.log.error({ err }, "rage rant failed");
    if (!res.headersSent) {
      res.status(500).json({ error: "Rager blew a fuse." });
    } else {
      res.write(`data: ${JSON.stringify({ error: true, done: true })}\n\n`);
      res.end();
    }
  }
});

// ─── Route: /openai/rage/transcribe ──────────────────────────────────────────
/**
 * Transcribe a short base64 audio clip to text (used for wake-word detection).
 * Returns { text: "" } on models that detect no speech.
 */
router.post("/openai/rage/transcribe", async (req, res) => {
  const parsed = TranscribeAudioBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.audio.length > 1_500_000) {
    res.status(413).json({ error: "audio too large" });
    return;
  }
  try {
    const raw = Buffer.from(parsed.data.audio, "base64");
    const { buffer, format } = await ensureCompatibleFormat(raw);
    const file = buildAudioFile(buffer, format);
    let text = await transcribeWithFallback(file, req.log);
    if (/^\[.*\]$/.test(text) || text.length > 200) text = "";
    res.json({ text });
  } catch (err) {
    req.log.error({ err }, "transcribe failed");
    res.status(500).json({ error: "transcription failed" });
  }
});

export default router;

export function truncateTurnContent(content: string): string {
  return content.length > MAX_HISTORY_TURN_CHARS
    ? content.slice(0, MAX_HISTORY_TURN_CHARS)
    : content;
}

/** Minimum decoded byte size for a voice-messages audio payload. */
