export const FREE_CHARACTER_ID = 'karen';

export function hasPremiumAccess(
  isFoundingMember: boolean,
  isSubscribed: boolean,
): boolean {
  return isFoundingMember || isSubscribed;
}

export function requiresCharacterPaywall(
  characterId: string,
  isPremium: boolean,
): boolean {
  return !isPremium && characterId !== FREE_CHARACTER_ID;
}