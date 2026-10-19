/**
 * Parking photo durability tests — run the REAL persistParkingPhoto /
 * parkingPhotoExists / loadParkingSpot from lib/parking.ts against a mocked
 * expo-file-system/legacy, simulating an OS cache wipe.
 *
 * What a regression here means:
 *  - persistParkingPhoto silently falling back to the temp cache URI would
 *    reintroduce broken photos after the OS purges the cache dir.
 *  - loadParkingSpot failing to drop (and rewrite) a dead photoUri would show
 *    a broken image after app reinstall.
 *
 * Requires node's module mocking, so it is run via:
 *   node --experimental-test-module-mocks --import tsx --test <this file>
 * The wrapper in parkingPhotoPersist.test.ts spawns that command, keeping the
 * standard `tsx --test tests/*.test.ts` runner working unchanged.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// ── module mocks (must be registered before importing lib/parking) ───────────

const DOC_DIR = 'file:///docs/';

interface FsCall { fn: string; args: unknown[] }
const fsCalls: FsCall[] = [];

// Mutable behavior knobs the tests flip between scenarios.
const fsState = {
  copyShouldFail: false,
  /** URIs whose files "exist" on disk. */
  existing: new Set<string>(),
  /** Directories created via makeDirectoryAsync. */
  dirs: new Set<string>(),
};

mock.module('react-native', {
  namedExports: { Platform: { OS: 'ios', select: (o: any) => o.ios } },
});

const store = new Map<string, string>();
mock.module('@react-native-async-storage/async-storage', {
  defaultExport: {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => { store.set(k, v); },
    removeItem: async (k: string) => { store.delete(k); },
  },
});

// lib/parking.ts mirrors a "had a spot" marker to SecureStore (#950).
const secureStore = new Map<string, string>();
mock.module('expo-secure-store', {
  namedExports: {
    getItemAsync: async (k: string) => secureStore.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => { secureStore.set(k, v); },
    deleteItemAsync: async (k: string) => { secureStore.delete(k); },
  },
});

mock.module('expo-file-system/legacy', {
  namedExports: {
    documentDirectory: DOC_DIR,
    makeDirectoryAsync: async (uri: string, opts?: unknown) => {
      fsCalls.push({ fn: 'makeDirectoryAsync', args: [uri, opts] });
      fsState.dirs.add(uri);
    },
    readDirectoryAsync: async (uri: string) => {
      fsCalls.push({ fn: 'readDirectoryAsync', args: [uri] });
      const names: string[] = [];
      for (const f of fsState.existing) {
        if (f.startsWith(uri)) names.push(f.slice(uri.length));
      }
      return names;
    },
    deleteAsync: async (uri: string, opts?: unknown) => {
      fsCalls.push({ fn: 'deleteAsync', args: [uri, opts] });
      fsState.existing.delete(uri);
    },
    copyAsync: async (opts: { from: string; to: string }) => {
      fsCalls.push({ fn: 'copyAsync', args: [opts] });
      if (fsState.copyShouldFail) throw new Error('copy failed (disk full)');
      fsState.existing.add(opts.to);
    },
    getInfoAsync: async (uri: string) => {
      fsCalls.push({ fn: 'getInfoAsync', args: [uri] });
      return { exists: fsState.existing.has(uri), uri };
    },
  },
});

const KEY = 'roadrage.parking_spot.v1';

// No top-level await (tsx transforms this file to CJS); resolve inside tests.
const parkingPromise = import('../lib/parking');

function resetWorld() {
  fsCalls.length = 0;
  fsState.copyShouldFail = false;
  fsState.existing.clear();
  fsState.dirs.clear();
  store.clear();
}

// ── persistParkingPhoto ───────────────────────────────────────────────────────

test('persistParkingPhoto copies a cache file: URI into documentDirectory and returns the durable URI', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const tempUri = 'file:///cache/ImagePicker/abc123.jpg';
  fsState.existing.add(tempUri);

  const result = await parking.persistParkingPhoto(tempUri);

  assert.ok(
    result.startsWith(`${DOC_DIR}parking-photos/`),
    `must return a durable URI inside documentDirectory parking-photos/, got: ${result}`,
  );
  assert.notStrictEqual(result, tempUri, 'must not return the temp cache URI');
  assert.match(
    result,
    /parking-photo-\d+\.jpg$/,
    'filename must be timestamped so a new photo never reuses the previous URI',
  );
  const mkdir = fsCalls.find((c) => c.fn === 'makeDirectoryAsync');
  assert.ok(mkdir, 'makeDirectoryAsync must ensure parking-photos/ exists');
  assert.strictEqual(mkdir!.args[0], `${DOC_DIR}parking-photos/`);
  const copy = fsCalls.find((c) => c.fn === 'copyAsync');
  assert.ok(copy, 'copyAsync must be called');
  assert.deepStrictEqual(copy!.args[0], { from: tempUri, to: result });
  assert.ok(fsState.existing.has(result), 'the durable copy must exist on disk');
});

