/**
 * Mobile client for the companion profile and memory API routes.
 *
 * GET  /api/companion/profile                  — fetch current user's profile
 * PUT  /api/companion/profile                  — save profile settings
 * GET  /api/companion/names                    — get 4 name suggestions for sex + cultural_voice
 * POST /api/companion/sample-quote             — generate a sample quote in companion's voice
 * POST /api/companion/memory/update            — summarise trip turns into rolling memory
 * DELETE /api/companion/memory                 — clear the memory summary (start fresh)
 * GET  /api/companion/interview/answers        — fetch stored interview Q&A + current prefs
 * PUT  /api/companion/interview/answers        — save edited answers + propagate corrections
 *
 * All calls attach the stored session JWT so the server can identify the user.
 * Unauthenticated calls are silently swallowed so callers don't need to guard.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { resolveCompanionPortraitUrl } from './companionPortraitDisplay';
export type { CompanionTurn } from './memoryQueue';
import {
  clearPendingMemoryQueues,
  CompanionMemoryEpochStore,
  flushInterviewQueue,
  flushMemoryQueue,
  runCompanionMemoryOperation,
  type CompanionTurn,
} from './memoryQueue';

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

/** Must match AuthContext.tsx STORAGE_KEY. */
const AUTH_STORAGE_KEY = 'rr_auth_token';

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

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getSessionToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CompanionProfile {
  character_type: string;
  cultural_voice: string;
  sex: string;
  age_bracket: string;
  personality_dial: number;
  tone_dial: number;
  profanity_level: 'none' | 'mild' | 'medium' | 'heavy' | 'unhinged';
  sexual_content_level: 'none' | 'mild' | 'medium' | 'explicit';
  frequency_dial: number;
  companion_name: string;
  portrait_url: string | null;
  ethnicity: string;
  /** BCP-47 language code — what language the companion speaks in. Defaults to 'en'. */
  speak_language: string;
  /** True only after the user has completed and saved the companion wizard. */
  wizard_completed: boolean;
  /** Driver's preferred reply length (from the get-to-know-you interview). */
  reply_length?: 'short' | 'medium' | 'long';
}

export interface CompanionMemory {
  summary: string | null;
  tripCount: number;
  resetEpoch: number;
}

export type ProfileUpdate = Partial<CompanionProfile>;

export interface CompanionMemoryEpochSnapshot {
  owner: string;
  resetEpoch: number;
}
/**
 * Fetch the current user's companion profile.
 * Creates a default Karen profile if none exists yet.
 * Returns null when the user is unauthenticated or on network error.
 */
export async function getCompanionProfile(): Promise<CompanionProfile | null> {
  try {
    const headers = await authHeaders();
    const owner = getMemoryOwnerFromHeaders(headers);
    if (!owner) return null;
    const res = await fetch(`${API_BASE}/companion/profile`, { headers });
    if (!res.ok) return null;
    const data = await res.json();
    rememberCompanionMemoryResetEpoch(owner, data?.memory?.resetEpoch);
    return (data.profile as CompanionProfile) ?? null;
  } catch {
    return null;
  }
}

/**
 * Fetch the current user's companion memory summary and completed trip count.
 * The profile endpoint returns both in one authenticated response.
 */
export async function getCompanionMemory(): Promise<CompanionMemory | null> {
  try {
    const headers = await authHeaders();
    const owner = getMemoryOwnerFromHeaders(headers);
    if (!owner) return null;
    const res = await fetch(`${API_BASE}/companion/profile`, { headers });
    if (!res.ok) return null;
    const data = await res.json();
    const memory = data?.memory;
    if (
      !memory ||
      (memory.summary !== null && typeof memory.summary !== 'string') ||
      typeof memory.tripCount !== 'number' ||
      !Number.isSafeInteger(memory.resetEpoch) ||
      memory.resetEpoch < 0
    ) {
      return null;
    }
    const remembered = rememberCompanionMemoryResetEpoch(owner, memory.resetEpoch);
    if (!remembered.accepted) {
      // This response was issued before a newer reset response for the same
      // owner. Do not let it restore old Settings copy or roll back the epoch.
      return null;
    }
    return {
      summary: memory.summary?.trim() || null,
      tripCount: Math.max(0, Math.floor(memory.tripCount)),
      resetEpoch: remembered.epoch,
    };
  } catch {
    return null;
  }
}
/**
 * Save updated companion profile settings.
 * Only the fields included in `update` are changed; all others are preserved.
 * Returns the saved profile, or null on error.
 */
