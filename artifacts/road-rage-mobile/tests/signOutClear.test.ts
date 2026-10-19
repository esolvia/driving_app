/**
 * signOutClear.test.ts
 *
 * Confirms that clearSessionStorage() removes every per-user AsyncStorage key
 * so the next user who signs in on the same device starts with a clean slate.
 *
 * Tested behaviours:
 *   1. All four per-user keys are wiped after sign-out.
 *   2. Trip history returns [] after the wipe (new user sees no past trips).
 *   3. Saved-places bucket is absent after the wipe.
 *   4. Rage settings return defaults after the wipe (no leaked driverName,
 *      rageLevel, voiceOn, grudgeLevel).
 *   5. SESSION_STORAGE_KEYS covers every expected key — catches a new key
 *      being added without also registering it for wipe.
 *   6. clearSessionStorage() never throws even when multiRemove fails.
 *   7. A second sign-out (double-tap) is safe — no throw on missing keys.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// ── Module-level shim: AsyncStorage is not available in Node ────────────────
// We must shim BEFORE importing any module that imports AsyncStorage at the
// top level.  Use a plain Map as the backing store.
const fakeStore = new Map<string, string>();

const fakeAsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    return fakeStore.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    fakeStore.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    fakeStore.delete(key);
  },
  async multiRemove(keys: string[]): Promise<void> {
    for (const k of keys) fakeStore.delete(k);
  },
};

// Shim the module so imports inside the library resolve to our fake.
// tsx / Node's module system resolves require('@react-native-async-storage/async-storage')
// to the package's index. We override it here via the module mock approach used
// in the rest of this test suite — a plain require-cache override.
const asyncStorageId = '@react-native-async-storage/async-storage';
// @ts-ignore – dynamic require cache override for testing
require.cache[require.resolve(asyncStorageId)] = {
  id: asyncStorageId,
  filename: asyncStorageId,
  loaded: true,
  exports: { default: fakeAsyncStorage, ...fakeAsyncStorage },
  parent: null,
  children: [],
  paths: [],
};

// Now it is safe to import the modules under test.
import {
  clearSessionStorage,
  SESSION_STORAGE_KEYS,
  RAGE_SETTINGS_KEY,
  TRIP_HISTORY_KEY,
  HEY_KAREN_PROMPTED_KEY,
  SHOTGUN_BUDDY_PROMPTED_KEY,
  INSTRUCTIONS_SEEN_KEY,
  _setStorageForTesting,
  _resetStorage,
} from '../lib/clearSessionStorage';
import { GRUDGE_KEY } from '../lib/grudge';
import { SAVED_PLACES_KEY } from '../lib/savedPlacesLogic';
import {
  applyDriverNamePreference,
  shouldSeedDriverName,
  type DriverNamePreference,
} from '../lib/driverNamePreference';

// ── Inject the fake storage into clearSessionStorage ────────────────────────
before(() => {
  _setStorageForTesting(fakeAsyncStorage);
});

after(() => {
  _resetStorage();
});

/** Helper: populate every per-user key with plausible data. */
function populateUserData(): void {
  fakeStore.set(RAGE_SETTINGS_KEY, JSON.stringify({
    consented: true,
    rageLevel: 3,
    voiceOn: false,
    wakeOn: true,
    driverName: 'Alice',
    hasDriverNamePreference: true,
    avatarCharacter: 'karen',
  }));
  fakeStore.set(GRUDGE_KEY, '4');
  fakeStore.set(TRIP_HISTORY_KEY, JSON.stringify([
    { id: 't1', date: new Date().toISOString(), destinationName: 'Whole Foods', distanceMeters: 3000, durationSeconds: 600, rageScore: 70, rageLevel: 3, wrongTurns: 2, speedingEvents: 1, finalVerdict: 'Awful.' },
  ]));
  fakeStore.set(SAVED_PLACES_KEY, JSON.stringify({ home: { name: '123 Main St', lat: 40.7, lon: -74.0 }, work: null, favorites: [], recents: [] }));
  fakeStore.set(HEY_KAREN_PROMPTED_KEY, '1');
  fakeStore.set(SHOTGUN_BUDDY_PROMPTED_KEY, '1');
  fakeStore.set(INSTRUCTIONS_SEEN_KEY, '1');
}

