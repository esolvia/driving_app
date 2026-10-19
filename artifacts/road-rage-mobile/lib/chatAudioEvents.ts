/**
 * Core SSE event processing for the /messages endpoint with `speak: true` —
 * the one-round-trip "chat + sentence-pipelined audio" path (#convo-latency).
 * Extracted into its own platform-agnostic module (no expo/fetch or other
 * native deps) so it can be exercised in Node.js tests with a mocked stream.
 *
 * SSE contract emitted by the server:
 *   { content }               — AI reply text (streaming chunks)
 *   type:"audio"              — base64 pcm16 audio chunks (sentence-pipelined)
 *   type:"tts_unavailable"    — TTS failed mid-reply; later sentences skipped
 *   { done: true }            — stream complete
 */

export interface ChatAudioEvent {
  content?: unknown;
  type?: unknown;
  data?: unknown;
  error?: unknown;
}

/**
 * Processes an AsyncIterable of SSE event objects from the combined
 * chat+audio endpoint, dispatching to the supplied callbacks and returning
 * the assembled reply text. `onUnavailable` fires when the server reports a
 * mid-reply TTS failure — the server's stop-on-failure policy guarantees no
 * later sentence played, so the reply text is the source of truth.
 */
export async function processChatAudioEvents(
  events: AsyncIterable<ChatAudioEvent>,
  onAudioChunk: (b64: string) => void,
  onUnavailable?: () => void,
  /** Reply text deltas as they stream — used by barge-in echo filtering. */
  onTextChunk?: (text: string) => void,
  /** Hands-free navigation (#voice-nav): server-extracted destination query. */
  onNavigate?: (query: string) => void,
): Promise<string> {
  let full = '';
  for await (const evt of events) {
    if (typeof evt.content === 'string') {
      full += evt.content;
      onTextChunk?.(evt.content);
    }
    if (evt.type === 'audio' && typeof evt.data === 'string') onAudioChunk(evt.data);
    if (evt.type === 'navigate' && typeof evt.data === 'string') onNavigate?.(evt.data);
    if (evt.type === 'tts_unavailable') onUnavailable?.();
    if (evt.error) throw new Error('stream error');
  }
  return full;
}

/**
 * Should the client re-speak the reply through the speakAndWait fallback
 * path after the combined stream finished?
 *
 * Only when there is reply text AND no audio ever started playing. If even
 * one sentence of audio played, falling back would double-speak the start of
 * the reply — a mid-reply TTS glitch truncates the audio (recoverable, text
 * is on screen) rather than repeating it.
 */
export function needsSpeakFallback(reply: string, audioStarted: boolean): boolean {
  return reply.length > 0 && !audioStarted;
}