export async function saveCompanionProfile(
  update: ProfileUpdate & { portrait_url?: string | null },
): Promise<CompanionProfile | null> {
  try {
    const headers = await authHeaders();
    if (!headers['Authorization']) return null;
    const res = await fetch(`${API_BASE}/companion/profile`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(update),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.profile as CompanionProfile) ?? null;
  } catch {
    return null;
  }
}

/**
 * Get 4 name suggestions matched to the selected sex and cultural voice.
 * Returns a fallback list on error.
 */
export async function getCompanionNames(
  sex: string,
  culturalVoice: string,
): Promise<string[]> {
  try {
    const headers = await authHeaders();
    const res = await fetch(
      `${API_BASE}/companion/names?sex=${encodeURIComponent(sex)}&cultural_voice=${encodeURIComponent(culturalVoice)}`,
      { headers },
    );
    if (!res.ok) return getFallbackNames(sex);
    const data = await res.json();
    return Array.isArray(data.names) ? data.names : getFallbackNames(sex);
  } catch {
    return getFallbackNames(sex);
  }
}

function getFallbackNames(sex: string): string[] {
  if (sex === 'male') return ['Marcus', 'Danny', 'Frank', 'Bobby'];
  if (sex === 'nonbinary') return ['Alex', 'Jordan', 'Sam', 'Casey'];
  return ['Sandra', 'Carol', 'Diane', 'Maria'];
}
export type CompanionSampleQuoteResult =
  | { ok: true; quote: string }
  | { ok: false; rateLimited: boolean; retryAfterSeconds?: number };

/**
 * Generate a sample quote in the companion's voice using the current wizard settings.
 * Returns an explicit failure result so the wizard can offer a useful retry state.
 */
export async function getCompanionSampleQuote(
  profile: Partial<CompanionProfile>,
): Promise<CompanionSampleQuoteResult> {
  try {
    const headers = await authHeaders();
    const res = await fetch(`${API_BASE}/companion/sample-quote`, {
      method: 'POST',
      headers,
      body: JSON.stringify(profile),
    });
    if (res.status === 429) {
      const retryAfter = Number.parseInt(res.headers.get('Retry-After') ?? '', 10);
      return {
        ok: false,
        rateLimited: true,
        ...(Number.isFinite(retryAfter) && retryAfter > 0
          ? { retryAfterSeconds: retryAfter }
          : {}),
      };
    }
    if (!res.ok) return { ok: false, rateLimited: false };
    const data = await res.json();
    return typeof data.quote === 'string' && data.quote.trim().length > 0
      ? { ok: true, quote: data.quote.trim() }
      : { ok: false, rateLimited: false };
  } catch {
    return { ok: false, rateLimited: false };
  }
}

/**
 * Extract the user id from the stored session JWT (payload.userId — same
 * claim AuthContext reads). Returns null when unauthenticated or the token
 * cannot be decoded. Used to scope the pending-memory cache to the current
 * user so one driver's turns are never replayed under another's token.
 */
function getMemoryOwnerFromToken(token: string): string | null {
  try {
    const seg = token.split('.')[1];
    if (!seg) return null;
    // base64url → base64, with padding
    const b64 = seg.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(json);
    const id = payload?.userId ?? payload?.sub;
    return id != null ? String(id) : null;
  } catch {
    return null;
  }
}
async function getMemoryOwner(): Promise<string | null> {
  const token = await getSessionToken();
  return token ? getMemoryOwnerFromToken(token) : null;
}

export async function captureCompanionMemoryEpoch(): Promise<CompanionMemoryEpochSnapshot | null> {
  const headers = await authHeaders();
  const owner = getMemoryOwnerFromHeaders(headers);
  if (!owner) return null;
  if (!companionMemoryEpochs.has(owner)) {
    try {
      const res = await fetch(`${API_BASE}/companion/profile`, { headers });
      if (!res.ok) return null;
      const data = await res.json();
      const remembered = rememberCompanionMemoryResetEpoch(
        owner,
        data?.memory?.resetEpoch,
      );
      if (!remembered.accepted) return null;
    } catch {
      return null;
    }
  }
  return { owner, resetEpoch: companionMemoryEpochs.get(owner) };
}
/**
 * POST one batch of turns to the memory endpoint.
 * Returns true only when the server acknowledged with a 2xx response.
 */
async function sendMemoryUpdate(
  owner: string,
  turns: CompanionTurn[],
  resetEpoch: number,
): Promise<boolean> {
  try {
    const headers = await authHeaders();
    if (getMemoryOwnerFromHeaders(headers) !== owner) {
      return true; // account changed mid-retry — never replay under another user
    }
    const res = await fetch(`${API_BASE}/companion/memory/update`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ turns, resetEpoch }),
    });
    const data = await res.json().catch(() => null);
    rememberCompanionMemoryResetEpoch(owner, data?.resetEpoch);
    return res.ok && (data?.updated === true || data?.stale === true);
  } catch {
    return false;
  }
}

