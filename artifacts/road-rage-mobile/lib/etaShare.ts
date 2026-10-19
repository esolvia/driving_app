/**
 * ETA share message builder and share executor — pure functions extracted so
 * they can be unit-tested independently of the React component tree.
 */

export interface ShareDestination {
  lat: number;
  lon: number;
}

/** Quips appended to the share message. Exported so tests can assert membership. */
export const SHARE_QUIPS: readonly string[] = [
  "My abusive GPS navigator is watching my every mistake.",
  "Rager is in my ear and she is NOT happy about my driving.",
  "I have a rage-fuelled AI judging my every turn. No pressure.",
  "My navigator has insulted me 4 times already. ETA still on track though.",
  "Rager says I drive like a soggy biscuit, but I'm almost there.",
  "The GPS is furious. I am calm. (One of us is lying.)",
];

/**
 * Build the shareable ETA message.
 *
 * Returns `null` when the preconditions aren't met (no destination, or
 * remainingSeconds rounds to zero minutes), which callers should treat as
 * "do nothing".
 *
 * @param destination   lat/lon of the destination
 * @param remainingSeconds  seconds left on the route (must round to at least 1 minute)
 * @param nowMs         wall-clock milliseconds — injectable for testing (defaults to Date.now())
 * @param quipIndex     index into SHARE_QUIPS — injectable for testing (defaults to random)
 */
export function buildEtaShareMessage(
  destination: ShareDestination | null,
  remainingSeconds: number,
  nowMs: number = Date.now(),
  quipIndex?: number,
): string | null {
  const minsAway = Math.round(remainingSeconds / 60);
  if (!destination || minsAway < 1) return null;

  const arrivalMs = nowMs + remainingSeconds * 1000;
  const arrivalDate = new Date(arrivalMs);
  const hours = arrivalDate.getHours();
  const minutes = arrivalDate.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  const mm = String(minutes).padStart(2, '0');
  const arrivalStr = `${h12}:${mm} ${ampm}`;

  const idx = quipIndex !== undefined
    ? quipIndex % SHARE_QUIPS.length
    : Math.floor(Math.random() * SHARE_QUIPS.length);
  const quip = SHARE_QUIPS[idx];

  const mapsLink = `https://maps.google.com/?daddr=${destination.lat},${destination.lon}`;
  return `I'll be there at ${arrivalStr} (~${minsAway} min away) — ${quip}\n\n📍 ${mapsLink}`;
}

/** Minimal share API surface — matches React Native's Share.share signature. */
export interface ShareApi {
  share(options: { message: string }): Promise<unknown>;
}

/**
 * Execute the ETA share flow: build the message and hand it to the share API.
 *
 * Returns `true` if the share sheet was invoked, `false` if the preconditions
 * weren't met (no destination / trip not active). Errors from the share API
 * (user dismissed, unsupported) are swallowed — same behaviour as the original
 * inline handler.
 *
 * @param destination       lat/lon of the destination
 * @param remainingSeconds  seconds remaining on the route (must round to at least 1 minute)
 * @param shareApi          injectable share API (defaults to React Native Share)
 * @param nowMs             wall-clock milliseconds — injectable for testing
 * @param quipIndex         quip index — injectable for testing
 */
export async function executeEtaShare(
  destination: ShareDestination | null,
  remainingSeconds: number,
  shareApi: ShareApi,
  nowMs?: number,
  quipIndex?: number,
): Promise<boolean> {
  const message = buildEtaShareMessage(destination, remainingSeconds, nowMs, quipIndex);
  if (!message) return false;
  try {
    await shareApi.share({ message });
  } catch {
    // user dismissed or share unsupported — silently ignore
  }
  return true;
}
