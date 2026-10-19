/**
 * memoryQueue.ts
 *
 * Local retry cache for companion memory updates. When the trip-end memory
 * update fails (network drop, 5xx, model outage), the trip's turns are cached
 * in AsyncStorage and retried on the next app foreground / next trip end.
 *
 * Safety properties:
 *  - Pending turns are scoped to the authenticated user (`owner`). Turns cached
 *    by one user are never sent under another user's token — a mismatched
 *    owner purges the cache. The key is also wiped on sign-out via
 *    clearSessionStorage().
 *  - All read/modify/write cycles are serialized through a promise chain, so
 *    a trip-end flush arriving while a foreground retry is in flight cannot
 *    overwrite the queue with stale data.
 *  - Storage is bounded: only the most recent MAX_PENDING_TRIPS failed trips
 *    are kept (oldest evicted first).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type CompanionTurn = { role: 'user' | 'assistant'; content: string };
export type CompanionMemoryBatch = {
  turns: CompanionTurn[];
  resetEpoch: number;
};

export class CompanionMemoryEpochStore {
  private readonly epochs = new Map<string, number>();

  has(owner: string): boolean {
    return this.epochs.has(owner);
  }

  get(owner: string): number {
    return this.epochs.get(owner) ?? 0;
  }

  remember(
    owner: string,
    value: unknown,
  ): { epoch: number; accepted: boolean } {
    const epoch = Number(value);
    const current = this.get(owner);
    if (!Number.isSafeInteger(epoch) || epoch < current) {
      return { epoch: current, accepted: false };
    }
    this.epochs.set(owner, epoch);
    return { epoch, accepted: true };
  }
}

/**
 * Generation-aware in-memory buffer used by live conversations.
 *
 * A conversation captures the current generation before its async work starts.
 * If the driver resets memory before that work finishes, append() rejects the
 * stale generation so the old turn cannot recreate memory after the reset.
 */
export class CompanionMemoryBuffer<T> {
  private generation = 0;
  private entries: T[] = [];

  captureGeneration(): number {
    return this.generation;
  }

  append(generation: number, ...entries: T[]): boolean {
    if (generation !== this.generation) return false;
    this.entries.push(...entries);
    return true;
  }

  drain(): T[] {
    const entries = this.entries;
    this.entries = [];
    return entries;
  }

  beginReset(): void {
    this.generation += 1;
    this.entries = [];
  }
}

// Serialize the complete client-side memory operation, including auth lookup.
// Queue-level serialization alone starts too late: an update can still be
// resolving its owner while a reset clears the queue and reaches DELETE.
let _memoryOperationChain: Promise<void> = Promise.resolve();

export function runCompanionMemoryOperation<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const run = _memoryOperationChain.then(operation, operation);
  _memoryOperationChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** AsyncStorage key holding trips whose memory update failed. */
export const PENDING_MEMORY_KEY = 'roadrage.pendingMemoryTurns.v2';

/** Keep at most this many failed trips' worth of turns (oldest dropped first). */
export const MAX_PENDING_TRIPS = 2;

// ── Storage backend — replaced in unit tests via _setStorageForTesting ──────
type StorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

let _storage: StorageLike = AsyncStorage;

/** @internal For unit tests only — inject an in-memory storage backend. */
export function _setStorageForTesting(s: StorageLike): void {
  _storage = s;
}

/** @internal Reset to the real AsyncStorage after a test suite. */
export function _resetStorage(): void {
  _storage = AsyncStorage;
}

interface PendingPayload {
  /** User id the cached turns belong to. */
  owner: string;
  trips: CompanionMemoryBatch[];
}

function isValidTrip(trip: unknown): trip is CompanionTurn[] {
  return (
    Array.isArray(trip) &&
    trip.every(
      (t: any) =>
        t &&
        (t.role === 'user' || t.role === 'assistant') &&
        typeof t.content === 'string',
    )
  );
}

function isValidBatch(batch: unknown): batch is CompanionMemoryBatch {
  return Boolean(
    batch &&
      typeof batch === 'object' &&
      Number.isSafeInteger((batch as CompanionMemoryBatch).resetEpoch) &&
      (batch as CompanionMemoryBatch).resetEpoch >= 0 &&
      isValidTrip((batch as CompanionMemoryBatch).turns),
  );
}