/**
 * Fire-and-forget: send this trip's conversation turns to the server so the
 * companion can learn from them. Called at trip end; errors are swallowed so
 * they never interrupt the trip-report display.
 *
 * If the update fails (network drop, 5xx, model outage), the turns are cached
 * in AsyncStorage — scoped to the current user — and retried on the next app
 * foreground / next trip end. Previously failed trips are flushed first
 * (oldest first) so the companion's rolling memory stays chronological.
 */
export async function updateCompanionMemory(
  turns: CompanionTurn[],
  epochSnapshot?: CompanionMemoryEpochSnapshot | null,
): Promise<void> {
  const captured = epochSnapshot ?? await captureCompanionMemoryEpoch();
  if (!captured) return;
  return runCompanionMemoryOperation(async () => {
    try {
      const owner = await getMemoryOwner();
      if (owner !== captured.owner) return;
      await flushMemoryQueue(
        owner,
        turns,
        captured.resetEpoch,
        (batchTurns, resetEpoch) =>
          sendMemoryUpdate(owner, batchTurns, resetEpoch),
      );
    } catch {
      // Swallow — memory update must never affect the driver's experience
    }
  });
}

// ─── Interview answers ────────────────────────────────────────────────────────

// Import and immediately re-export so callers get one import and the
// questionId type is the same QuestionId union across the app.
import type { StoredInterviewAnswer as _StoredInterviewAnswer } from './interviewContent';
export type StoredInterviewAnswer = _StoredInterviewAnswer;

export interface InterviewAnswersResponse {
  answers: StoredInterviewAnswer[];
  frequency_dial: number;
  reply_length: string;
}

/**
 * Fetch the structured interview Q&A that the driver stored during or after
 * the interview, plus current preference values. Returns null on network error
 * or if the user is not authenticated.
 */
export async function getInterviewAnswers(): Promise<InterviewAnswersResponse | null> {
  try {
    const headers = await authHeaders();
    if (!headers['Authorization']) return null;
    const res = await fetch(`${API_BASE}/companion/interview/answers`, { headers });
    if (!res.ok) return null;
    return (await res.json()) as InterviewAnswersResponse;
  } catch {
    return null;
  }
}

/**
 * Persist updated interview answers and propagate any corrections to memory.
 *
 * @param answers   Full updated answer list (all questions, not just changed ones)
 * @param corrections  Correction turns built by buildCorrectionTurns for any edited/cleared answers
 * @param prefs     Updated preference values (frequency_dial, reply_length)
 */
export async function saveInterviewAnswers(
  answers: StoredInterviewAnswer[],
  corrections?: CompanionTurn[],
  prefs?: { frequency_dial?: number; reply_length?: string },
): Promise<boolean> {
  const captured = await captureCompanionMemoryEpoch();
  if (!captured) return false;
  return runCompanionMemoryOperation(async () => {
    try {
      const headers = await authHeaders();
      if (getMemoryOwnerFromHeaders(headers) !== captured.owner) return false;
      const res = await fetch(`${API_BASE}/companion/interview/answers`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          answers,
          corrections,
          prefs,
          resetEpoch: captured.resetEpoch,
        }),
      });
      const data = await res.json().catch(() => null);
      rememberCompanionMemoryResetEpoch(captured.owner, data?.resetEpoch);
      return res.ok;
    } catch {
      return false;
    }
  });
}

/**
 * POST one interview batch to the memory endpoint with source:'interview'.
 * Returns true only when the server acknowledged with a 2xx response.
 */
async function sendInterviewUpdate(
  owner: string,
  turns: CompanionTurn[],
  resetEpoch: number,
): Promise<boolean> {
  try {
    const headers = await authHeaders();
    if (getMemoryOwnerFromHeaders(headers) !== owner) {
      return true; // account changed mid-retry — never replay under another user
    }
    const res = await fetch(`${API_BASE}/companion/memory/update`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ turns, source: 'interview', resetEpoch }),
    });
    const data = await res.json().catch(() => null);
    rememberCompanionMemoryResetEpoch(owner, data?.resetEpoch);
    return res.ok && (data?.updated === true || data?.stale === true);
  } catch {
    return false;
  }
}

