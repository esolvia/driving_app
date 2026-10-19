/**
 * companionVoiceHydration.test.ts
 *
 * Task: Confirm the character+voice pairing survives an app restart — catch
 * hydration loading character without its voice.
 *
 * On restart, map.tsx hydrates the companion in two stages:
 *   1. Seed companionCharacterRef from the AsyncStorage cache
 *      (COMPANION_CHARACTER_KEY = 'companion_character_type').
 *   2. The authoritative server profile (character_type + sex) resolves and
 *      overwrites the ref, re-persisting the character type.
 *
 * The voice is not persisted separately on the client — it is always
 * re-derived from character_type + sex via resolveCharacterVoiceId() (the
 * exact production mapping in the API server). This test simulates the full
 * restart/hydration sequence with an in-memory AsyncStorage and asserts the
 * resolved Murf voice ID matches the character, never a stale default.
 *
 * Tested behaviours:
 *   1. Stored profile reverend:male hydrates → reverend's white-male voice.
 *   2. Stored profile coach:female hydrates → coach's white-female voice.
 *   3. Neither hydrated profile falls back to Karen's default voice.
 *   4. The cache-seed stage alone (before the server profile resolves) still
 *      pairs the cached character with a matching voice, not the default.
 *   5. The production hydration source actually persists + seeds the
 *      character key (guards against the cache path being deleted).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// The exact production character→voice mapping used by the TTS layer.
// voices.ts has no server-only imports, so it is safe to load here.
import {
  resolveCharacterVoiceId,
  CHARACTER_VOICE_QUARTETS,
} from '../../api-server/src/routes/openai/voices';
// Production device-TTS fallback params — the client-side voice path that
// consumes the cached sex when Murf TTS is unavailable pre-profile.
import { fallbackSpeechParams } from '../lib/fallbackVoice';

// Murf Falcon 2 voice IDs derived from the production quartets.
const REVEREND_MALE_VOICE = CHARACTER_VOICE_QUARTETS.reverend!.whiteMale; // reverend:male
const COACH_FEMALE_VOICE = CHARACTER_VOICE_QUARTETS.coach!.whiteFemale; // coach:female
const KAREN_FEMALE_VOICE = CHARACTER_VOICE_QUARTETS.karen!.whiteFemale; // karen:female — the stale default

const _dir = dirname(fileURLToPath(import.meta.url));
const _mapSrc = readFileSync(join(_dir, '../app/map.tsx'), 'utf8');

// ---------------------------------------------------------------------------
// In-memory AsyncStorage — mirrors the subset of the API map.tsx uses.
// ---------------------------------------------------------------------------

function makeStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      store.set(k, v);
    },
    dump: () => Object.fromEntries(store),
  };
}

const COMPANION_CHARACTER_KEY = 'companion_character_type';
// Atomic character+sex voice snapshot (single JSON write — can't be torn).
const COMPANION_VOICE_PROFILE_KEY = 'companion_voice_profile';

interface StoredProfile {
  character_type: string;
  sex: string | null;
}

/** Mirror of map.tsx parseCompanionVoiceProfile. */
function parseVoiceSnapshot(raw: string | null): { character: string; sex: string | null } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { v?: number; character?: unknown; sex?: unknown };
    if (parsed?.v !== 1 || typeof parsed.character !== 'string' || !parsed.character) return null;
    const sex = typeof parsed.sex === 'string' && parsed.sex ? parsed.sex : null;
    return { character: parsed.character, sex };
  } catch {
    return null;
  }
}

function makeSnapshot(character: string, sex: string | null): string {
  return JSON.stringify({ v: 1, character, sex });
}

// ---------------------------------------------------------------------------
// Pure mirror of the map.tsx companion hydration effect.
// Stage 1: seed the character ref from the AsyncStorage cache.
// Stage 2: the server profile resolves — overwrite the ref, persist the type.
// The voice is then derived from character+sex exactly as the TTS layer does.
// ---------------------------------------------------------------------------