/**
 * Read the pending trips for `owner`. If the cache belongs to a different
 * user (shared device, previous driver signed out without a wipe), it is
 * purged and [] is returned — another user's conversation must never be
 * resent under the current user's token.
 */
async function readPendingTrips(owner: string): Promise<CompanionMemoryBatch[]> {
  try {
    const raw = await _storage.getItem(PENDING_MEMORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as PendingPayload).owner !== 'string' ||
      !Array.isArray((parsed as PendingPayload).trips)
    ) {
      await _storage.removeItem(PENDING_MEMORY_KEY);
      return [];
    }
    const payload = parsed as PendingPayload;
    if (payload.owner !== owner) {
      // Different user's data — purge, never replay cross-account.
      await _storage.removeItem(PENDING_MEMORY_KEY);
      return [];
    }
    const valid = payload.trips.filter(isValidBatch);
    // Pre-epoch cache entries cannot be replayed safely after a reset on
    // another device. Purge the whole legacy payload rather than guessing.
    if (valid.length !== payload.trips.length) {
      await _storage.removeItem(PENDING_MEMORY_KEY);
      return [];
    }
    return valid;
  } catch {
    return [];
  }
}

/** Persist pending trips for `owner`, bounded to the newest MAX_PENDING_TRIPS. */
async function writePendingTrips(
  owner: string,
  trips: CompanionMemoryBatch[],
): Promise<void> {
  try {
    const bounded = trips.slice(-MAX_PENDING_TRIPS);
    if (bounded.length === 0) {
      await _storage.removeItem(PENDING_MEMORY_KEY);
    } else {
      const payload: PendingPayload = { owner, trips: bounded };
      await _storage.setItem(PENDING_MEMORY_KEY, JSON.stringify(payload));
    }
  } catch {
    // Swallow — caching is best-effort
  }
}

// ── Interview queue — single pending batch, owner-scoped ──────────────────────

/** AsyncStorage key holding a failed interview seed. */
export const PENDING_INTERVIEW_KEY = 'roadrage.pendingInterviewTurns.v1';

interface PendingInterview {
  owner: string;
  turns: CompanionTurn[];
  resetEpoch: number;
}

async function readPendingInterview(owner: string): Promise<CompanionMemoryBatch | null> {
  try {
    const raw = await _storage.getItem(PENDING_INTERVIEW_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as PendingInterview).owner !== 'string' ||
      !isValidTrip((parsed as PendingInterview).turns) ||
      !Number.isSafeInteger((parsed as PendingInterview).resetEpoch) ||
      (parsed as PendingInterview).resetEpoch < 0
    ) {
      await _storage.removeItem(PENDING_INTERVIEW_KEY);
      return null;
    }
    const payload = parsed as PendingInterview;
    if (payload.owner !== owner) {
      await _storage.removeItem(PENDING_INTERVIEW_KEY);
      return null;
    }
    return { turns: payload.turns, resetEpoch: payload.resetEpoch };
  } catch {
    return null;
  }
}

async function writePendingInterview(
  owner: string,
  turns: CompanionTurn[],
  resetEpoch: number,
): Promise<void> {
  try {
    if (turns.length === 0) {
      await _storage.removeItem(PENDING_INTERVIEW_KEY);
    } else {
      const payload: PendingInterview = { owner, turns, resetEpoch };
      await _storage.setItem(PENDING_INTERVIEW_KEY, JSON.stringify(payload));
    }
  } catch {
    // Swallow — caching is best-effort
  }
}

// Serialization chain for interview flushes — independent of the trip chain.
let _interviewChain: Promise<void> = Promise.resolve();

/**
 * Flush the pending interview seed plus (optionally) a new set of turns.
 *
 * When `turns` is non-empty it represents the just-finished interview; those
 * turns replace whatever was cached (a new interview supersedes a prior one).
 * When `turns` is empty this is a pure retry of the cached seed.
 *
 * On success the cache is cleared. On failure the turns are (re-)cached so
 * the next foreground retry can try again.
 *
 * Calls are serialized just like the trip queue so concurrent flushes cannot
 * clobber each other.
 *
 * @param owner  user id the turns belong to
 * @param turns  the interview turns to send ([] for a pure retry)
 * @param send   transport — must resolve true only on a 2xx server ack
 */