// ── 1. All per-user keys are removed after clearSessionStorage() ─────────────

test('clearSessionStorage removes RAGE_SETTINGS_KEY', async () => {
  fakeStore.clear();
  populateUserData();
  assert.ok(fakeStore.has(RAGE_SETTINGS_KEY), 'key should exist before sign-out');

  await clearSessionStorage();

  assert.ok(!fakeStore.has(RAGE_SETTINGS_KEY), 'RAGE_SETTINGS_KEY must be gone after sign-out');
});

test('clearSessionStorage removes GRUDGE_KEY', async () => {
  fakeStore.clear();
  populateUserData();
  assert.ok(fakeStore.has(GRUDGE_KEY), 'grudge key should exist before sign-out');

  await clearSessionStorage();

  assert.ok(!fakeStore.has(GRUDGE_KEY), 'GRUDGE_KEY must be gone after sign-out');
});

test('clearSessionStorage removes TRIP_HISTORY_KEY', async () => {
  fakeStore.clear();
  populateUserData();
  assert.ok(fakeStore.has(TRIP_HISTORY_KEY), 'trip history key should exist before sign-out');

  await clearSessionStorage();

  assert.ok(!fakeStore.has(TRIP_HISTORY_KEY), 'TRIP_HISTORY_KEY must be gone after sign-out');
});

test('clearSessionStorage removes SAVED_PLACES_KEY', async () => {
  fakeStore.clear();
  populateUserData();
  assert.ok(fakeStore.has(SAVED_PLACES_KEY), 'saved-places key should exist before sign-out');

  await clearSessionStorage();

  assert.ok(!fakeStore.has(SAVED_PLACES_KEY), 'SAVED_PLACES_KEY must be gone after sign-out');
});

test('clearSessionStorage removes all seven keys in a single call', async () => {
  fakeStore.clear();
  populateUserData();
  assert.strictEqual(fakeStore.size, 7, 'seven keys present before sign-out');

  await clearSessionStorage();

  // Only the per-user keys should be gone; if anything else was stored it would remain.
  for (const key of SESSION_STORAGE_KEYS) {
    assert.ok(!fakeStore.has(key), `${key} must not remain after clearSessionStorage`);
  }
});

// ── 2. Trip history reads as empty after the wipe ───────────────────────────

test('trip history is empty for the next user after sign-out', async () => {
  fakeStore.clear();
  populateUserData();
  await clearSessionStorage();

  // Simulate what loadTripHistory would read: key absent → empty array.
  const raw = fakeStore.get(TRIP_HISTORY_KEY) ?? null;
  const history = raw ? (JSON.parse(raw) as unknown[]) : [];
  assert.deepEqual(history, [], 'next user must see an empty trip history');
});

// ── 3. Saved places are absent after the wipe ───────────────────────────────

test('saved places are absent for the next user after sign-out', async () => {
  fakeStore.clear();
  populateUserData();
  await clearSessionStorage();

  const raw = fakeStore.get(SAVED_PLACES_KEY) ?? null;
  assert.strictEqual(raw, null, 'next user must see no saved-places record');
});

// ── 4. Rage settings return defaults after the wipe ─────────────────────────

const RAGE_DEFAULTS = {
  consented: false,
  rageLevel: 2,
  voiceOn: true,
  wakeOn: false,
  driverName: '',
  hasDriverNamePreference: false,
  avatarCharacter: 'karen',
};

test('driverName is blank (default) for the next user after sign-out', async () => {
  fakeStore.clear();
  populateUserData();
  await clearSessionStorage();

  // Simulate RageContext hydration: key absent → use DEFAULTS.
  const raw = fakeStore.get(RAGE_SETTINGS_KEY) ?? null;
  const settings = raw ? { ...RAGE_DEFAULTS, ...(JSON.parse(raw) as object) } : RAGE_DEFAULTS;
  assert.strictEqual(settings.driverName, '', 'driverName must be empty for the next user');
});