async function hydrateCompanion(
  storage: ReturnType<typeof makeStorage>,
  serverProfile: StoredProfile | null,
) {
  const ref = { character: 'karen', profileResolved: false };

  // Stage 1 — cache seed (fires before the network profile). The voice
  // snapshot is ONE JSON record so character+sex are always consistent; the
  // legacy raw character key is used only for the character, never the sex.
  let sex: string | null = null; // null → the neutral register, never female
  const snapshot = parseVoiceSnapshot(await storage.getItem(COMPANION_VOICE_PROFILE_KEY));
  if (snapshot && !ref.profileResolved) {
    ref.character = snapshot.character;
    sex = snapshot.sex;
  } else {
    const legacy = await storage.getItem(COMPANION_CHARACTER_KEY);
    if (legacy && !ref.profileResolved) ref.character = legacy;
  }

  // Stage 2 — authoritative server profile.
  if (serverProfile) {
    ref.character = serverProfile.character_type ?? 'karen';
    ref.profileResolved = true;
    sex = serverProfile.sex ?? null;
    // ONE atomic write; absent sex stored as null, overwriting stale values.
    await storage.setItem(COMPANION_VOICE_PROFILE_KEY, makeSnapshot(ref.character, sex));
    await storage.setItem(COMPANION_CHARACTER_KEY, ref.character); // legacy (gate.tsx)
  }

  return {
    character: ref.character,
    sex,
    // resolveCharacterVoiceId maps male → the male voice, and female/nonbinary/
    // unknown → the female voice. So an unresolved (null) sex resolves to the
    // character's female voice — never Karen's default when the character is
    // known.
    voiceId: resolveCharacterVoiceId(ref.character, sex ?? 'unknown'),
  };
}

// ---------------------------------------------------------------------------
// 1 + 3. reverend:male survives restart → reverend male voice, not the stale
// Karen default
// ---------------------------------------------------------------------------

test('hydrating a stored reverend:male profile resolves the reverend male voice', async () => {
  const storage = makeStorage({ [COMPANION_CHARACTER_KEY]: 'reverend' });
  const result = await hydrateCompanion(storage, {
    character_type: 'reverend',
    sex: 'male',
  });

  assert.strictEqual(result.character, 'reverend');
  assert.strictEqual(result.voiceId, REVEREND_MALE_VOICE);
  assert.notStrictEqual(
    result.voiceId,
    KAREN_FEMALE_VOICE,
    'reverend must not speak in the stale Karen default voice after restart',
  );
});

// ---------------------------------------------------------------------------
// 2 + 3. coach:female survives restart → coach female voice, not the stale
// Karen default
// ---------------------------------------------------------------------------

test('hydrating a stored coach:female profile resolves the coach female voice', async () => {
  const storage = makeStorage({ [COMPANION_CHARACTER_KEY]: 'coach' });
  const result = await hydrateCompanion(storage, {
    character_type: 'coach',
    sex: 'female',
  });

  assert.strictEqual(result.character, 'coach');
  assert.strictEqual(result.voiceId, COACH_FEMALE_VOICE);
  assert.notStrictEqual(
    result.voiceId,
    KAREN_FEMALE_VOICE,
    'coach must not speak in the stale Karen default voice after restart',
  );
});

// ---------------------------------------------------------------------------
// Restart persistence round-trip: hydration re-persists the character type so
// the NEXT restart's cache seed matches too.
// ---------------------------------------------------------------------------

test('hydration re-persists character_type so the next restart seeds correctly', async () => {
  const storage = makeStorage(); // fresh install state — nothing cached
  await hydrateCompanion(storage, { character_type: 'reverend', sex: 'male' });
  assert.strictEqual(storage.dump()[COMPANION_CHARACTER_KEY], 'reverend');

  // Simulate the second restart: cache seed only, server profile still pending.
  const second = await hydrateCompanion(storage, null);
  assert.strictEqual(second.character, 'reverend');
});

// ---------------------------------------------------------------------------
// 4. Cache-seed stage alone still pairs character with a matching voice
// ---------------------------------------------------------------------------

test('cache seed before the server profile resolves still derives a character-matched voice', async () => {
  const storage = makeStorage({ [COMPANION_CHARACTER_KEY]: 'coach' });
  const result = await hydrateCompanion(storage, null); // profile never resolves

  assert.strictEqual(result.character, 'coach');
  // Sex is unknown until the profile resolves; the mapping's female fallback
  // must still land on a coach voice, never Karen's.
  assert.strictEqual(result.voiceId, COACH_FEMALE_VOICE);
  assert.notStrictEqual(result.voiceId, KAREN_FEMALE_VOICE);
});

// ---------------------------------------------------------------------------
// 4b. Cache-only MALE case: cached reverend + cached male sex → reverend male
// voice, even though the server profile never resolves (offline / slow network
// restart). Without the sex cache this would fall back to reverend:female.
// ---------------------------------------------------------------------------

