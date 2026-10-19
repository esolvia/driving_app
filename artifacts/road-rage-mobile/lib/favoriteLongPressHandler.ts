/**
 * favoriteLongPressHandler.ts — pure, framework-agnostic factory for the
 * long-press-favorite flow (rename + removal).
 *
 * Extracted from app/map.tsx so it can be imported directly in tests without
 * pulling in React Native or AsyncStorage.
 */
import type { GeoPlace } from './nav';
import type { SavedPlaces } from './savedPlacesLogic';

export const FAVORITE_REMOVE_QUIP = 'Finally cleaned up your mess, I see.';

type AlertButton = {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void | Promise<void>;
};

export interface FavoriteLongPressOptions {
  removeFavorite: (shortName: string) => Promise<void>;

  renameFavorite?: (shortName: string, newName: string) => Promise<void>;

  loadSavedPlaces: () => Promise<SavedPlaces>;

  setSaved: (places: SavedPlaces) => void;

  speak: (text: string) => void;
  /** Pass Alert.alert in production; a test stub in tests. */

  alertFn: (title: string, message: string, buttons: AlertButton[]) => void;
  /**
   * Called when the user taps "Rename" — the component handles the
   * platform-specific rename UI (Alert.prompt on iOS, a Modal on Android).
   * Optional: when omitted, the Rename button is not shown.
   * iOS alternative: pass alertPromptFn to handle rename inline.
   */

  alertPromptFn?: (
    title: string,
    message: string,
    callback: (text: string) => void,
    defaultValue?: string,

  ) => void;

  onRename?: (place: GeoPlace & { savedName?: string }) => void;
}

/**
 * Returns the onLongPressFavorite handler used by map.tsx.
 * All side-effects are injected so the function is pure and testable.
 */
export function makeFavoriteLongPressHandler(opts: FavoriteLongPressOptions) {
  return (place: GeoPlace): void => {
    const favPlace = place as GeoPlace & { savedName?: string };
    const displayName = favPlace.savedName ?? place.shortName;

    const canRename = !!(opts.onRename || (opts.alertPromptFn && opts.renameFavorite));

    opts.alertFn(
      displayName,
      'What do you want to do with this favorite?',
      [
        ...(canRename
          ? [{
              text: 'Rename',
              onPress: () => {
                if (opts.onRename) {
                  opts.onRename(favPlace);
                } else if (opts.alertPromptFn && opts.renameFavorite) {
                  opts.alertPromptFn(
                    'Rename Favorite',
                    '',
                    async (newName: string) => {
                      const trimmed = newName?.trim();
                      if (!trimmed) return;
                      await opts.renameFavorite!(place.shortName, trimmed);
                      const updated = await opts.loadSavedPlaces();
                      opts.setSaved(updated);
                    },
                    displayName,
                  );
                }
              },
            }]
          : []),
        {
          text: 'Remove Favorite',
          style: 'destructive' as const,
          onPress: async () => {
            await opts.removeFavorite(place.shortName);
            const updated = await opts.loadSavedPlaces();
            opts.setSaved(updated);
            opts.speak(FAVORITE_REMOVE_QUIP);
          },
        },
        { text: 'Cancel', style: 'cancel' as const },
      ],
    );
  };
}
