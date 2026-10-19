/**
 * memoryQueue.test.ts
 *
 * Covers the companion-memory retry cache (lib/memoryQueue.ts):
 *   1. A failed (non-2xx / network) update caches the trip's turns.
 *   2. A successful retry sends the cached turns oldest-first, then clears
 *      the cache — the trip's memories are not silently lost.
 *   3. Storage is bounded to MAX_PENDING_TRIPS — the oldest trip is evicted.
 *   4. Chronological ordering: if an earlier trip fails, later trips are NOT
 *      sent out of order; they are re-cached for the next retry.
 *   5. Cross-user safety on a shared device: pending turns cached by user A
 *      are purged — never sent — when user B flushes.
 *   6. Concurrency: a trip-end flush arriving while a foreground retry is in
 *      flight cannot be overwritten/lost by the retry's stale write.
 *   7. PENDING_MEMORY_KEY is wiped by clearSessionStorage() on sign-out.
 *   8. A user-requested memory reset clears both trip and interview retries.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// ── Module-level shim: AsyncStorage is not available in Node ────────────────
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

import {
  CompanionMemoryBuffer,
  CompanionMemoryEpochStore,
  clearPendingMemoryQueues,
  flushMemoryQueue,
  flushInterviewQueue,
  PENDING_MEMORY_KEY,
  PENDING_INTERVIEW_KEY,
  MAX_PENDING_TRIPS,
  _setStorageForTesting,
  _resetStorage,
  runCompanionMemoryOperation,
  type CompanionMemoryBatch,
  type CompanionTurn,
} from '../lib/memoryQueue';
import {
  clearSessionStorage,
  SESSION_STORAGE_KEYS,
  _setStorageForTesting as _setClearStorage,
  _resetStorage as _resetClearStorage,
} from '../lib/clearSessionStorage';

before(() => {
  _setStorageForTesting(fakeAsyncStorage);
  _setClearStorage(fakeAsyncStorage);
});
after(() => {
  _resetStorage();
  _resetClearStorage();
});
beforeEach(() => fakeStore.clear());

const trip = (label: string): CompanionTurn[] => [
  { role: 'user', content: `${label} user` },
  { role: 'assistant', content: `${label} assistant` },
];

const alwaysFail = async () => false;
const alwaysOk = async () => true;

function storedTrips(): CompanionMemoryBatch[] | null {
  const raw = fakeStore.get(PENDING_MEMORY_KEY);
  return raw ? JSON.parse(raw).trips : null;
}

test('failed update caches the trip turns in AsyncStorage', async () => {
  await flushMemoryQueue('userA', trip('t1'), alwaysFail);
  const cached = storedTrips();
  assert.ok(cached, 'pending key should exist after a failed send');
  assert.equal(cached!.length, 1);
  assert.equal(cached![0].turns[0].content, 't1 user');
  assert.equal(cached![0].resetEpoch, 0);
});

test('successful retry sends cached turns oldest-first, then new trip, and clears cache', async () => {
  await flushMemoryQueue('userA', trip('t1'), alwaysFail);
  const sent: string[] = [];
  await flushMemoryQueue('userA', trip('t2'), async (turns) => {
    sent.push(turns[0].content);
    return true;
  });
  assert.deepEqual(sent, ['t1 user', 't2 user']);
  assert.equal(fakeStore.has(PENDING_MEMORY_KEY), false, 'cache cleared after success');
});

test('storage is bounded — oldest trip evicted beyond MAX_PENDING_TRIPS', async () => {
  await flushMemoryQueue('userA', trip('t1'), alwaysFail);
  await flushMemoryQueue('userA', trip('t2'), alwaysFail);
  await flushMemoryQueue('userA', trip('t3'), alwaysFail);
  const cached = storedTrips()!;
  assert.equal(cached.length, MAX_PENDING_TRIPS);
  assert.deepEqual(
    cached.map((t) => t.turns[0].content),
    ['t2 user', 't3 user'],
    'oldest trip (t1) evicted',
  );
});

test('an earlier failure blocks later trips from being sent out of order', async () => {
  await flushMemoryQueue('userA', trip('t1'), alwaysFail);
  const sent: string[] = [];
  await flushMemoryQueue('userA', trip('t2'), async (turns) => {
    sent.push(turns[0].content);
    return false; // t1 fails again
  });
  // only t1 was attempted; t2 never sent, both re-cached in order
  assert.deepEqual(sent, ['t1 user']);
  assert.deepEqual(
    storedTrips()!.map((t) => t.turns[0].content),
    ['t1 user', 't2 user'],
  );
});

test("cross-user safety: user A's cached turns are purged, never sent, under user B", async () => {
  await flushMemoryQueue('userA', trip('secretA'), alwaysFail);
  const sent: string[] = [];
  await flushMemoryQueue('userB', trip('tripB'), async (turns) => {
    sent.push(turns[0].content);
    return true;
  });
  assert.deepEqual(sent, ['tripB user'], "user A's turns must not be sent as user B");
  assert.equal(fakeStore.has(PENDING_MEMORY_KEY), false);
});

test('a trip-end flush during an in-flight retry is not lost to a stale overwrite', async () => {
  // Seed one failed trip.
  await flushMemoryQueue('userA', trip('t1'), alwaysFail);

  // Start a slow foreground retry that succeeds, and while it is in flight,
  // fire a trip-end flush whose send fails.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slowRetry = flushMemoryQueue('userA', [], async () => {
    await gate; // hold the retry in flight
    return true;
  });
  const tripEnd = flushMemoryQueue('userA', trip('t2'), alwaysFail);
  release();
  await Promise.all([slowRetry, tripEnd]);

  // t1 was flushed by the retry; t2 failed and must still be cached — not
  // overwritten by the retry's (earlier) empty write.
  const cached = storedTrips();
  assert.ok(cached, 't2 must remain cached');
  assert.deepEqual(cached!.map((t) => t.turns[0].content), ['t2 user']);
});

test('offline retries preserve the reset epoch captured with the original trip', async () => {
  await flushMemoryQueue('userA', trip('old epoch'), 7, alwaysFail);
  let replayedEpoch: number | null = null;

  await flushMemoryQueue('userA', [], 99, async (_turns, resetEpoch) => {
    replayedEpoch = resetEpoch;
    return true;
  });

  assert.equal(replayedEpoch, 7);
});

test('legacy pending trips without an epoch are purged instead of replayed', async () => {
  fakeStore.set(PENDING_MEMORY_KEY, JSON.stringify({
    owner: 'userA',
    trips: [trip('unsafe legacy')],
  }));
  let sends = 0;

  await flushMemoryQueue('userA', [], 4, async () => {
    sends++;
    return true;
  });

  assert.equal(sends, 0);
  assert.equal(fakeStore.has(PENDING_MEMORY_KEY), false);
});

test('reset epochs are owner-scoped and never move backward', () => {
  const epochs = new CompanionMemoryEpochStore();

  assert.deepEqual(epochs.remember('userA', 5), { epoch: 5, accepted: true });
  assert.deepEqual(epochs.remember('userB', 1), { epoch: 1, accepted: true });
  assert.equal(epochs.has('userA'), true);
  assert.equal(epochs.get('userA'), 5);
  assert.equal(epochs.get('userB'), 1);

  assert.deepEqual(
    epochs.remember('userA', 4),
    { epoch: 5, accepted: false },
    'a delayed old response must not roll user A back',
  );
  assert.equal(epochs.has('newUser'), false);
  assert.equal(epochs.get('newUser'), 0, 'a new account must not inherit another user’s epoch');
});

test('pure retry with empty cache is a no-op', async () => {
  let calls = 0;
  await flushMemoryQueue('userA', [], async () => {
    calls++;
    return true;
  });
  assert.equal(calls, 0);
  assert.equal(fakeStore.has(PENDING_MEMORY_KEY), false);
});

test('sign-out wipes the pending memory cache (clearSessionStorage)', async () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(PENDING_MEMORY_KEY),
    'PENDING_MEMORY_KEY must be registered for sign-out wipe',
  );
  await flushMemoryQueue('userA', trip('t1'), alwaysFail);
  assert.ok(fakeStore.has(PENDING_MEMORY_KEY));
  await clearSessionStorage();
  assert.equal(fakeStore.has(PENDING_MEMORY_KEY), false);
});

// ── Interview queue ──────────────────────────────────────────────────────────

const interviewTurns = (): CompanionTurn[] => [
  { role: 'user', content: 'My name is Alex.' },
  { role: 'assistant', content: 'Nice to meet you, Alex!' },
];

function storedInterview(): CompanionTurn[] | null {
  const raw = fakeStore.get(PENDING_INTERVIEW_KEY);
  return raw ? JSON.parse(raw).turns : null;
}

test('failed interview seed caches the turns under PENDING_INTERVIEW_KEY', async () => {
  await flushInterviewQueue('userA', interviewTurns(), alwaysFail);
  const cached = storedInterview();
  assert.ok(cached, 'pending interview key should exist after a failed send');
  assert.equal(cached!.length, 2);
  assert.equal(cached![0].content, 'My name is Alex.');
});

test('successful interview retry sends the cached turns and clears the cache', async () => {
  await flushInterviewQueue('userA', interviewTurns(), alwaysFail);
  const sent: string[] = [];
  await flushInterviewQueue('userA', [], async (turns) => {
    sent.push(...turns.map((t) => t.content));
    return true;
  });
  assert.deepEqual(sent, ['My name is Alex.', 'Nice to meet you, Alex!']);
  assert.equal(fakeStore.has(PENDING_INTERVIEW_KEY), false, 'cache cleared after success');
});

test('pure interview retry with empty cache is a no-op', async () => {
  let calls = 0;
  await flushInterviewQueue('userA', [], async () => { calls++; return true; });
  assert.equal(calls, 0);
  assert.equal(fakeStore.has(PENDING_INTERVIEW_KEY), false);
});

test('cross-user safety: interview turns cached by user A are purged, never sent, under user B', async () => {
  await flushInterviewQueue('userA', interviewTurns(), alwaysFail);
  const sent: string[] = [];
  await flushInterviewQueue('userB', [], async (turns) => {
    sent.push(...turns.map((t) => t.content));
    return true;
  });
  assert.deepEqual(sent, [], "user A's interview turns must not be sent as user B");
  assert.equal(fakeStore.has(PENDING_INTERVIEW_KEY), false);
});

test('new interview turns supersede a previously cached batch', async () => {
  // First interview attempt failed and got cached.
  await flushInterviewQueue('userA', interviewTurns(), alwaysFail);
  // Driver retakes the interview with different answers; those should win.
  const newTurns: CompanionTurn[] = [{ role: 'user', content: 'Updated answer.' }, { role: 'assistant', content: 'Got it!' }];
  const sent: string[] = [];
  await flushInterviewQueue('userA', newTurns, async (turns) => {
    sent.push(turns[0].content);
    return true;
  });
  assert.deepEqual(sent, ['Updated answer.'], 'new turns must replace the old cached batch');
  assert.equal(fakeStore.has(PENDING_INTERVIEW_KEY), false);
});

test('sign-out wipes the pending interview cache (PENDING_INTERVIEW_KEY registered)', async () => {
  assert.ok(
    SESSION_STORAGE_KEYS.includes(PENDING_INTERVIEW_KEY),
    'PENDING_INTERVIEW_KEY must be registered for sign-out wipe',
  );
  await flushInterviewQueue('userA', interviewTurns(), alwaysFail);
  assert.ok(fakeStore.has(PENDING_INTERVIEW_KEY));
  await clearSessionStorage();
  assert.equal(fakeStore.has(PENDING_INTERVIEW_KEY), false);
});

test('forget everything clears queued trip and interview memories', async () => {
  await flushMemoryQueue('userA', trip('offline trip'), alwaysFail);
  await flushInterviewQueue('userA', interviewTurns(), alwaysFail);
  assert.ok(fakeStore.has(PENDING_MEMORY_KEY));
  assert.ok(fakeStore.has(PENDING_INTERVIEW_KEY));

  await clearPendingMemoryQueues();

  assert.equal(fakeStore.has(PENDING_MEMORY_KEY), false);
  assert.equal(fakeStore.has(PENDING_INTERVIEW_KEY), false);
});

test('reset waits for an in-flight memory update before crossing the delete boundary', async () => {
  const events: string[] = [];
  let releaseUpdate!: () => void;
  const updateGate = new Promise<void>((resolve) => {
    releaseUpdate = resolve;
  });

  const update = runCompanionMemoryOperation(async () => {
    events.push('update-start');
    await updateGate;
    events.push('update-finished');
  });
  const reset = runCompanionMemoryOperation(async () => {
    events.push('reset-delete');
  });

  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['update-start']);

  releaseUpdate();
  await Promise.all([update, reset]);
  assert.deepEqual(events, ['update-start', 'update-finished', 'reset-delete']);
});

test('a conversation closing while reset is pending cannot restore pre-reset turns', async () => {
  const buffer = new CompanionMemoryBuffer<CompanionTurn>();
  const staleConversationGeneration = buffer.captureGeneration();
  buffer.append(staleConversationGeneration, ...trip('before reset'));

  buffer.beginReset();

  let finishReset!: () => void;
  const resetGate = new Promise<void>((resolve) => {
    finishReset = resolve;
  });
  const reset = runCompanionMemoryOperation(async () => {
    await resetGate;
  });

  // The old conversation finishes while DELETE is pending. Its captured
  // generation is stale, so append is rejected and close drains nothing.
  assert.equal(
    buffer.append(staleConversationGeneration, ...trip('late old reply')),
    false,
  );
  const closeFlush = buffer.drain();
  assert.deepEqual(closeFlush, []);

  finishReset();
  await reset;

  const freshConversationGeneration = buffer.captureGeneration();
  assert.equal(
    buffer.append(freshConversationGeneration, ...trip('after reset')),
    true,
  );
  assert.deepEqual(
    buffer.drain().map((turn) => turn.content),
    ['after reset user', 'after reset assistant'],
  );
});
