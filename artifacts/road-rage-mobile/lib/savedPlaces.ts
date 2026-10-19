/**
 * Saved places — Home, Work, Favorites, Recents.
 * All data lives in AsyncStorage under a single JSON key.
 *
 * Pure logic lives in savedPlacesLogic.ts so it can be tested without
 * a React Native environment.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createSavedPlacesStore } from './savedPlacesLogic';

// Re-export types and pure helpers so consumers can import from one place.
export type { RecentPlace, RememberedPlace, RememberedPlaceInput, SavedPlaces, StorageBackend } from './savedPlacesLogic';
export { visitedYesterday, isHome, isWork, createSavedPlacesStore, parseRenameRememberedIntent, parseRenameByNameIntent, findRememberedMatches } from './savedPlacesLogic';
export type { RenameByNameIntent } from './savedPlacesLogic';

const _store = createSavedPlacesStore(AsyncStorage);

export const loadSavedPlaces = _store.loadSavedPlaces;
export const setHome = _store.setHome;
export const setWork = _store.setWork;
export const addRecent = _store.addRecent;
export const addFavorite = _store.addFavorite;
export const removeFavorite = _store.removeFavorite;
export const renameFavorite = _store.renameFavorite;
export const addRemembered = _store.addRemembered;
export const removeRemembered = _store.removeRemembered;

export const renameRemembered = _store.renameRemembered;