test('persistParkingPhoto cleans up previously persisted photos but keeps the new one', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const oldDurable = `${DOC_DIR}parking-photos/parking-photo-111.jpg`;
  fsState.existing.add(oldDurable);
  const tempUri = 'file:///cache/ImagePicker/new.jpg';
  fsState.existing.add(tempUri);

  const result = await parking.persistParkingPhoto(tempUri);

  assert.ok(fsState.existing.has(result), 'new durable photo must survive cleanup');
  assert.ok(
    !fsState.existing.has(oldDurable),
    'previous durable photo must be deleted so files do not accumulate',
  );
});

test('persistParkingPhoto falls back to the original URI when the copy fails', async () => {
  const parking = await parkingPromise;
  resetWorld();
  fsState.copyShouldFail = true;
  const tempUri = 'file:///cache/ImagePicker/abc123.jpg';

  const result = await parking.persistParkingPhoto(tempUri);

  assert.strictEqual(
    result,
    tempUri,
    'on copy failure the temp URI must be returned so the photo still works this session',
  );
});

test('persistParkingPhoto passes non-file: URIs through untouched without touching the filesystem', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const httpUri = 'https://example.com/photo.jpg';

  const result = await parking.persistParkingPhoto(httpUri);

  assert.strictEqual(result, httpUri);
  assert.strictEqual(fsCalls.length, 0, 'no filesystem calls for non-file: URIs');
});

// ── isDurableParkingPhotoUri (drives the at-risk UI warning) ─────────────────

test('isDurableParkingPhotoUri distinguishes durable documentDirectory URIs from at-risk cache URIs', async () => {
  const parking = await parkingPromise;
  resetWorld();

  assert.strictEqual(
    parking.isDurableParkingPhotoUri(`${DOC_DIR}parking-photos/parking-photo-1.jpg`),
    true,
    'documentDirectory URIs are durable',
  );
  assert.strictEqual(
    parking.isDurableParkingPhotoUri('file:///cache/ImagePicker/abc123.jpg'),
    false,
    'cache file: URIs are at risk — the UI must warn the driver',
  );
  assert.strictEqual(
    parking.isDurableParkingPhotoUri('https://example.com/photo.jpg'),
    true,
    'non-file: URIs are treated as durable — nothing the app can do',
  );
});

test('a failed persistParkingPhoto returns a URI the at-risk check flags, while a successful one does not', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const tempUri = 'file:///cache/ImagePicker/abc123.jpg';
  fsState.existing.add(tempUri);

  const ok = await parking.persistParkingPhoto(tempUri);
  assert.strictEqual(
    parking.isDurableParkingPhotoUri(ok),
    true,
    'successful persist yields a durable URI — no warning',
  );

  resetWorld();
  fsState.copyShouldFail = true;
  const fallback = await parking.persistParkingPhoto(tempUri);
  assert.strictEqual(
    parking.isDurableParkingPhotoUri(fallback),
    false,
    'fallback cache URI must be flagged so the UI shows the warning',
  );
});

// ── parkingPhotoExists ────────────────────────────────────────────────────────

test('parkingPhotoExists reflects the file existing / being wiped', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const uri = `${DOC_DIR}parking-photo.jpg`;
  fsState.existing.add(uri);
  assert.strictEqual(await parking.parkingPhotoExists(uri), true);

  fsState.existing.delete(uri); // simulated wipe
  assert.strictEqual(await parking.parkingPhotoExists(uri), false);

  assert.strictEqual(
    await parking.parkingPhotoExists('https://example.com/p.jpg'),
    true,
    'non-file: URIs are assumed reachable',
  );
});

// ── loadParkingSpot after a simulated cache wipe ──────────────────────────────

const baseSpot = {
  latitude: 40.712,
  longitude: -74.006,
  savedAt: '2026-08-08T10:00:00Z',
  source: 'auto' as const,
};

test('loadParkingSpot keeps photoUri when the file still exists', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const photoUri = `${DOC_DIR}parking-photo.jpg`;
  fsState.existing.add(photoUri);
  store.set(KEY, JSON.stringify({ ...baseSpot, photoUri }));

  const loaded = await parking.loadParkingSpot();

  assert.ok(loaded);
  assert.strictEqual(loaded!.photoUri, photoUri);
});

