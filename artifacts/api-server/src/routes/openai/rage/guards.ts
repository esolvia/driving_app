/** Maximum characters allowed per turn in the conversation history. */
export const MAX_HISTORY_TURN_CHARS = 1_000;

/** Maximum total characters accepted across all history turns. */
export const VOICE_HISTORY_MAX_CHARS = 10_000;

/** Maximum number of characters accepted in a quip event string. */
export const QUIP_EVENT_MAX_LENGTH = 200;

/** Maximum number of characters accepted in a quip context string. */
export const QUIP_CONTEXT_MAX_LENGTH = 500;

/** Maximum number of characters accepted in a rant transcript. */
export const RANT_TRANSCRIPT_MAX_LENGTH = 2_000;

/** Maximum number of characters accepted in a speak request. */
export const SPEAK_TEXT_MAX_LENGTH = 1_000;

/** Minimum decoded byte size for a voice-messages audio payload. */
export const MIN_VOICE_AUDIO_BYTES = 1_000;

export function isBlankTranscript(transcript: string): boolean {
  return transcript.trim().length === 0;
}

export function isHistoryTooLong(
  history: ReadonlyArray<{ content: string }> | undefined,
): boolean {
  if (!history || history.length === 0) return false;
  const total = history.reduce((sum, turn) => sum + turn.content.length, 0);
  return total > VOICE_HISTORY_MAX_CHARS;
}

export function isQuipEventTooLong(event: string): boolean {
  return event.length > QUIP_EVENT_MAX_LENGTH;
}

export function isQuipContextTooLong(context: string): boolean {
  return context.length > QUIP_CONTEXT_MAX_LENGTH;
}

export function isTranscriptTooLong(transcript: string): boolean {
  return transcript.length > RANT_TRANSCRIPT_MAX_LENGTH;
}

export function isSpeakTextTooLong(text: string): boolean {
  return text.length > SPEAK_TEXT_MAX_LENGTH;
}

export function isAudioTooShort(buffer: Buffer): boolean {
  return buffer.length < MIN_VOICE_AUDIO_BYTES;
}