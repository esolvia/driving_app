/**
 * Companion portrait library — one photorealistic portrait per
 * character x sex x ethnicity combination, bundled with the app.
 */
import type { CharacterType, Sex, Ethnicity } from '../contexts/WizardContext';
import { getCompanionPortraitKey } from './companionPortraitKey';

const portraitContext = require.context('../assets/images/companions', false, /\.jpg$/);
const PORTRAITS = Object.fromEntries(
  portraitContext.keys().map((source) => [
    source.slice(2, -'.jpg'.length),
    portraitContext(source) as number,
  ]),
) as Record<string, number>;

/**
 * Look up the bundled portrait for a companion. Nonbinary companions use
 * the female portrait set. Returns null if the combination is missing.
 */
export function getCompanionPortrait(
  characterType: CharacterType,
  sex: Sex,
  ethnicity: Ethnicity,
): number | null {
  return PORTRAITS[getCompanionPortraitKey(characterType, sex, ethnicity)] ?? null;
}