test('cache-only reverend with cached male sex resolves the male voice before the profile loads', async () => {
  const storage = makeStorage({
    [COMPANION_VOICE_PROFILE_KEY]: makeSnapshot('reverend', 'male'),
  });
  const result = await hydrateCompanion(storage, null); // profile never resolves

  assert.strictEqual(result.character, 'reverend');
  assert.strictEqual(result.sex, 'male');
  assert.strictEqual(
    result.voiceId,
    REVEREND_MALE_VOICE,
    'cached male companion must speak in the male voice before the profile resolves',
  );
  assert.notStrictEqual(
    result.voiceId,
    resolveCharacterVoiceId('reverend', 'female'),
    'must not fall back to the reverend female voice mapping',
  );
});

// ---------------------------------------------------------------------------
// Sex persistence round-trip: hydration persists the sex so the NEXT restart's
// cache seed pairs it with the character.
// ---------------------------------------------------------------------------

test('hydration persists the sex so the next restart resolves the same voice', async () => {
  const storage = makeStorage(); // fresh install — nothing cached
  await hydrateCompanion(storage, { character_type: 'reverend', sex: 'male' });
  assert.deepStrictEqual(
    parseVoiceSnapshot(storage.dump()[COMPANION_VOICE_PROFILE_KEY] ?? null),
    { character: 'reverend', sex: 'male' },
  );

  // Second restart: cache seed only, server profile still pending.
  const second = await hydrateCompanion(storage, null);
  assert.strictEqual(second.voiceId, REVEREND_MALE_VOICE);
});

// ---------------------------------------------------------------------------
// Mapping sanity — the quartets this test depends on exist in production code
// ---------------------------------------------------------------------------

test('production CHARACTER_VOICE_QUARTETS contains the reverend and coach quartets', () => {
  assert.strictEqual(
    resolveCharacterVoiceId('reverend', 'male'),
    CHARACTER_VOICE_QUARTETS.reverend!.whiteMale,
  );
  assert.strictEqual(
    resolveCharacterVoiceId('coach', 'female'),
    CHARACTER_VOICE_QUARTETS.coach!.whiteFemale,
  );
});

// ---------------------------------------------------------------------------
// Casting semantics — the Murf quartet slots resolve the way the spec says
// ---------------------------------------------------------------------------

test('african_american cultural voice selects the Black pair; everything else the white pair', () => {
  assert.strictEqual(
    resolveCharacterVoiceId('reverend', 'male', 'african_american'),
    CHARACTER_VOICE_QUARTETS.reverend!.blackMale,
  );
  assert.strictEqual(
    resolveCharacterVoiceId('reverend', 'female', 'african_american'),
    CHARACTER_VOICE_QUARTETS.reverend!.blackFemale,
  );
  assert.strictEqual(
    resolveCharacterVoiceId('reverend', 'male', 'irish'),
    CHARACTER_VOICE_QUARTETS.reverend!.whiteMale,
  );
  assert.strictEqual(
    resolveCharacterVoiceId('reverend', 'male'),
    CHARACTER_VOICE_QUARTETS.reverend!.whiteMale,
  );
});

test('sex male picks the male voice; female/nonbinary/unknown pick the female voice', () => {
  const q = CHARACTER_VOICE_QUARTETS.coach!;
  assert.strictEqual(resolveCharacterVoiceId('coach', 'male'), q.whiteMale);
  assert.strictEqual(resolveCharacterVoiceId('coach', 'female'), q.whiteFemale);
  assert.strictEqual(resolveCharacterVoiceId('coach', 'nonbinary'), q.whiteFemale);
  assert.strictEqual(resolveCharacterVoiceId('coach', 'unknown'), q.whiteFemale);
});

test('an unknown character type falls back to the neutral buddy quartet — never Karen', () => {
  const buddy = CHARACTER_VOICE_QUARTETS.buddy!;
  const karen = CHARACTER_VOICE_QUARTETS.karen!;
  assert.strictEqual(resolveCharacterVoiceId('not-a-real-character', 'male'), buddy.whiteMale);
  assert.strictEqual(resolveCharacterVoiceId('not-a-real-character', 'female'), buddy.whiteFemale);
  assert.notStrictEqual(resolveCharacterVoiceId('not-a-real-character', 'female'), karen.whiteFemale);
});

// ---------------------------------------------------------------------------
// 5. Production hydration path really persists + seeds the character key
// ---------------------------------------------------------------------------

