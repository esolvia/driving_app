/**
 * Tests for the atomic buddy intro flag claim (#917).
 *
 * Guarantees under test:
 *   1. claimBuddyIntro removes the flag from storage BEFORE resolving — i.e.
 *      before any profile fetch or speak() the caller performs afterwards —
 *      so a crash after the claim can never replay the intro.
 *   2. Two concurrent claims (double map mount) yield the payload to exactly
 *      one claimant; the other gets null. No double greeting.
 *   3. When the flag is absent, no removeItem is issued and null is returned.
 *   4. restoreBuddyIntro deliberately re-queues the payload for a retry.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  claimBuddyIntro,
  restoreBuddyIntro,
  BUDDY_INTRO_PENDING_KEY,
  _resetBuddyIntroClaimForTest,
  type IntroFlagStorage,
} from '../lib/buddyIntroClaim';

/** In-memory AsyncStorage stand-in with an operation log. */
function makeStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const ops: string[] = [];
  const storage: IntroFlagStorage = {
    async getItem(key) {
      ops.push(`getItem:${key}`);
      return store.has(key) ? store.get(key)! : null;
    },
    async setItem(key, value) {
      ops.push(`setItem:${key}`);
      store.set(key, value);
    },
    async removeItem(key) {
      ops.push(`removeItem:${key}`);
      store.delete(key);
    },
  };
  return { storage, store, ops };
}

beforeEach(() => _resetBuddyIntroClaimForTest());

test('flag is removed from storage before the claim resolves (crash-safe ordering)', async () => {
  const { storage, store, ops } = makeStorage({
    [BUDDY_INTRO_PENDING_KEY]: '1',
  });
  const raw = await claimBuddyIntro(storage);
  assert.equal(raw, '1');
  // By the time the caller can start a profile fetch, the flag is gone.
  assert.equal(store.has(BUDDY_INTRO_PENDING_KEY), false);
  assert.deepEqual(ops, [
    `getItem:${BUDDY_INTRO_PENDING_KEY}`,
    `removeItem:${BUDDY_INTRO_PENDING_KEY}`,
  ]);
});

test('concurrent double claim: exactly one claimant receives the payload', async () => {
  const { storage } = makeStorage({ [BUDDY_INTRO_PENDING_KEY]: '1' });
  // Fire both claims synchronously, as two racing mount effects would.
  const [a, b] = await Promise.all([claimBuddyIntro(storage), claimBuddyIntro(storage)]);
  const winners = [a, b].filter((r) => r !== null);
  assert.equal(winners.length, 1, 'exactly one claim must win');
  assert.equal(winners[0], '1');
});

test('sequential re-claim after a completed claim finds nothing', async () => {
  const { storage } = makeStorage({ [BUDDY_INTRO_PENDING_KEY]: '1' });
  assert.equal(await claimBuddyIntro(storage), '1');
  assert.equal(await claimBuddyIntro(storage), null);
});

test('absent flag: returns null and never issues a removeItem', async () => {
  const { storage, ops } = makeStorage();
  assert.equal(await claimBuddyIntro(storage), null);
  assert.deepEqual(ops, [`getItem:${BUDDY_INTRO_PENDING_KEY}`]);
});

test('restoreBuddyIntro re-queues the payload so the next mount retries', async () => {
  const { storage, store } = makeStorage({ [BUDDY_INTRO_PENDING_KEY]: '1' });
  const raw = await claimBuddyIntro(storage);
  restoreBuddyIntro(storage, raw!);
  // setItem is fire-and-forget; give the microtask a tick.
  await new Promise((r) => setImmediate(r));
  assert.equal(store.get(BUDDY_INTRO_PENDING_KEY), '1');
  assert.equal(await claimBuddyIntro(storage), '1');
});

test('restoreBuddyIntro swallows storage errors', async () => {
  const failing: IntroFlagStorage = {
    getItem: async () => null,
    setItem: async () => { throw new Error('disk full'); },
    removeItem: async () => {},
  };
  assert.doesNotThrow(() => restoreBuddyIntro(failing, '1'));
  await new Promise((r) => setImmediate(r));
});