/**
 * Seed the companion's permanent memory with the "get to know you" interview
 * Q&A. Sent with source:'interview' so the server's memory keeper KEEPS the
 * volunteered facts (names, birthdays, occupation…) instead of treating them
 * as speech mishearings or over-applying the PII filter — and does not bump
 * the trip counter.
 *
 * If the network drops or the server returns a 5xx the turns are cached in
 * AsyncStorage (scoped to the current user) and retried on the next app
 * foreground via retryPendingCompanionMemory. The caller always proceeds to
 * the "All set" screen — the retry is invisible.
 */
export async function seedInterviewMemory(
  turns: CompanionTurn[],
  epochSnapshot?: CompanionMemoryEpochSnapshot | null,
): Promise<void> {
  const captured = epochSnapshot ?? await captureCompanionMemoryEpoch();
  if (!captured) return;
  return runCompanionMemoryOperation(async () => {
    try {
      const owner = await getMemoryOwner();
      if (owner !== captured.owner) return;
      await flushInterviewQueue(
        owner,
        turns,
        captured.resetEpoch,
        (batchTurns, resetEpoch) =>
          sendInterviewUpdate(owner, batchTurns, resetEpoch),
      );
    } catch {
      // Swallow — interview seed must never trap the user in an error state
    }
  });
}

/**
 * Retry any cached (previously failed) memory updates, including interview
 * seeds. Call on app foreground; a no-op when nothing is pending.
 */
export async function retryPendingCompanionMemory(): Promise<void> {
  // Both retries use the shared operation boundary so a reset cannot overtake
  // either one while auth or storage is still resolving.
  await Promise.all([
    updateCompanionMemory([]),
    seedInterviewMemory([]),
  ]);
}

/**
 * Clear the companion's server-side memory and all locally queued retries.
 * Returns true only after the server confirms the reset.
 */
export async function clearCompanionMemory(): Promise<number | null> {
  const captured = await captureCompanionMemoryEpoch();
  if (!captured) return null;
  return runCompanionMemoryOperation(async () => {
    try {
      const headers = await authHeaders();
      if (getMemoryOwnerFromHeaders(headers) !== captured.owner) return null;

      // Every earlier update has completed before this operation starts. Clear
      // offline retries before DELETE so none can recreate forgotten facts.
      await clearPendingMemoryQueues();

      const res = await fetch(`${API_BASE}/companion/memory`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (data?.cleared !== true) return null;
      const resetEpoch = Number(data?.resetEpoch);
      if (!Number.isSafeInteger(resetEpoch) || resetEpoch < 0) return null;
      return rememberCompanionMemoryResetEpoch(captured.owner, resetEpoch).epoch;
    } catch {
      return null;
    }
  });
}

/**
 * Transfer memory is a no-op on the client — the existing memory_summary
 * simply stays in place and the new companion inherits it.
 * This function exists for documentation/clarity.
 */
export async function transferCompanionMemory(): Promise<void> {
  // Memory is already in the DB under the same user_id.
  // The new companion will pick it up automatically on first trip.
}

function rememberCompanionMemoryResetEpoch(
  owner: string,
  value: unknown,
): { epoch: number; accepted: boolean } {
  return companionMemoryEpochs.remember(owner, value);
}

export interface GeneratedCompanionPortrait {
  storagePath: string;
  displayUrl: string;
}

/**
 * Generate and permanently store a portrait for the current companion.
 */
export async function generateCompanionPortrait(
  profile: Partial<CompanionProfile>,
): Promise<GeneratedCompanionPortrait | null> {
  try {
    const headers = await authHeaders();
    if (!headers['Authorization']) return null;
    const res = await fetch(`${API_BASE}/companion/portrait`, {
      method: 'POST',
      headers,
      body: JSON.stringify(profile),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const displayUrl = resolveCompanionPortraitUrl(data.url);
    if (!displayUrl || typeof data.url !== 'string') return null;
    return {
      storagePath: data.url,
      displayUrl,
    };
  } catch {
    return null;
  }
}

export async function deleteCompanionPortraitPreview(
  storagePath: string,
): Promise<void> {
  try {
    const headers = await authHeaders();
    if (!headers['Authorization']) return;
    await fetch(`${API_BASE}/companion/portrait`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ url: storagePath }),
    });
  } catch {
    // Best-effort cleanup; the server also removes abandoned previews before
    // the next generation and all portraits during account deletion.
  }
}

const companionMemoryEpochs = new CompanionMemoryEpochStore();

function getMemoryOwnerFromHeaders(headers: Record<string, string>): string | null {
  const authorization = headers['Authorization'];
  if (!authorization?.startsWith('Bearer ')) return null;
  return getMemoryOwnerFromToken(authorization.slice('Bearer '.length));
}