export function flushInterviewQueue(
  owner: string,
  turns: CompanionTurn[],
  send: (turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>,
): Promise<void>;
export function flushInterviewQueue(
  owner: string,
  turns: CompanionTurn[],
  resetEpoch: number,
  send: (turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>,
): Promise<void>;
export function flushInterviewQueue(
  owner: string,
  turns: CompanionTurn[],
  resetEpochOrSend:
    | number
    | ((turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>),
  maybeSend?: (turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>,
): Promise<void> {
  const resetEpoch = typeof resetEpochOrSend === 'number'
    ? resetEpochOrSend
    : 0;
  const send = typeof resetEpochOrSend === 'function'
    ? resetEpochOrSend
    : maybeSend!;
  const run = async (): Promise<void> => {
    try {
      const pending = await readPendingInterview(owner);
      // New turns (just-finished interview) take precedence over an older cached
      // batch; fall back to the cached batch when this is a pure retry.
      const toSend = turns.length > 0
        ? { turns, resetEpoch }
        : pending;
      if (!toSend?.turns.length) return;
      const ok = await send(toSend.turns, toSend.resetEpoch);
      if (ok) {
        await writePendingInterview(owner, [], resetEpoch);
      } else {
        await writePendingInterview(owner, toSend.turns, toSend.resetEpoch);
      }
    } catch {
      // Swallow — interview retry must never affect the driver's experience
    }
  };
  _interviewChain = _interviewChain.then(run, run);
  return _interviewChain;
}

// ── Serialization: every flush runs strictly after the previous one ─────────
let _chain: Promise<void> = Promise.resolve();

/**
 * Flush the pending queue plus (optionally) a new trip's turns.
 *
 * Trips are sent oldest-first so the companion's rolling memory stays
 * chronological; if a trip fails, later trips are not sent out of order —
 * they are re-cached (bounded) for the next retry.
 *
 * Calls are serialized: a call made while another flush is in flight waits
 * for it to finish, then re-reads storage, so no queued trip is ever lost to
 * a stale overwrite.
 *
 * @param owner user id the turns belong to
 * @param turns the new trip's turns ([] for a pure retry)
 * @param send  transport — must resolve true only on a 2xx server ack
 */
export function flushMemoryQueue(
  owner: string,
  turns: CompanionTurn[],
  send: (turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>,
): Promise<void>;
export function flushMemoryQueue(
  owner: string,
  turns: CompanionTurn[],
  resetEpoch: number,
  send: (turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>,
): Promise<void>;
export function flushMemoryQueue(
  owner: string,
  turns: CompanionTurn[],
  resetEpochOrSend:
    | number
    | ((turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>),
  maybeSend?: (turns: CompanionTurn[], resetEpoch: number) => Promise<boolean>,
): Promise<void> {
  const resetEpoch = typeof resetEpochOrSend === 'number'
    ? resetEpochOrSend
    : 0;
  const send = typeof resetEpochOrSend === 'function'
    ? resetEpochOrSend
    : maybeSend!;
  const run = async (): Promise<void> => {
    try {
      const pending = await readPendingTrips(owner);
      const queue = turns.length
        ? [...pending, { turns, resetEpoch }]
        : pending;
      if (!queue.length) return;
      const stillFailed: CompanionMemoryBatch[] = [];
      for (const trip of queue) {
        if (stillFailed.length > 0) {
          // An earlier trip failed — keep chronological order, re-cache.
          stillFailed.push(trip);
          continue;
        }
        const ok = await send(trip.turns, trip.resetEpoch);
        if (!ok) stillFailed.push(trip);
      }
      await writePendingTrips(owner, stillFailed);
    } catch {
      // Swallow — memory update must never affect the driver's experience
    }
  };
  _chain = _chain.then(run, run);
  return _chain;
}

/**
 * Remove every locally queued memory update after all in-flight sends finish.
 *
 * The server reset alone is not enough: an offline trip or interview cached on
 * this device could otherwise be retried later and recreate facts the driver
 * explicitly asked the companion to forget.
 */
export function clearPendingMemoryQueues(): Promise<void> {
  const clearTrips = async (): Promise<void> => {
    await _storage.removeItem(PENDING_MEMORY_KEY);
  };
  const clearInterview = async (): Promise<void> => {
    await _storage.removeItem(PENDING_INTERVIEW_KEY);
  };

  _chain = _chain.then(clearTrips, clearTrips);
  _interviewChain = _interviewChain.then(clearInterview, clearInterview);

  return Promise.all([_chain, _interviewChain]).then(() => undefined);
}
