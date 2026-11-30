export type CompanionPortraitSource = number | { uri: string };

/** Turn a canonical stored path into an Image URI; reject temporary/external URLs. */
export function resolveCompanionPortraitUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const path = value.trim();
  if (!path.startsWith('/api/storage/objects/companion-portraits/')) return null;
  return `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}${path}`;
}

/**
 * Prefer the permanent object-storage portrait until that exact URL fails.
 * A new URL automatically gets a fresh attempt; bundled assets remain the
 * offline-safe fallback.
 */
export function selectCompanionPortraitSource(
  remoteUrl: string | null,
  failedRemoteUrl: string | null,
  bundledSource: number | null,
): CompanionPortraitSource | null {
  if (remoteUrl && remoteUrl !== failedRemoteUrl) {
    return { uri: remoteUrl };
  }
  return bundledSource;
}