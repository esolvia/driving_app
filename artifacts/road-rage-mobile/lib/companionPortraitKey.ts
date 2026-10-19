import type { CharacterType, Sex, Ethnicity } from '../contexts/WizardContext';

export function getCompanionPortraitKey(
  characterType: CharacterType,
  sex: Sex,
  ethnicity: Ethnicity,
): string {
  if (characterType === 'dragon' || characterType === 'catladies') {
    return characterType;
  }
  const portraitSex = sex === 'male' ? 'male' : 'female';
  return `${characterType}_${portraitSex}_${ethnicity}`;
}