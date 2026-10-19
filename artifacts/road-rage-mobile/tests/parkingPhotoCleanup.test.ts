/**
 * Tests confirming old parking photos are actually deleted when a new one is
 * saved — a regression here silently re-introduces unbounded storage growth.
 *
 *   1. After persisting a second photo, the first file is deleted and only
 *      the new one remains in parking-photos/.
 *   2. clearParkingSpot empties the parking-photos/ directory.
 *   3. Cleanup failures (readDirectoryAsync / deleteAsync throwing) never
 *      throw out of persist/clear — cleanup is strictly best-effort.
 *   4. The legacy fixed-name parking-photo.jpg is also removed.
 *
 * Two layers, matching tests/parking.test.ts:
 *   • Source-level wiring — reads lib/parking.ts and asserts the production
 *     cleanup lines exist (persistParkingPhoto calls cleanupOldPhotos(dest),
 *     clearParkingSpot calls cleanupOldPhotos(), errors are swallowed).
 *   • Pure-logic mirror — exercises the exact cleanup/persist logic against a
 *     mocked expo-file-system implementation (in-memory file store).
 *
 * parking.ts cannot be imported directly under tsx (expo/react-native imports
 * crash node), so the mirror below reimplements persistParkingPhoto /
 * cleanupOldPhotos line-for-line and the source assertions pin the production
 * code to the mirrored behaviour.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const parkingSrc = readFileSync(join(__dir, '../lib/parking.ts'), 'utf8');

// ── 1. source-level wiring ────────────────────────────────────────────────────

test('parking.ts writes photos into a parking-photos/ directory with timestamped names', () => {
  assert.ok(
    /const PHOTO_DIR\s*=\s*['"`]parking-photos\/['"`]/.test(parkingSrc),
    'parking.ts must declare the parking-photos/ directory constant',
  );
  assert.ok(
    parkingSrc.includes('parking-photo-${Date.now()}.jpg'),
    'persistParkingPhoto must use a timestamped filename so a new photo never reuses the previous URI',
  );
});

test('persistParkingPhoto calls cleanupOldPhotos with the new destination AFTER copying', () => {
  const persistIdx = parkingSrc.indexOf('export async function persistParkingPhoto');
  assert.ok(persistIdx !== -1, 'persistParkingPhoto must exist');
  const body = parkingSrc.slice(persistIdx, parkingSrc.indexOf('export async function', persistIdx + 1));
  const copyIdx = body.indexOf('copyAsync');
  const cleanupIdx = body.indexOf('cleanupOldPhotos(dest)');
  assert.ok(copyIdx !== -1, 'persistParkingPhoto must copy the photo into the durable dir');
  assert.ok(cleanupIdx !== -1, 'persistParkingPhoto must call cleanupOldPhotos(dest) to delete older photos');
  assert.ok(copyIdx < cleanupIdx, 'cleanup must run after the copy so a failed copy never deletes the only photo');
});

test('clearParkingSpot calls cleanupOldPhotos with no keepUri (empties the directory)', () => {
  const clearIdx = parkingSrc.indexOf('export async function clearParkingSpot');
  assert.ok(clearIdx !== -1, 'clearParkingSpot must exist');
  const body = parkingSrc.slice(clearIdx);
  assert.ok(
    body.includes('cleanupOldPhotos()'),
    'clearParkingSpot must call cleanupOldPhotos() with no argument so every photo is removed',
  );
});

test('cleanupOldPhotos swallows all failures — readDirectoryAsync and deleteAsync are caught', () => {
  const cleanupIdx = parkingSrc.indexOf('async function cleanupOldPhotos');
  assert.ok(cleanupIdx !== -1, 'cleanupOldPhotos must exist');
  const body = parkingSrc.slice(cleanupIdx, parkingSrc.indexOf('export interface ParkingSpot'));
  assert.ok(
    /readDirectoryAsync\(dir\)\.catch\(\(\) => \[\]\)/.test(body),
    'readDirectoryAsync must fall back to an empty list on failure',
  );
  assert.ok(
    /deleteAsync\(uri,\s*\{\s*idempotent:\s*true\s*\}\)\.catch\(\(\) => \{\}\)/.test(body),
    'per-file deleteAsync must swallow failures so one bad file never breaks cleanup',
  );
  assert.ok(body.includes('} catch {'), 'cleanupOldPhotos must wrap the whole loop in try/catch');
});

test('cleanupOldPhotos also deletes the legacy fixed-name parking-photo.jpg', () => {
  assert.ok(
    /const LEGACY_PHOTO_FILENAME\s*=\s*['"`]parking-photo\.jpg['"`]/.test(parkingSrc),
    'parking.ts must declare the legacy filename constant',
  );
  const cleanupIdx = parkingSrc.indexOf('async function cleanupOldPhotos');
  const body = parkingSrc.slice(cleanupIdx, parkingSrc.indexOf('export interface ParkingSpot'));
  assert.ok(
    body.includes('LEGACY_PHOTO_FILENAME'),
    'cleanupOldPhotos must delete the legacy parking-photo.jpg too',
  );
});

test('persistParkingPhoto falls back to the original URI when anything throws', () => {
  const persistIdx = parkingSrc.indexOf('export async function persistParkingPhoto');
  const body = parkingSrc.slice(persistIdx, parkingSrc.indexOf('export async function', persistIdx + 1));
  assert.ok(
    /catch\s*\{\s*\n?\s*return photoUri;/.test(body),
    'persistParkingPhoto must return the original URI on failure so the photo still works this session',
  );
});

// ── 2. mocked expo-file-system + pure-logic mirror ────────────────────────────

interface FakeFS {
  /** uri -> file contents */
  files: Map<string, string>;
  dirs: Set<string>;
  documentDirectory: string;
  deleteCalls: string[];
  failReadDirectory: boolean;
  failDelete: boolean;
  makeDirectoryAsync(dir: string, _o?: unknown): Promise<void>;
  readDirectoryAsync(dir: string): Promise<string[]>;
  copyAsync(o: { from: string; to: string }): Promise<void>;
  deleteAsync(uri: string, _o?: { idempotent?: boolean }): Promise<void>;
}