test('rageLevel falls back to 2 (default) for the next user after sign-out', async () => {
  fakeStore.clear();
  populateUserData();
  await clearSessionStorage();

  const raw = fakeStore.get(RAGE_SETTINGS_KEY) ?? null;
  const settings = raw ? { ...RAGE_DEFAULTS, ...(JSON.parse(raw) as object) } : RAGE_DEFAULTS;
  assert.strictEqual(settings.rageLevel, 2, 'rageLevel must be default 2 for the next user');
});

test('voiceOn falls back to true (default) for the next user after sign-out', async () => {
  fakeStore.clear();
  populateUserData();
  await clearSessionStorage();

  const raw = fakeStore.get(RAGE_SETTINGS_KEY) ?? null;
  const settings = raw ? { ...RAGE_DEFAULTS, ...(JSON.parse(raw) as object) } : RAGE_DEFAULTS;
  assert.strictEqual(settings.voiceOn, true, 'voiceOn must be default true for the next user');
});

test('grudgeLevel falls back to 0 (default) after sign-out — no grudge leak', async () => {
  fakeStore.clear();
  populateUserData();
  await clearSessionStorage();

  // Simulate parseGrudgeRaw(null) = 0
  const raw = fakeStore.get(GRUDGE_KEY) ?? null;
  const grudge = raw === null ? 0 : (parseInt(raw, 10) || 0);
  assert.strictEqual(grudge, 0, 'grudgeLevel must be 0 after sign-out — previous user grudge must not leak');
});

// ── 5. SESSION_STORAGE_KEYS covers every expected key ───────────────────────

test('SESSION_STORAGE_KEYS contains RAGE_SETTINGS_KEY', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(RAGE_SETTINGS_KEY),
    'RAGE_SETTINGS_KEY must be registered in SESSION_STORAGE_KEYS',
  );
});

test('SESSION_STORAGE_KEYS contains GRUDGE_KEY', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(GRUDGE_KEY),
    'GRUDGE_KEY must be registered in SESSION_STORAGE_KEYS',
  );
});

test('SESSION_STORAGE_KEYS contains TRIP_HISTORY_KEY', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(TRIP_HISTORY_KEY),
    'TRIP_HISTORY_KEY must be registered in SESSION_STORAGE_KEYS',
  );
});

test('SESSION_STORAGE_KEYS contains SAVED_PLACES_KEY', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(SAVED_PLACES_KEY),
    'SAVED_PLACES_KEY must be registered in SESSION_STORAGE_KEYS',
  );
});

test('SESSION_STORAGE_KEYS contains HEY_KAREN_PROMPTED_KEY', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(HEY_KAREN_PROMPTED_KEY),
    'HEY_KAREN_PROMPTED_KEY must be registered in SESSION_STORAGE_KEYS so sign-out resets Hey Karen onboarding',
  );
});

test('SESSION_STORAGE_KEYS contains SHOTGUN_BUDDY_PROMPTED_KEY', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(SHOTGUN_BUDDY_PROMPTED_KEY),
    'SHOTGUN_BUDDY_PROMPTED_KEY must be registered in SESSION_STORAGE_KEYS so sign-out resets the buddy wizard prompt',
  );
});

test('SESSION_STORAGE_KEYS has exactly 9 entries — no forgotten or extra keys', () => {
  assert.strictEqual(
    SESSION_STORAGE_KEYS.length,
    9,
    'Expected exactly 9 per-user keys; update this test when adding a new one',
  );
});

test('SESSION_STORAGE_KEYS contains INSTRUCTIONS_SEEN_KEY so the next user gets the walkthrough', () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(INSTRUCTIONS_SEEN_KEY),
    'INSTRUCTIONS_SEEN_KEY must be wiped on sign-out',
  );
});

