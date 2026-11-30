/**
 * SSE clients for the Road Rage API. The generated React Query hooks cannot
 * stream, so these use expo/fetch + ReadableStream per the API contract.
 */
import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RageLevel } from './rageConstants';
import { processChatAudioEvents } from './chatAudioEvents';

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

/** Storage key must match AuthContext.tsx STORAGE_KEY. */
const AUTH_STORAGE_KEY = 'rr_auth_token';

/**
 * Read the session token from secure storage without throwing.
 * Returns null when the user is not signed in or when storage is unavailable.
 */
async function getSessionToken(): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      return typeof localStorage !== 'undefined'
        ? localStorage.getItem(AUTH_STORAGE_KEY)
        : null;
    }
    return await SecureStore.getItemAsync(AUTH_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Fire-and-forget: text a Rager quote to a friend's phone. The server's AI
 * picks the best line from the trip's quotes. One attempt with a hard
 * timeout, all failures swallowed — the caller never waits on this and the
 * UI must never block or retry (freeze-avoidance by design).
 */
export function sendQuoteText(
  phone: string,
  quotes: string[],
  characterName?: string,
): void {
  (async () => {
    // Explicit AbortController + timer — AbortSignal.timeout is not a safe
    // assumption across RN/Hermes runtimes.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const token = await getSessionToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      await expoFetch(`${API_BASE}/sms/quote`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ phone, quotes, characterName }),
        signal: controller.signal,
      });
    } catch {
      // dropped by design — done is done
    } finally {
      clearTimeout(timer);
    }
  })().catch(() => {});
}

// ─── Quote of the Day (#quote-of-day) ────────────────────────────────────────

export interface QuoteFriend {
  id: number;
  name: string;
  phone: string;
  onPlatform: boolean;
}

async function authJsonHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await getSessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** List the user's saved quote friends (platform members or not). */
export async function listQuoteFriends(): Promise<QuoteFriend[]> {
  const res = await expoFetch(`${API_BASE}/quote-friends`, {
    headers: await authJsonHeaders(),
  });
  if (!res.ok) throw new Error('Could not load friends');
  const data = await res.json();
  return Array.isArray(data?.friends) ? data.friends : [];
}