test('loadParkingSpot drops a photoUri whose file was wiped AND rewrites storage without it', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const photoUri = 'file:///cache/ImagePicker/purged.jpg'; // not in fsState.existing
  store.set(KEY, JSON.stringify({ ...baseSpot, photoUri }));

  const loaded = await parking.loadParkingSpot();

  assert.ok(loaded, 'the spot itself must survive — only the photo is dropped');
  assert.strictEqual(loaded!.photoUri, undefined, 'dead photoUri must be dropped');
  assert.strictEqual(loaded!.latitude, baseSpot.latitude);

  const rewritten = JSON.parse(store.get(KEY)!);
  assert.strictEqual(
    rewritten.photoUri,
    undefined,
    'storage must be rewritten without the dead photoUri so the check does not repeat forever',
  );
  assert.strictEqual(rewritten.latitude, baseSpot.latitude, 'rewrite must preserve coordinates');
});

// ── loadParkingSpot at-risk photo retry (#retry-persist) ─────────────────────

test('loadParkingSpot re-persists an at-risk cache photoUri and rewrites storage with the durable URI', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const cacheUri = 'file:///cache/ImagePicker/atrisk.jpg';
  fsState.existing.add(cacheUri); // file survived the failed-copy session
  store.set(KEY, JSON.stringify({ ...baseSpot, photoUri: cacheUri }));

  const loaded = await parking.loadParkingSpot();

  assert.ok(loaded);
  assert.ok(
    loaded!.photoUri!.startsWith(`${DOC_DIR}parking-photos/`),
    `photoUri must be upgraded to a durable URI, got: ${loaded!.photoUri}`,
  );
  assert.ok(fsState.existing.has(loaded!.photoUri!), 'durable copy must exist on disk');

  const rewritten = JSON.parse(store.get(KEY)!);
  assert.strictEqual(
    rewritten.photoUri,
    loaded!.photoUri,
    'storage must be rewritten with the durable URI so the upgrade sticks',
  );
  assert.strictEqual(rewritten.latitude, baseSpot.latitude, 'rewrite must preserve coordinates');
});

test('loadParkingSpot keeps the cache photoUri unchanged when the retry copy fails again', async () => {
  const parking = await parkingPromise;
  resetWorld();
  fsState.copyShouldFail = true; // disk still full
  const cacheUri = 'file:///cache/ImagePicker/atrisk.jpg';
  fsState.existing.add(cacheUri);
  const rawBefore = JSON.stringify({ ...baseSpot, photoUri: cacheUri });
  store.set(KEY, rawBefore);

  const loaded = await parking.loadParkingSpot();

  assert.ok(loaded);
  assert.strictEqual(
    loaded!.photoUri,
    cacheUri,
    'the fragile cache URI must be kept so the photo still works this session',
  );
  assert.strictEqual(store.get(KEY), rawBefore, 'storage must not be rewritten on retry failure');
});

test('loadParkingSpot does not re-persist an already-durable photoUri (no copy churn)', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const durable = `${DOC_DIR}parking-photos/parking-photo-1.jpg`;
  fsState.existing.add(durable);
  const rawBefore = JSON.stringify({ ...baseSpot, photoUri: durable });
  store.set(KEY, rawBefore);

  const loaded = await parking.loadParkingSpot();

  assert.ok(loaded);
  assert.strictEqual(loaded!.photoUri, durable);
  assert.strictEqual(
    fsCalls.filter((c) => c.fn === 'copyAsync').length,
    0,
    'no copyAsync for a photo already in documentDirectory',
  );
  assert.strictEqual(store.get(KEY), rawBefore, 'storage must not be rewritten');
});

test('loadParkingSpot leaves a non-file: photoUri untouched (no existence check, no rewrite)', async () => {
  const parking = await parkingPromise;
  resetWorld();
  const photoUri = 'https://cdn.example.com/photo.jpg';
  const rawBefore = JSON.stringify({ ...baseSpot, photoUri });
  store.set(KEY, rawBefore);

  const loaded = await parking.loadParkingSpot();

  assert.ok(loaded);
  assert.strictEqual(loaded!.photoUri, photoUri, 'non-file: URI must pass through untouched');
  assert.strictEqual(
    fsCalls.filter((c) => c.fn === 'getInfoAsync').length,
    0,
    'no filesystem existence check for non-file: URIs',
  );
  assert.strictEqual(store.get(KEY), rawBefore, 'storage must not be rewritten');
});