test('map.tsx hydration seeds from and persists the companion character cache key', () => {
  assert.ok(
    _mapSrc.includes("'companion_character_type'"),
    'map.tsx must define the companion_character_type cache key',
  );
  assert.ok(
    _mapSrc.includes('COMPANION_CHARACTER_KEY,') && _mapSrc.includes('AsyncStorage.multiGet('),
    'map.tsx must seed the companion character ref from AsyncStorage on mount',
  );
  assert.ok(
    _mapSrc.includes('AsyncStorage.setItem(COMPANION_CHARACTER_KEY'),
    'map.tsx must re-persist the character type after the server profile resolves',
  );
  assert.ok(
    _mapSrc.includes("'companion_voice_profile'"),
    'map.tsx must define the atomic companion_voice_profile snapshot key',
  );
  assert.ok(
    _mapSrc.includes('COMPANION_VOICE_PROFILE_KEY,') && _mapSrc.includes('AsyncStorage.multiGet('),
    'map.tsx must seed the voice snapshot from AsyncStorage on mount',
  );
  assert.ok(
    _mapSrc.includes('AsyncStorage.setItem(\n          COMPANION_VOICE_PROFILE_KEY') ||
      _mapSrc.includes('AsyncStorage.setItem(COMPANION_VOICE_PROFILE_KEY'),
    'map.tsx must persist the atomic voice snapshot after the server profile resolves',
  );
});

// ---------------------------------------------------------------------------
// 5b. Torn / mixed / absent-sex cache states never yield a wrong female voice
// ---------------------------------------------------------------------------

test('interrupted legacy-only write (no snapshot) hydrates with neutral sex, not female', async () => {
  // Simulates an old install or a kill after the legacy write but before the
  // snapshot existed: character known, sex unknown.
  const storage = makeStorage({ [COMPANION_CHARACTER_KEY]: 'reverend' });
  const result = await hydrateCompanion(storage, null);
  assert.strictEqual(result.character, 'reverend');
  assert.strictEqual(result.sex, null, 'legacy cache must never supply a sex');
  assert.notDeepStrictEqual(
    fallbackSpeechParams(result.sex),
    fallbackSpeechParams('female'),
    'device-TTS fallback must use the neutral register when sex is unknown',
  );
});

test('a stale legacy character never contaminates the snapshot voice', async () => {
  // Mixed old/new cache: snapshot is authoritative even when the legacy key
  // disagrees (e.g. written by an older app version).
  const storage = makeStorage({
    [COMPANION_VOICE_PROFILE_KEY]: makeSnapshot('reverend', 'male'),
    [COMPANION_CHARACTER_KEY]: 'coach',
  });
  const result = await hydrateCompanion(storage, null);
  assert.strictEqual(result.character, 'reverend');
  assert.strictEqual(result.voiceId, REVEREND_MALE_VOICE);
});

test('corrupt snapshot JSON falls back to legacy character with neutral sex', async () => {
  const storage = makeStorage({
    [COMPANION_VOICE_PROFILE_KEY]: '{not json',
    [COMPANION_CHARACTER_KEY]: 'coach',
  });
  const result = await hydrateCompanion(storage, null);
  assert.strictEqual(result.character, 'coach');
  assert.strictEqual(result.sex, null);
});

test('a profile with absent sex overwrites a stale male sex with null', async () => {
  const storage = makeStorage({
    [COMPANION_VOICE_PROFILE_KEY]: makeSnapshot('reverend', 'male'),
  });
  await hydrateCompanion(storage, { character_type: 'coach', sex: null });
  assert.deepStrictEqual(
    parseVoiceSnapshot(storage.dump()[COMPANION_VOICE_PROFILE_KEY] ?? null),
    { character: 'coach', sex: null },
    'stale sex must not survive a profile that omits it',
  );
  const second = await hydrateCompanion(storage, null);
  assert.strictEqual(second.sex, null);
  assert.notDeepStrictEqual(
    fallbackSpeechParams(second.sex),
    fallbackSpeechParams('male'),
    'the stale male register must be gone after the sexless profile',
  );
});

// ---------------------------------------------------------------------------
// 6. The cached sex is actually consumed by the production device-TTS
// fallback: a male companion must not get Karen's female register.
// ---------------------------------------------------------------------------

test('device-TTS fallback params differ for a male companion (no female register)', () => {
  const male = fallbackSpeechParams('male');
  const female = fallbackSpeechParams('female');
  assert.ok(male.pitch < female.pitch, 'male fallback pitch must be lower than female');
  assert.notDeepStrictEqual(male, female);
});

test('unresolved/unknown sex never selects the female register', () => {
  const female = fallbackSpeechParams('female');
  for (const sex of [null, undefined, '', 'robot', 'nonbinary'] as const) {
    assert.notDeepStrictEqual(
      fallbackSpeechParams(sex),
      female,
      `sex=${String(sex)} must resolve neutral params, not the female register`,
    );
  }
});

// ---------------------------------------------------------------------------
// Race: a fallback quip that fires DURING the (slow) cache read must wait for
// hydration and then speak with the cached male params — never female.
// Mirrors map.tsx: companionCacheReadyRef is awaited before Speech.speak.
// ---------------------------------------------------------------------------