/** Save a new friend by name + phone. Works even if they have no account. */
export async function addQuoteFriend(name: string, phone: string): Promise<QuoteFriend> {
  const res = await expoFetch(`${API_BASE}/quote-friends`, {
    method: 'POST',
    headers: await authJsonHeaders(),
    body: JSON.stringify({ name, phone }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? 'Could not save friend');
  return data.friend;
}

/** AI picks today's best line and suggests a subject for the text. */
export async function pickQuoteOfDay(
  quotes: string[],
  characterName?: string,
): Promise<{ quote: string; subject: string }> {
  const res = await expoFetch(`${API_BASE}/sms/pick-quote`, {
    method: 'POST',
    headers: await authJsonHeaders(),
    body: JSON.stringify({ quotes, characterName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? 'Could not pick a quote');
  return { quote: String(data.quote ?? ''), subject: String(data.subject ?? '') };
}

/** Send the (possibly edited) quote-of-the-day text to a saved friend. */
export async function sendQuoteOfDay(
  friendId: number,
  subject: string,
  message: string,
): Promise<{ ok: boolean; invited: boolean }> {
  const res = await expoFetch(`${API_BASE}/sms/quote-of-day`, {
    method: 'POST',
    headers: await authJsonHeaders(),
    body: JSON.stringify({ friendId, subject, message }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? 'Text failed to send');
  return { ok: true, invited: !!data.invited };
}

export interface RageTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** Must match map.tsx / gate.tsx COMPANION_CHARACTER_KEY. */
const COMPANION_CHARACTER_KEY = 'companion_character_type';

/**
 * Read the locally cached companion character type. Sent as `characterHint`
 * on every rage request so the server can stay in character even when it
 * can't load the profile (expired token, DB hiccup) — instead of silently
 * reverting to Karen.
 */
async function getCharacterHint(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(COMPANION_CHARACTER_KEY);
  } catch {
    return null;
  }
}

async function* sseEvents(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  const [token, characterHint] = await Promise.all([
    getSessionToken(),
    getCharacterHint(),
  ]);
  if (
    characterHint &&
    body &&
    typeof body === 'object' &&
    !('characterHint' in (body as Record<string, unknown>))
  ) {
    body = { ...(body as Record<string, unknown>), characterHint };
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await expoFetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Request failed: ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    if (signal?.aborted) break;
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      for (const line of part.split('\n')) {
        if (line.startsWith('data: ')) {
          try {
            yield JSON.parse(line.slice(6)) as Record<string, unknown>;
          } catch {
            // skip malformed chunk
          }
        }
      }
    }
  }
}

/** Stream a text chat reply. Calls onChunk for each text delta. */
export async function streamChat(
  params: {
    content: string;
    rageLevel: RageLevel;
    context?: string;
    history?: RageTurn[];
    /** Explicit character hint — overrides the AsyncStorage-cached fallback. */
    characterHint?: string;
  },
  onChunk: (text: string) => void,
): Promise<string> {
  let full = '';
  for await (const evt of sseEvents('/openai/rage/messages', params)) {
    if (typeof evt.content === 'string') {
      full += evt.content;
      onChunk(evt.content);
    }
    if (evt.error) throw new Error('stream error');
  }
  return full;
}

/**
 * Chat + speech in ONE round-trip (#convo-latency): streams reply text deltas
 * AND sentence-pipelined audio from /messages with `speak: true`. The server
 * starts synthesizing the first sentence while the LLM is still writing the
 * rest, so audio begins 1-2s sooner than the old chat-then-/speak sequence.
 */
export async function streamChatWithAudio(
  params: {
    content: string;
    rageLevel: RageLevel;
    context?: string;
    history?: RageTurn[];
    characterHint?: string;
  },
  onAudioChunk: (b64: string) => void,
  onUnavailable?: () => void,
  /** Reply text deltas as they stream — used by barge-in echo filtering. */
  onTextChunk?: (text: string) => void,
  /** Hands-free navigation (#voice-nav): server-extracted destination query. */
  onNavigate?: (query: string) => void,
): Promise<string> {
  return processChatAudioEvents(
    sseEvents('/openai/rage/messages', { ...params, speak: true }),
    onAudioChunk,
    onUnavailable,
    onTextChunk,
    onNavigate,
  );
}

/** Fetch a short-lived HeyGen streaming token from the server. */
export async function getHeyGenToken(): Promise<string> {
  const res = await expoFetch(`${API_BASE}/heygen/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (!res.ok) throw new Error(`HeyGen token request failed: ${res.status}`);
  const data = (await res.json()) as { token?: string; error?: string };
  if (!data.token) throw new Error(data.error ?? 'No token returned');
  return data.token;
}

/** Text-to-speech. Collects base64 pcm16 chunks for one line.
 *
 * `onUnavailable` is called when the server emits `tts_unavailable`, meaning
 * the TTS provider (Murf Falcon 2) failed. When omitted the event
 * is silently swallowed (no audio plays, no error thrown) so existing callers
 * are unaffected.
 */
export async function streamSpeak(
  params: { text: string },
  onAudioChunk: (b64: string) => void,
  onUnavailable?: () => void,
  signal?: AbortSignal,
): Promise<void> {
  for await (const evt of sseEvents('/openai/rage/speak', params, signal)) {
    if (evt.type === 'audio' && typeof evt.data === 'string') {
      onAudioChunk(evt.data);
    }
    if (evt.type === 'tts_unavailable') {
      onUnavailable?.();
      continue;
    }
    if (evt.error) throw new Error('stream error');
  }
}
