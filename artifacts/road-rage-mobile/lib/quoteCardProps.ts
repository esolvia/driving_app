/**
 * resolveQuoteCardProps — derive the avatar and voice props that
 * TripReportCard passes to RagerQuoteCard.
 *
 * Extracted into a standalone function so it can be unit-tested without
 * rendering a React component or mocking AsyncStorage / RageContext.
 */
import { AVATAR_CHARACTERS } from './avatars';

export interface QuoteCardProps {
  /** Character label shown on the card, e.g. "NASTY ANASTASIA" */
  characterName: string;
  /** Avatar label, e.g. "NASTY ANASTASIA" */
  avatarLabel: string;
  /** Avatar thumbnail URL, or null when the catalog has no thumb */
  avatarThumb: string | null;
}

/**
 * Resolve the three identity props that are forwarded to RagerQuoteCard.
 *
 * @param resolvedAvatarId  A concrete avatar id — never 'random'. Callers must
 *                          pass RageContext's `resolvedAvatarId` so the face
 *                          shown here is always the same one resolved at session
 *                          start rather than a freshly re-rolled random pick.
 *
 * The legacy voice picker labels are retired — characterName now comes from
 * the avatar catalog entry itself, so face and name always match.
 */
export function resolveQuoteCardProps(
  resolvedAvatarId: string,
): QuoteCardProps {
  const avatarMeta =
    AVATAR_CHARACTERS.find((a) => a.id === resolvedAvatarId) ??
    AVATAR_CHARACTERS[0]!;

  return {
    characterName: avatarMeta.label,
    avatarLabel: avatarMeta.label,
    avatarThumb: avatarMeta.thumb,
  };
}
