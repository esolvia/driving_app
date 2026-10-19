/**
 * Task: confirm the debug overlay's ON-DEVICE / CLIP-LOOP badge stays accurate
 * after a permission/availability change mid-session.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts isNativeWakeAvailable()
 *      is called INSIDE the useEffect keyed on [voiceDebugOn] (so it re-runs
 *      on every DEBUG off→on toggle), not cached at component mount.
 *   2. Behavior — isNativeWakeAvailable() reflects LIVE OS state: simulating
 *      the effect re-running after availability flips (grant → revoke)
 *      returns the new value, proving a debug re-toggle refreshes the badge.
 *
 * NOTE: keep imports relative (no `@/` alias) — see esbuild-test-alias rule.
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isNativeWakeAvailable,
  __setSpeechModuleForTests,
} from '../lib/wakeWordNative';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

afterEach(() => {
  __setSpeechModuleForTests(null);
});

// ── source-level wiring ──────────────────────────────────────────────────────

test('map.tsx calls isNativeWakeAvailable() inside the voiceDebugOn useEffect', () => {
  // Find the effect that gates on voiceDebugOn and has [voiceDebugOn] deps.
  const effectRe =
    /useEffect\(\(\)\s*=>\s*\{\s*if\s*\(!voiceDebugOn\)\s*return;[\s\S]*?\},\s*\[voiceDebugOn\]\);/;
  const m = mapSrc.match(effectRe);
  assert.ok(m, 'expected a useEffect gated on voiceDebugOn with [voiceDebugOn] deps');
  assert.ok(
    m![0].includes('setNativeWakeAvail(isNativeWakeAvailable())'),
    'isNativeWakeAvailable() must be evaluated inside the voiceDebugOn effect so the badge refreshes on each DEBUG toggle',
  );
});

test('map.tsx does not cache isNativeWakeAvailable at mount (single call site)', () => {
  // Exactly one call site: inside the effect above. A second call (e.g. a
  // useState initializer at mount) would reintroduce the stale-badge bug.
  const calls = mapSrc.match(/isNativeWakeAvailable\(\)/g) ?? [];
  assert.equal(
    calls.length,
    1,
    `expected exactly one isNativeWakeAvailable() call in map.tsx, found ${calls.length}`,
  );
  // And nativeWakeAvail state must start null (unknown), not a mount-time probe.
  assert.ok(
    mapSrc.includes('nativeWakeAvail, setNativeWakeAvail] = useState<boolean | null>(null)'),
    'nativeWakeAvail must initialize to null, not a mount-time availability probe',
  );
});

// ── behavior: live re-evaluation across a simulated debug re-toggle ─────────

function fakeModule(available: () => boolean) {
  return {
    ExpoSpeechRecognitionModule: {
      start() {},
      stop() {},
      abort() {},
      isRecognitionAvailable: available,
      supportsOnDeviceRecognition: () => true,
      getPermissionsAsync: async () => ({ granted: true }),
      requestPermissionsAsync: async () => ({ granted: true }),
      addListener: () => ({ remove() {} }),
    },
  };
}

test('badge value re-evaluates: available → revoked → available again', () => {
  let available = true;
  __setSpeechModuleForTests(fakeModule(() => available) as never);

  // DEBUG toggled on: engine available → badge would show ON-DEVICE.
  assert.equal(isNativeWakeAvailable(), true);

  // User revokes speech-recognition permission mid-drive; OS now reports
  // the recognizer unavailable. DEBUG toggled off → on re-runs the effect.
  available = false;
  assert.equal(
    isNativeWakeAvailable(),
    false,
    'a debug re-toggle must observe the revoked state (CLIP-LOOP), not a cached true',
  );

  // Re-granted: next toggle shows ON-DEVICE again.
  available = true;
  assert.equal(isNativeWakeAvailable(), true);
});

test('isNativeWakeAvailable returns false when the recognizer probe throws', () => {
  __setSpeechModuleForTests(
    fakeModule(() => {
      throw new Error('service died');
    }) as never,
  );
  assert.equal(isNativeWakeAvailable(), false);
});