function makeFakeFS(): FakeFS {
  const fs: FakeFS = {
    files: new Map(),
    dirs: new Set(),
    documentDirectory: 'file:///docs/',
    deleteCalls: [],
    failReadDirectory: false,
    failDelete: false,
    async makeDirectoryAsync(dir) {
      fs.dirs.add(dir);
    },
    async readDirectoryAsync(dir) {
      if (fs.failReadDirectory) throw new Error('EIO: readDirectory failed');
      if (!fs.dirs.has(dir)) throw new Error('ENOENT: no such directory');
      const names: string[] = [];
      for (const uri of fs.files.keys()) {
        if (uri.startsWith(dir)) names.push(uri.slice(dir.length));
      }
      return names;
    },
    async copyAsync({ from, to }) {
      fs.files.set(to, `copy-of:${from}`);
    },
    async deleteAsync(uri, opts) {
      fs.deleteCalls.push(uri);
      if (fs.failDelete) throw new Error('EPERM: delete failed');
      if (!fs.files.has(uri) && !opts?.idempotent) throw new Error('ENOENT');
      fs.files.delete(uri);
    },
  };
  return fs;
}

const PHOTO_DIR = 'parking-photos/';
const LEGACY = 'parking-photo.jpg';

// Line-for-line mirror of parking.ts cleanupOldPhotos, with FS injected.
async function cleanupOldPhotos(FS: FakeFS, keepUri?: string): Promise<void> {
  try {
    const dir = `${FS.documentDirectory}${PHOTO_DIR}`;
    const entries = await FS.readDirectoryAsync(dir).catch(() => [] as string[]);
    await Promise.all(
      entries.map((name) => {
        const uri = `${dir}${name}`;
        if (keepUri && uri === keepUri) return Promise.resolve();
        return FS.deleteAsync(uri, { idempotent: true }).catch(() => {});
      }),
    );
  } catch {
    // Best-effort only.
  }
  await FS.deleteAsync(`${FS.documentDirectory}${LEGACY}`, { idempotent: true }).catch(() => {});
}

// Line-for-line mirror of parking.ts persistParkingPhoto, with FS injected.
async function persistParkingPhoto(FS: FakeFS, photoUri: string, now: number): Promise<string> {
  if (!photoUri.startsWith('file:')) return photoUri;
  try {
    const dir = `${FS.documentDirectory}${PHOTO_DIR}`;
    await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    const dest = `${dir}parking-photo-${now}.jpg`;
    await FS.copyAsync({ from: photoUri, to: dest });
    await cleanupOldPhotos(FS, dest);
    return dest;
  } catch {
    return photoUri;
  }
}

// Mirror of clearParkingSpot's photo half (the AsyncStorage half is covered
// in tests/parking.test.ts).
async function clearParkingPhotos(FS: FakeFS): Promise<void> {
  await cleanupOldPhotos(FS);
}

function photosIn(FS: FakeFS): string[] {
  const dir = `${FS.documentDirectory}${PHOTO_DIR}`;
  return [...FS.files.keys()].filter((u) => u.startsWith(dir));
}

test('persisting a second photo deletes the first — only the new file remains', async () => {
  const FS = makeFakeFS();
  const first = await persistParkingPhoto(FS, 'file:///cache/pick1.jpg', 1000);
  assert.strictEqual(first, 'file:///docs/parking-photos/parking-photo-1000.jpg');
  assert.deepStrictEqual(photosIn(FS), [first], 'first photo must exist after persisting');

  const second = await persistParkingPhoto(FS, 'file:///cache/pick2.jpg', 2000);
  assert.strictEqual(second, 'file:///docs/parking-photos/parking-photo-2000.jpg');
  assert.notStrictEqual(second, first, 'timestamped names must never collide across saves');

  assert.ok(!FS.files.has(first), 'the FIRST photo must be deleted after the second is persisted');
  assert.deepStrictEqual(photosIn(FS), [second], 'only the NEW photo may remain in parking-photos/');
});

