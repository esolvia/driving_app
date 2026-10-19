const TEMPORARY_DALLE_HOST = /(^|\.)oaidalle[^.]*\.blob\.core\.windows\.net$/i;
const STORED_PORTRAIT_PATH =
  /^\/api\/storage\/objects\/companion-portraits\/(\d+)\/([0-9a-f-]+)\.(png|jpg)$/i;

/**
 * DALL-E 3 returns Azure Blob URLs whose signed query string expires quickly.
 * Never expose one from a saved profile: older app builds will render their
 * normal portrait placeholder instead of a broken remote image.
 */
export function isTemporaryDallEUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;

  try {
    const url = new URL(value);
    return (
      TEMPORARY_DALLE_HOST.test(url.hostname) ||
      (url.hostname.endsWith(".blob.core.windows.net") &&
        url.pathname.toLowerCase().includes("/private/") &&
        url.searchParams.has("se"))
    );
  } catch {
    return false;
  }
}

export function sanitizeStoredPortraitUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || isTemporaryDallEUrl(raw)) return null;

  try {
    const path = raw.startsWith("/") ? raw : new URL(raw).pathname;
    return STORED_PORTRAIT_PATH.test(path) ? path : null;
  } catch {
    return null;
  }
}

export function getPortraitObjectRelativePath(
  value: unknown,
  expectedUserId?: number,
): string | null {
  const path = sanitizeStoredPortraitUrl(value);
  if (!path) return null;
  const match = path.match(STORED_PORTRAIT_PATH);
  if (!match) return null;
  if (expectedUserId !== undefined && Number(match[1]) !== expectedUserId) {
    return null;
  }
  return path.slice("/api/storage/objects/".length);
}