test('fallback quip racing a slow cache read still resolves the male register', async () => {
  const sexRef: { current: string | null } = { current: null };
  // Slow storage: the atomic read resolves on a later tick.
  let releaseRead!: () => void;
  const cacheReady = new Promise<void>((r) => { releaseRead = r; }).then(() => {
    sexRef.current = 'male'; // cached snapshot lands atomically
  });

  // Quip fires immediately, before the cache read completes (the race).
  const spoken = cacheReady.then(() => fallbackSpeechParams(sexRef.current));

  // Before hydration nothing has spoken with female params: the unresolved
  // state maps to neutral by construction.
  assert.notDeepStrictEqual(fallbackSpeechParams(sexRef.current), fallbackSpeechParams('female'));

  releaseRead();
  const params = await spoken;
  assert.deepStrictEqual(
    params,
    fallbackSpeechParams('male'),
    'the deferred fallback must speak with the cached male register',
  );
});

test('map.tsx routes the cached sex into every Speech.speak fallback call site', () => {
  const usages = _mapSrc.match(/fallbackSpeechParams\(companionSexRef\.current\)/g) ?? [];
  // Count real call sites (followed by the text argument), not comment mentions.
  const speakCalls = _mapSrc.match(/Speech\.speak\(text/g) ?? [];
  assert.ok(
    speakCalls.length > 0 && usages.length >= speakCalls.length,
    'every Speech.speak fallback in map.tsx must derive pitch/rate from companionSexRef',
  );
  assert.ok(
    !_mapSrc.includes('pitch: 1.1'),
    'map.tsx must not hardcode the female pitch in a fallback call',
  );
  // The cache snapshot must be atomic (single multiGet) and every fallback
  // must await it so a quip can't race the read with unknown sex.
  assert.ok(
    _mapSrc.includes('AsyncStorage.multiGet(') &&
      _mapSrc.includes('COMPANION_VOICE_PROFILE_KEY,'),
    'map.tsx must read the atomic character+sex voice snapshot in one multiGet',
  );
  const deferred = _mapSrc.match(/companionCacheReadyRef\.current \?\? Promise\.resolve\(\)/g) ?? [];
  const speakCallSites = _mapSrc.match(/Speech\.speak\(text/g) ?? [];
  assert.ok(
    deferred.length >= speakCallSites.length && speakCallSites.length > 0,
    'every Speech.speak fallback must await the companion cache hydration promise',
  );
  // The nav speak() path must hold its busy flag until the deferred device
  // TTS fully finishes — release() waits on fallbackDone.
  assert.ok(
    _mapSrc.includes('await fallbackDone;'),
    'speak() must await the deferred device-TTS completion before release()',
  );
});

// ---------------------------------------------------------------------------
// 7. Liveness: a queued line must not start until the deferred device-TTS
// fallback finishes. Mirrors speak()'s promise chain: streamSpeak resolves
// immediately when TTS is unavailable, but release() awaits fallbackDone
// (cache hydration + Speech.speak onDone).
// ---------------------------------------------------------------------------

test('queued speech waits for the deferred device-TTS fallback to finish', async () => {
  const events: string[] = [];

  // Slow cache hydration — resolves on demand.
  let releaseHydration!: () => void;
  const cacheReady = new Promise<void>((r) => { releaseHydration = r; });

  // Fake Speech.speak: records start, finishes on a later tick.
  let finishUtterance!: () => void;
  const speakDevice = () =>
    new Promise<void>((resolve) => {
      events.push('fallback-start');
      finishUtterance = () => { events.push('fallback-done'); resolve(); };
    });

  // Mirror of speak(): the unavailable callback builds fallbackDone; the
  // stream promise resolves immediately; release awaits fallbackDone.
  let fallbackDone: Promise<void> = Promise.resolve();
  const streamSpeakUnavailable = async () => {
    fallbackDone = cacheReady.catch(() => {}).then(() => speakDevice());
  };
  const pipeline = streamSpeakUnavailable()
    .then(async () => { await fallbackDone; })
    .finally(() => events.push('release'));

  // Stream already resolved, but hydration hasn't — nothing may have started
  // and release must not have run.
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(events, [], 'release must not fire while hydration is pending');

  releaseHydration();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(events, ['fallback-start'], 'release must wait for the utterance to finish');

  finishUtterance();
  await pipeline;
  assert.deepStrictEqual(
    events,
    ['fallback-start', 'fallback-done', 'release'],
    'the queued-line release must only run after device TTS completes',
  );
});