test('persisting a third photo still leaves exactly one file (no accumulation over many saves)', async () => {
  const FS = makeFakeFS();
  await persistParkingPhoto(FS, 'file:///cache/a.jpg', 1);
  await persistParkingPhoto(FS, 'file:///cache/b.jpg', 2);
  const last = await persistParkingPhoto(FS, 'file:///cache/c.jpg', 3);
  assert.deepStrictEqual(photosIn(FS), [last], 'repeated saves must never accumulate files');
});

test('persist also deletes the legacy fixed-name parking-photo.jpg', async () => {
  const FS = makeFakeFS();
  FS.files.set('file:///docs/parking-photo.jpg', 'legacy');
  await persistParkingPhoto(FS, 'file:///cache/new.jpg', 5000);
  assert.ok(!FS.files.has('file:///docs/parking-photo.jpg'), 'legacy photo must be removed');
});

test('the new photo itself is never deleted by its own cleanup (keepUri honoured)', async () => {
  const FS = makeFakeFS();
  const dest = await persistParkingPhoto(FS, 'file:///cache/only.jpg', 42);
  assert.ok(FS.files.has(dest), 'the just-saved photo must survive its own cleanup pass');
  assert.ok(
    !FS.deleteCalls.includes(dest),
    'deleteAsync must never even be called on the kept photo',
  );
});

test('clearParkingSpot empties the parking-photos/ directory', async () => {
  const FS = makeFakeFS();
  const dest = await persistParkingPhoto(FS, 'file:///cache/pick.jpg', 7);
  assert.ok(FS.files.has(dest));

  await clearParkingPhotos(FS);
  assert.deepStrictEqual(photosIn(FS), [], 'parking-photos/ must be empty after clearParkingSpot');
});

test('clear also removes stray files in parking-photos/ (not just the latest)', async () => {
  const FS = makeFakeFS();
  FS.dirs.add('file:///docs/parking-photos/');
  FS.files.set('file:///docs/parking-photos/parking-photo-1.jpg', 'a');
  FS.files.set('file:///docs/parking-photos/parking-photo-2.jpg', 'b');
  FS.files.set('file:///docs/parking-photos/random.jpg', 'c');

  await clearParkingPhotos(FS);
  assert.deepStrictEqual(photosIn(FS), [], 'every file in the directory must be deleted');
});

test('cleanup does not throw when the directory does not exist yet (fresh install clear)', async () => {
  const FS = makeFakeFS();
  // No dirs created — readDirectoryAsync throws ENOENT, caught by .catch(() => [])
  await assert.doesNotReject(() => clearParkingPhotos(FS));
});

test('cleanup does not throw when readDirectoryAsync fails', async () => {
  const FS = makeFakeFS();
  FS.failReadDirectory = true;
  await assert.doesNotReject(() => clearParkingPhotos(FS));
});

test('cleanup does not throw when deleteAsync fails — and persist still returns the new URI', async () => {
  const FS = makeFakeFS();
  await persistParkingPhoto(FS, 'file:///cache/first.jpg', 1);
  FS.failDelete = true;
  let dest: string | undefined;
  await assert.doesNotReject(async () => {
    dest = await persistParkingPhoto(FS, 'file:///cache/second.jpg', 2);
  });
  assert.strictEqual(
    dest,
    'file:///docs/parking-photos/parking-photo-2.jpg',
    'a failed cleanup must NOT make persist fall back to the volatile cache URI',
  );
  assert.ok(FS.files.has(dest!), 'the new photo must still exist even when old-file deletion failed');
});

test('persist returns the original URI untouched for non-file URIs (web / remote)', async () => {
  const FS = makeFakeFS();
  const out = await persistParkingPhoto(FS, 'https://example.com/photo.jpg', 1);
  assert.strictEqual(out, 'https://example.com/photo.jpg');
  assert.deepStrictEqual(photosIn(FS), [], 'non-file URIs must not create files');
});

test('persist falls back to the original URI when copyAsync throws — and does not delete the previous photo', async () => {
  const FS = makeFakeFS();
  const first = await persistParkingPhoto(FS, 'file:///cache/first.jpg', 1);
  FS.copyAsync = async () => { throw new Error('ENOSPC'); };
  const out = await persistParkingPhoto(FS, 'file:///cache/second.jpg', 2);
  assert.strictEqual(out, 'file:///cache/second.jpg', 'copy failure must return the original URI');
  assert.ok(
    FS.files.has(first),
    'a failed copy must NOT delete the previous photo (cleanup only runs after a successful copy)',
  );
});
