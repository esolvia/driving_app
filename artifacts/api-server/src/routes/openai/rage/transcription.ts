import { openai } from "@workspace/integrations-openai-ai-server";

export const TRANSCRIBE_PRIMARY_MODEL = "gpt-4o-mini-transcribe";
export const TRANSCRIBE_FALLBACK_MODEL = "whisper-1";

/**
 * Transcribe a file with the primary model, falling back only when that model
 * is unsupported by the upstream API.
 */
export async function transcribeWithFallback(
  file: File,
  log: { error: (obj: object, msg: string) => void },
): Promise<string> {
  try {
    const transcription = await openai.audio.transcriptions.create({
      model: TRANSCRIBE_PRIMARY_MODEL,
      file,
      response_format: "json",
    });
    return (transcription.text ?? "").trim();
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 400 || status === 404) {
      log.error(
        { err, model: TRANSCRIBE_PRIMARY_MODEL, fallback: TRANSCRIBE_FALLBACK_MODEL },
        `voice/wake-word transcription model ${TRANSCRIBE_PRIMARY_MODEL} unavailable (HTTP ${status}) — falling back to ${TRANSCRIBE_FALLBACK_MODEL}`,
      );
    } else {
      throw err;
    }
  }

  const fallbackTranscription = await openai.audio.transcriptions.create({
    model: TRANSCRIBE_FALLBACK_MODEL,
    file,
    response_format: "json",
  });
  return (fallbackTranscription.text ?? "").trim();
}