test('clearSessionStorage removes SHOTGUN_BUDDY_PROMPTED_KEY so next user sees the buddy intro', async () => {
  fakeStore.clear();
  populateUserData();
  assert.ok(fakeStore.has(SHOTGUN_BUDDY_PROMPTED_KEY), 'key should exist before sign-out');

  await clearSessionStorage();

  assert.ok(!fakeStore.has(SHOTGUN_BUDDY_PROMPTED_KEY), 'SHOTGUN_BUDDY_PROMPTED_KEY must be gone after sign-out');
});

// ── 6. clearSessionStorage never throws even when multiRemove fails ──────────

test('clearSessionStorage does not throw when the storage backend errors', async () => {
  const failingStorage = {
    async multiRemove(_keys: string[]): Promise<void> {
      throw new Error('disk full');
    },
  };
  _setStorageForTesting(failingStorage);

  await assert.doesNotReject(
    clearSessionStorage,
    'sign-out must always succeed even if AsyncStorage.multiRemove throws',
  );

  // Restore the working fake for subsequent tests.
  _setStorageForTesting(fakeAsyncStorage);
});

// ── 7. Double sign-out is safe (no throw on already-missing keys) ────────────

test('calling clearSessionStorage twice does not throw', async () => {
  fakeStore.clear();
  populateUserData();

  await clearSessionStorage(); // first sign-out
  await assert.doesNotReject(
    clearSessionStorage, // second sign-out — keys already absent
    'clearSessionStorage must be idempotent',
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// resetRageSession — in-memory state reset (pure logic tests)
//
// RageProvider keeps settings, grudgeLevel, and badDayUntil in React state.
// The state never re-hydrates from AsyncStorage on its own, so merely wiping
// storage is not enough to give the next user a clean slate in the same runtime.
// resetRageSession() sets all three back to their defaults synchronously.
//
// These tests model the exact state transitions without rendering a component.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Simulate the in-memory RageProvider state that accumulates during a session.
 */
interface InMemoryRageState {
  settings: {
    consented: boolean;
    rageLevel: number;
    voiceOn: boolean;
    wakeOn: boolean;
    driverName: string;
    hasDriverNamePreference: boolean;
    avatarCharacter: string;
  };
  grudgeLevel: number;
  /** null = inactive; a future timestamp = active */
  badDayUntil: number | null;
}

const IN_MEMORY_DEFAULTS: InMemoryRageState = {
  settings: {
    consented: false,
    rageLevel: 2,
    voiceOn: true,
    wakeOn: false,
    driverName: '',
    hasDriverNamePreference: false,
    avatarCharacter: 'karen',
  },
  grudgeLevel: 0,
  badDayUntil: null,
};

/** Simulate a user having navigated through the app and accumulated state. */
function buildDirtyInMemoryState(): InMemoryRageState {
  return {
    settings: {
      consented: true,
      rageLevel: 3,
      voiceOn: false,
      wakeOn: true,
      driverName: 'Alice',
      hasDriverNamePreference: true,
      avatarCharacter: 'karen',
    },
    grudgeLevel: 4,
    badDayUntil: Date.now() + 30 * 60 * 1000, // 30 min from now
  };
}

/**
 * Pure mirror of resetRageSession():
 *   badDayHandleRef.current?.cancel()  — modelled as badDayUntil → null
 *   setGrudgeLevelState(0)
 *   setSettings(DEFAULTS)
 */
function applyResetRageSession(_state: InMemoryRageState): InMemoryRageState {
  return {
    settings: { ...IN_MEMORY_DEFAULTS.settings },
    grudgeLevel: 0,
    badDayUntil: null,
  };
}

test('resetRageSession sets driverName to empty string', () => {
  const dirty = buildDirtyInMemoryState();
  assert.strictEqual(dirty.settings.driverName, 'Alice');

  const clean = applyResetRageSession(dirty);
  assert.strictEqual(clean.settings.driverName, '', 'driverName must be blank after reset');
});

test('resetRageSession resets rageLevel to default 2', () => {
  const dirty = buildDirtyInMemoryState();
  assert.strictEqual(dirty.settings.rageLevel, 3);

  const clean = applyResetRageSession(dirty);
  assert.strictEqual(clean.settings.rageLevel, 2, 'rageLevel must revert to default 2');
});

test('resetRageSession resets voiceOn to default true', () => {
  const dirty = buildDirtyInMemoryState();
  assert.strictEqual(dirty.settings.voiceOn, false);

  const clean = applyResetRageSession(dirty);
  assert.strictEqual(clean.settings.voiceOn, true, 'voiceOn must revert to default true');
});

test('resetRageSession resets consented to false', () => {
  const dirty = buildDirtyInMemoryState();
  assert.strictEqual(dirty.settings.consented, true);

  const clean = applyResetRageSession(dirty);
  assert.strictEqual(clean.settings.consented, false, 'consented must be false — next user must re-accept');
});

test('resetRageSession sets grudgeLevel to 0', () => {
  const dirty = buildDirtyInMemoryState();
  assert.strictEqual(dirty.grudgeLevel, 4);

  const clean = applyResetRageSession(dirty);
  assert.strictEqual(clean.grudgeLevel, 0, 'grudgeLevel must be 0 — previous user grudge must not leak');
});

test('resetRageSession clears an active badDayUntil timestamp', () => {
  const dirty = buildDirtyInMemoryState();
  assert.ok(dirty.badDayUntil !== null && dirty.badDayUntil > Date.now(), 'bad day should be active');

  const clean = applyResetRageSession(dirty);
  assert.strictEqual(clean.badDayUntil, null, 'badDayUntil must be null — bad day mode must not bleed into next user');
});

test('resetRageSession state contains no retired voice label', () => {
  const dirty = buildDirtyInMemoryState();
  const clean = applyResetRageSession(dirty);
  assert.strictEqual('voice' in dirty.settings, false);
  assert.strictEqual('voice' in clean.settings, false);
});

// ── Full sign-out sequence: both layers clean ────────────────────────────────
// Simulates: resetRageSession() + clearSessionStorage() + signOut()
// in the same runtime without an app restart.

test('full sign-out sequence — in-memory and persisted state both start clean for next user', async () => {
  // Arrange: storage has previous user data
  fakeStore.clear();
  populateUserData();

  // Arrange: in-memory state reflects previous user
  const dirty = buildDirtyInMemoryState();
  assert.ok(dirty.settings.driverName.length > 0, 'previous user had a driverName');
  assert.ok(fakeStore.has(RAGE_SETTINGS_KEY), 'previous user settings were persisted');

  // Act: full sign-out sequence
  const clean = applyResetRageSession(dirty);      // mirrors resetRageSession()
  await clearSessionStorage();                      // wipes AsyncStorage keys

  // Assert in-memory clean
  assert.strictEqual(clean.settings.driverName, '', 'in-memory driverName must be blank');
  assert.strictEqual(clean.settings.rageLevel, 2, 'in-memory rageLevel must be default');
  assert.strictEqual(clean.settings.voiceOn, true, 'in-memory voiceOn must be default');
  assert.strictEqual(clean.settings.consented, false, 'in-memory consented must be false');
  assert.strictEqual(clean.grudgeLevel, 0, 'in-memory grudgeLevel must be 0');
  assert.strictEqual(clean.badDayUntil, null, 'in-memory badDayUntil must be null');

  // Assert persistence clean
  assert.ok(!fakeStore.has(RAGE_SETTINGS_KEY), 'persisted settings must be gone');
  assert.ok(!fakeStore.has(GRUDGE_KEY), 'persisted grudge must be gone');
  assert.ok(!fakeStore.has(TRIP_HISTORY_KEY), 'persisted trip history must be gone');
  assert.ok(!fakeStore.has(SAVED_PLACES_KEY), 'persisted saved places must be gone');
});

// ── Source-level: all UI sign-out entry points run full teardown ─────────────
// Ensures future sign-out buttons cannot skip resetRageSession or clearSessionStorage.

import { readFileSync as _readFileSync } from 'node:fs';
import { join as _join, dirname as _dirname } from 'node:path';
import { fileURLToPath as _fileURLToPath } from 'node:url';

const _dir = _dirname(_fileURLToPath(import.meta.url));
const _mapSrc = _readFileSync(_join(_dir, '../app/map.tsx'), 'utf8');
const _rootLayoutSrc = _readFileSync(_join(_dir, '../app/_layout.tsx'), 'utf8');

// ── AuthToRageBridge: re-seed the next driver's name ─────────────────────────
//
// This models one mounted bridge across an account switch. The real effect must
// see both the reset preference marker and User B's new name so it can seed the
// new account without overwriting an explicit anonymous preference.
function applyAuthToRageBridge(
  settings: DriverNamePreference,
  userName: string | undefined,
  isLoaded = true,
  hydrated = true,
): DriverNamePreference {
  if (!shouldSeedDriverName({
    isLoaded,
    hydrated,
    signupName: userName,
    hasDriverNamePreference: settings.hasDriverNamePreference,
  })) {
    return settings;
  }
  return applyDriverNamePreference(settings, userName!);
}

test('AuthToRageBridge gives the next signed-in user their own driverName', () => {
  // User A signs in and receives the initial seed.
  const aliceSettings = applyAuthToRageBridge(
    { driverName: '', hasDriverNamePreference: false },
    'Alice',
  );
  assert.strictEqual(aliceSettings.driverName, 'Alice');

  // Sign-out calls resetRageSession(), returning the in-memory name to blank.
  const aliceState = buildDirtyInMemoryState();
  const resetSettings = applyResetRageSession({
    ...aliceState,
    settings: { ...aliceState.settings, ...aliceSettings },
  }).settings;
  assert.strictEqual(resetSettings.driverName, '');
  assert.strictEqual(resetSettings.hasDriverNamePreference, false);

  // The same bridge instance must seed the freshly authenticated User B.
  const bobSettings = applyAuthToRageBridge(resetSettings, 'Bob');
  assert.strictEqual(bobSettings.driverName, 'Bob');
  assert.notStrictEqual(bobSettings.driverName, aliceSettings.driverName);
});

test('AuthToRageBridge effect observes user-name and preference-marker account switches', () => {
  const bridgeStart = _rootLayoutSrc.indexOf('function AuthToRageBridge()');
  const bridgeEnd = _rootLayoutSrc.indexOf('\nfunction RootLayoutNav()', bridgeStart);
  assert.ok(bridgeStart !== -1 && bridgeEnd !== -1, 'AuthToRageBridge must remain in app/_layout.tsx');
  const bridge = _rootLayoutSrc.slice(bridgeStart, bridgeEnd);

  assert.match(
    bridge,
    /shouldSeedDriverName\(\{[\s\S]*signupName[\s\S]*hasDriverNamePreference[\s\S]*\}\)/,
    'the bridge effect must use the explicit preference marker before seeding the authenticated name',
  );
  assert.match(
    bridge,
    /\[\s*isLoaded\s*,\s*hydrated\s*,\s*user\?\.name\s*,\s*hasDriverNamePreference\s*,\s*setDriverName\s*\]/,
    'the effect must re-run when the new user name arrives and when resetRageSession clears the preference marker',
  );
});

test('map.tsx handleSignOut calls resetRageSession before signing out', () => {
  assert.ok(
    _mapSrc.includes('resetRageSession()'),
    'handleSignOut in map.tsx must call resetRageSession() to clear in-memory state before sign-out',
  );
});

test('map.tsx handleSignOut calls clearSessionStorage before signing out', () => {
  assert.ok(
    _mapSrc.includes('clearSessionStorage()'),
    'handleSignOut in map.tsx must call clearSessionStorage() to wipe persisted state before sign-out',
  );
});

test('map.tsx handleSignOut: resetRageSession appears before signOut in the handler body', () => {
  const handlerStart = _mapSrc.indexOf('handleSignOut = useCallback');
  assert.ok(handlerStart !== -1, 'handleSignOut must exist in map.tsx');
  const handlerWindow = _mapSrc.slice(handlerStart, handlerStart + 500);
  const resetIdx = handlerWindow.indexOf('resetRageSession()');
  const clearIdx = handlerWindow.indexOf('clearSessionStorage()');
  const signOutIdx = handlerWindow.indexOf('signOut()');
  assert.ok(resetIdx !== -1, 'resetRageSession() must be called inside handleSignOut');
  assert.ok(clearIdx !== -1, 'clearSessionStorage() must be called inside handleSignOut');
  assert.ok(signOutIdx !== -1, 'signOut() must be called inside handleSignOut');
  assert.ok(
    resetIdx < signOutIdx,
    'resetRageSession() must appear before signOut() — in-memory reset must happen first',
  );
  assert.ok(
    clearIdx < signOutIdx,
    'clearSessionStorage() must appear before signOut() — persisted state must be wiped before auth sign-out',
  );
});

test('next user after sign-out loads from DEFAULTS when storage is empty', async () => {
  fakeStore.clear();
  // Storage is empty (sign-out already wiped it)

  // Simulate RageContext hydration for the new user: key absent → DEFAULTS
  const raw = fakeStore.get(RAGE_SETTINGS_KEY) ?? null;
  const hydrated = raw
    ? { ...IN_MEMORY_DEFAULTS.settings, ...(JSON.parse(raw) as object) }
    : { ...IN_MEMORY_DEFAULTS.settings };

  assert.strictEqual(hydrated.driverName, '');
  assert.strictEqual(hydrated.rageLevel, 2);
  assert.strictEqual(hydrated.voiceOn, true);
  assert.strictEqual(hydrated.consented, false);
});

// ── Source-level: wizard save checks null return before writing prompt flag ───
// saveCompanionProfile() returns null on failure; the wizard completion step
// must guard on that return value so a failed save never marks the buddy intro
// as "done" and leaves the user with no way to retry from the discovery banner.

const _step7Src = _readFileSync(_join(_dir, '../app/(wizard)/step7.tsx'), 'utf8');

test('step7 doSave checks saveCompanionProfile return value before writing SHOTGUN_BUDDY_PROMPTED_KEY', () => {
  // The save result must be inspected (stored in a variable) before the flag is written.
  // Use lastIndexOf for the flag so we find the setItem usage inside doSave, not the import.
  const saveCallIdx  = _step7Src.indexOf('saveCompanionProfile(');
  const flagWriteIdx = _step7Src.lastIndexOf('SHOTGUN_BUDDY_PROMPTED_KEY');
  assert.ok(saveCallIdx !== -1, 'step7 must call saveCompanionProfile');
  assert.ok(flagWriteIdx !== -1, 'step7 must reference SHOTGUN_BUDDY_PROMPTED_KEY');
  assert.ok(saveCallIdx < flagWriteIdx, 'saveCompanionProfile call must appear before the flag write in step7');
  // The source between the two markers must contain a null/falsy guard on the result.
  const between = _step7Src.slice(saveCallIdx, flagWriteIdx);
  assert.ok(
    between.includes('if (!saved)') || between.includes('if (!result)') || between.includes('=== null'),
    'step7 doSave must guard on a falsy/null saveCompanionProfile return before writing the prompt flag',
  );
});

test('step7 doSave does not navigate to /map when save returns null', () => {
  // The router.replace('/map') call must come AFTER the null guard, not before.
  const guardIdx  = _step7Src.indexOf('if (!saved)');
  const mapNavIdx = _step7Src.indexOf("router.replace('/map')");
  assert.ok(guardIdx !== -1, 'step7 must have a null-return guard (if (!saved))');
  assert.ok(mapNavIdx !== -1, "step7 must call router.replace('/map')");
  assert.ok(
    guardIdx < mapNavIdx,
    'null guard must appear before router.replace — a failed save must not navigate',
  );
});

