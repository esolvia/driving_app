export interface DriverNamePreference {
  driverName: string;
  hasDriverNamePreference: boolean;
}

export function applyDriverNamePreference<T extends DriverNamePreference>(
  settings: T,
  driverName: string,
): T {
  return {
    ...settings,
    driverName,
    hasDriverNamePreference: true,
  };
}

export function shouldSeedDriverName({
  isLoaded,
  hydrated,
  signupName,
  hasDriverNamePreference,
}: {
  isLoaded: boolean;
  hydrated: boolean;
  signupName: string | null | undefined;
  hasDriverNamePreference: boolean;
}): boolean {
  return isLoaded && hydrated && Boolean(signupName) && !hasDriverNamePreference;
}

export function shouldSyncDriverNameAfterProfileSave({
  profileNameChanged,
  driverName,
  hasDriverNamePreference,
}: {
  profileNameChanged: boolean;
  driverName: string;
  hasDriverNamePreference: boolean;
}): boolean {
  if (!profileNameChanged) return false;
  return !hasDriverNamePreference || Boolean(driverName.trim());
}