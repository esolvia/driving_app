/**
 * Tests confirming the app stays signed in when the phone has no signal
 * at startup, and that a 401 response still correctly clears the token.
 *
 * AuthContext.tsx startup path (simplified):
 *   1. Read stored token from SecureStore / localStorage.
 *   2. If no token → isSignedIn = false (go to sign-in screen).
 *   3. Decode JWT payload; if expired → delete token → isSignedIn = false.
 *   4. Fetch /api/users/me with the token:
 *        • 200 ok  → setUser(server data), keep token → isSignedIn = true (/map)
 *        • 401/403 → deleteItem(token) → isSignedIn = false (go to sign-in)
 *        • network throw OR other non-401 status →
 *            keep token, setUser from JWT payload → isSignedIn = true (/map)
 *
 * Two test layers:
 *   A. Source-level wiring — reads AuthContext.tsx and asserts the exact
 *      defensive patterns are present in the source.
 *   B. Pure-logic mirror — re-implements the startup decision as a plain
 *      async function so we can exercise all branches without React.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dir, '../context/AuthContext.tsx'), 'utf8');

// ── A. Source-level wiring ────────────────────────────────────────────────────

test('AuthContext keeps the token on a network-level fetch error (catch block sets token)', () => {
  // The outer catch around fetch must call setToken(storedToken), not
  // storage.deleteItem, so the user stays logged in with no signal.
  const catchIdx = src.indexOf('// Network unreachable');
  assert.ok(catchIdx !== -1, '"// Network unreachable" comment not found in AuthContext.tsx');

  const afterCatch = src.slice(catchIdx, catchIdx + 300);
  assert.ok(
    afterCatch.includes('setToken(storedToken)'),
    'catch block must call setToken(storedToken) — token must not be deleted on network failure',
  );
  assert.ok(
    !afterCatch.includes('deleteItem'),
    'catch block must NOT call storage.deleteItem — token must be preserved when offline',
  );
});

test('AuthContext populates user from JWT payload on a network error', () => {
  const catchIdx = src.indexOf('// Network unreachable');
  assert.ok(catchIdx !== -1, '"// Network unreachable" comment not found in AuthContext.tsx');

  // Widen the window to 500 chars so the full setUser({ ... }) call is captured
  // even when the "// Network unreachable" comment itself is long.
  const afterCatch = src.slice(catchIdx, catchIdx + 500);
  assert.ok(
    afterCatch.includes('payload.userId'),
    'catch block must read payload.userId to set the user id from the JWT',
  );
  assert.ok(
    afterCatch.includes('payload.name'),
    'catch block must read payload.name to set the user name from the JWT',
  );
  assert.ok(
    afterCatch.includes('payload.phone'),
    'catch block must read payload.phone to set the user phone from the JWT',
  );
  assert.ok(
    afterCatch.includes('isFoundingMember: payload.isFoundingMember ?? false'),
    'catch block must retain the founding-member claim from the JWT while offline',
  );
});

test('AuthContext defaults a missing JWT founding claim and maps the server founding field', () => {
  const offlineIdx = src.indexOf('// Network unreachable');
  assert.ok(offlineIdx !== -1, 'offline fallback must exist');
  assert.ok(
    src.slice(offlineIdx, offlineIdx + 500).includes(
      'isFoundingMember: payload.isFoundingMember ?? false',
    ),
    'offline JWT hydration must safely default a legacy token without the founding claim',
  );

  const successIdx = src.indexOf('if (resp.ok)');
  assert.ok(successIdx !== -1, 'successful /api/users/me branch must exist');
  assert.ok(
    src.slice(successIdx, successIdx + 1_200).includes(
      'isFoundingMember: data.is_founding_member ?? false',
    ),
    'successful /api/users/me responses must map the founding field into the app user',
  );
});

test('AuthContext keeps the token on a non-401 server error (else branch sets token)', () => {
  // The else branch (5xx / unexpected status) must also call setToken(storedToken)
  // and populate user from the JWT payload rather than deleting the token.
  const serverErrIdx = src.indexOf('// Server error (5xx) or unexpected status');
  assert.ok(
    serverErrIdx !== -1,
    '"// Server error (5xx) or unexpected status" comment not found in AuthContext.tsx',
  );

  const elseBranch = src.slice(serverErrIdx, serverErrIdx + 300);
  assert.ok(
    elseBranch.includes('setToken(storedToken)'),
    'server-error else branch must call setToken(storedToken)',
  );
  assert.ok(
    !elseBranch.includes('deleteItem'),
    'server-error else branch must NOT call storage.deleteItem',
  );
});

test('AuthContext deletes the token on a 401 response', () => {
  // The 401/403 branch must call storage.deleteItem to clear the revoked token.
  const unauthorizedIdx = src.indexOf('resp.status === 401');
  assert.ok(unauthorizedIdx !== -1, '"resp.status === 401" check not found in AuthContext.tsx');

  // Grab the surrounding ~200 chars that form the 401/403 if block
  const block = src.slice(unauthorizedIdx, unauthorizedIdx + 200);
  assert.ok(
    block.includes('deleteItem'),
    '401/403 branch must call storage.deleteItem to clear the invalid token',
  );
  assert.ok(
    !block.includes('setToken(storedToken)'),
    '401/403 branch must NOT call setToken — the token is invalid',
  );
});

test('AuthContext deletes the token when the JWT is expired', () => {
  const expiredIdx = src.indexOf('// Token is definitively expired');
  assert.ok(expiredIdx !== -1, '"// Token is definitively expired" comment not found in AuthContext.tsx');

  const expiredBlock = src.slice(expiredIdx, expiredIdx + 150);
  assert.ok(
    expiredBlock.includes('deleteItem'),
    'expired-token branch must call storage.deleteItem',
  );
});

test('AuthContext decodes the JWT payload before the fetch so it is available in both offline branches', () => {
  // payload must be decoded BEFORE the fetch call so the catch block and the
  // else block can both reference it without another decode.
  const payloadDecodeIdx = src.indexOf('const payload = JSON.parse');
  assert.ok(payloadDecodeIdx !== -1, '"const payload = JSON.parse" not found in AuthContext.tsx');

  const fetchIdx = src.indexOf("await fetch(`${apiBase}/api/users/me`");
  assert.ok(fetchIdx !== -1, 'fetch call to /api/users/me not found in AuthContext.tsx');

  assert.ok(
    payloadDecodeIdx < fetchIdx,
    'JWT payload must be decoded before the fetch so offline branches can use it',
  );
});

test('AuthContext signIn persists the supplied token before updating auth state', () => {
  const signInIdx = src.indexOf('const signIn = useCallback');
  assert.ok(signInIdx !== -1, 'signIn callback not found in AuthContext.tsx');

  const signInBlock = src.slice(signInIdx, signInIdx + 220);
  assert.ok(
    signInBlock.includes('await storage.setItem(STORAGE_KEY, newToken)'),
    'signIn must persist the token so a later offline app restart can restore the account',
  );
});

test('AuthContext updateUser persists a replacement profile token before updating auth state', () => {
  const updateUserIdx = src.indexOf('const updateUser = useCallback');
  assert.ok(updateUserIdx !== -1, 'updateUser callback not found in AuthContext.tsx');

  const updateUserBlock = src.slice(updateUserIdx, updateUserIdx + 500);
  assert.ok(
    updateUserBlock.includes('await storage.setItem(STORAGE_KEY, newToken)'),
    'updateUser must save the fresh profile token so offline startup decodes the updated name',
  );
  assert.ok(
    updateUserBlock.includes('setToken(newToken)'),
    'updateUser must also replace the in-memory token with the fresh profile token',
  );
  assert.ok(
    updateUserBlock.includes('setUser(prev => (prev ? { ...prev, ...patch } : prev))'),
    'updateUser must merge the profile patch into the in-memory user',
  );
});

test('AuthContext clears malformed stored tokens in the startup outer catch', () => {
  const corruptCatchIdx = src.indexOf('// Corrupt token in storage');
  assert.ok(corruptCatchIdx !== -1, '"// Corrupt token in storage" comment not found in AuthContext.tsx');

  const corruptCatchBlock = src.slice(corruptCatchIdx, corruptCatchIdx + 180);
  assert.ok(
    corruptCatchBlock.includes('await storage.deleteItem(STORAGE_KEY).catch(() => {})'),
    'the corrupt-token catch must best-effort delete the unreadable stored token',
  );
  assert.ok(
    corruptCatchBlock.includes('setIsLoaded(true)'),
    'startup must still finish loading after a malformed stored token',
  );
});

test('AuthContext cancels startup commits when the provider is torn down', () => {
  assert.ok(
    src.includes('let cancelled = false'),
    'startup effect must track whether its provider was torn down',
  );
  assert.ok(
    src.includes('if (!cancelled) {\n                  setToken(storedToken);'),
    'startup auth commits must be guarded before setToken and setUser',
  );
  assert.ok(
    src.includes('return () => {\n      cancelled = true;'),
    'startup effect must mark itself cancelled during cleanup',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────
//
// Mirrors the startup useEffect from AuthContext.tsx as a plain async function.
// All external dependencies (storage, fetch, Date.now) are injected so we can
// control them precisely in tests.

interface RRUser {
  id: number;
  name: string;
  phone: string;
  isFoundingMember?: boolean;
}

interface StartupResult {
  /** Final token in state (null means not signed in) */
  token: string | null;
  /** Final user in state */
  user: RRUser | null;
  /** True when the token was deleted from storage during startup */
  tokenDeleted: boolean;
}

interface StartupDeps {
  /** Returns the stored token or null */
  getStoredToken: () => Promise<string | null>;
  /** Called when the token must be removed from storage */
  deleteToken: () => Promise<void>;
  /** Decodes a JWT payload — injected so tests can supply arbitrary claims */
  decodePayload: (token: string) => {
    exp: number;
    userId: number;
    name?: string;
    phone?: string;
    isFoundingMember?: boolean;
  };
  /** Injects the fetch implementation */
  fetchMe: (token: string) => Promise<{
    status: number;
    ok: boolean;
    json: () => Promise<Omit<RRUser, 'isFoundingMember'> & { is_founding_member?: boolean }>;
  }>;
  /** Injected "now" so we can control token expiry */
  nowMs: () => number;
}

/**
 * Pure mirror of the AuthContext startup useEffect.
 * Returns the resulting auth state without touching React.
 */
async function runStartup(deps: StartupDeps): Promise<StartupResult> {
  let token: string | null = null;
  let user: RRUser | null = null;
  let tokenDeleted = false;

  try {
    const storedToken = await deps.getStoredToken();
    if (storedToken) {
      const payload = deps.decodePayload(storedToken);

      if (payload.exp * 1000 <= deps.nowMs()) {
        // Expired — clear and stay signed out
        await deps.deleteToken();
        tokenDeleted = true;
      } else {
        // Not expired — try to refresh from server
        try {
          const resp = await deps.fetchMe(storedToken);
          if (resp.ok) {
            const data = await resp.json();
            token = storedToken;
            user = {
              id: data.id,
              name: data.name,
              phone: data.phone,
              isFoundingMember: data.is_founding_member ?? false,
            };
          } else if (resp.status === 401 || resp.status === 403) {
            // Server rejected — clear the token
            await deps.deleteToken();
            tokenDeleted = true;
          } else {
            // Server error / unexpected status — stay logged in via JWT payload
            token = storedToken;
            user = {
              id: payload.userId,
              name: payload.name ?? 'Rager',
              phone: payload.phone ?? '',
              isFoundingMember: payload.isFoundingMember ?? false,
            };
          }
        } catch {
          // Network unreachable — stay logged in via JWT payload
          token = storedToken;
          user = {
            id: payload.userId,
            name: payload.name ?? 'Rager',
            phone: payload.phone ?? '',
            isFoundingMember: payload.isFoundingMember ?? false,
          };
        }
      }
    }
  } catch {
    // Corrupt token — clear it
    await deps.deleteToken().catch(() => {});
    tokenDeleted = true;
  }

  return { token, user, tokenDeleted };
}

/**
 * Mirrors the effect's guarded auth-state commit. This lets a deferred network
 * response resolve after the cleanup function has run.
 */
async function runGuardedStartupCommit(
  fetchMe: () => Promise<RRUser>,
  setToken: (token: string) => void,
  setUser: (user: RRUser) => void,
) {
  let cancelled = false;
  const cleanup = () => { cancelled = true; };
  const setAuthenticatedUser = (token: string, user: RRUser) => {
    if (cancelled) return;
    setToken(token);
    setUser(user);
  };

  const startup = (async () => {
    let user: RRUser;
    try {
      user = await fetchMe();
    } catch {
      user = {
        id: SAMPLE_PAYLOAD.userId,
        name: SAMPLE_PAYLOAD.name,
        phone: SAMPLE_PAYLOAD.phone,
        isFoundingMember: SAMPLE_PAYLOAD.isFoundingMember,
      };
    }
    setAuthenticatedUser(SAMPLE_TOKEN, user);
  })();

  return { cleanup, startup };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Produces a minimal, valid-looking JWT string with a custom payload. */
const STORAGE_KEY = 'rr_auth_token';

function makeToken(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `header.${encoded}.sig`;
}

function decodePayload(token: string) {
  const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

const FAR_FUTURE_EXP = Math.floor(Date.now() / 1000) + 3600; // 1 hour from now
const FAR_PAST_EXP   = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago

const SAMPLE_PAYLOAD = {
  exp: FAR_FUTURE_EXP,
  userId: 42,
  name: 'Road Rager',
  phone: '+15551234567',
  isFoundingMember: false,
};

const SAMPLE_TOKEN = makeToken(SAMPLE_PAYLOAD);

const SERVER_USER = {
  id: 42,
  name: 'Road Rager (server)',
  phone: '+15551234567',
  is_founding_member: false,
};

function neverDeleteToken() {
  return Promise.reject(new Error('deleteToken must not be called in this scenario'));
}

// ── B0. Startup teardown → stale response cannot update auth state ────────────

test('startup: teardown during a deferred response does not commit stale token or user', async () => {
  let resolveFetch!: (user: RRUser) => void;
  const deferredFetch = new Promise<RRUser>(resolve => { resolveFetch = resolve; });
  const tokenCalls: string[] = [];
  const userCalls: RRUser[] = [];

  const { cleanup, startup } = await runGuardedStartupCommit(
    () => deferredFetch,
    token => tokenCalls.push(token),
    user => userCalls.push(user),
  );

  cleanup();
  resolveFetch(SERVER_USER);
  await startup;

  assert.deepEqual(tokenCalls, [], 'a stale startup response must not call setToken');
  assert.deepEqual(userCalls, [], 'a stale startup response must not call setUser');
});

test('startup: teardown during a deferred network failure does not commit stale offline fallback data', async () => {
  let rejectFetch!: (error: Error) => void;
  const deferredFetch = new Promise<RRUser>((_resolve, reject) => { rejectFetch = reject; });
  const tokenCalls: string[] = [];
  const userCalls: RRUser[] = [];

  const { cleanup, startup } = await runGuardedStartupCommit(
    () => deferredFetch,
    token => tokenCalls.push(token),
    user => userCalls.push(user),
  );

  cleanup();
  rejectFetch(new TypeError('Network request failed'));
  await startup;

  assert.deepEqual(tokenCalls, [], 'a stale offline fallback must not call setToken');
  assert.deepEqual(userCalls, [], 'a stale offline fallback must not call setUser');
});

// ── B1. No stored token → not signed in ──────────────────────────────────────

test('startup: no stored token → token and user remain null (not signed in)', async () => {
  const result = await runStartup({
    getStoredToken: async () => null,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new Error('should not be called'); },
    nowMs: Date.now,
  });

  assert.strictEqual(result.token, null, 'token must be null when no stored token');
  assert.strictEqual(result.user,  null, 'user must be null when no stored token');
  assert.strictEqual(result.tokenDeleted, false, 'deleteToken must not be called when there is nothing to delete');
});

// ── B2. Network failure → stay signed in with JWT payload data ───────────────

test('startup: network error → token is NOT deleted', async () => {
  let deleted = false;
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: async () => { deleted = true; },
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(deleted, false, 'deleteToken must NOT be called when the network is unreachable');
  assert.strictEqual(result.tokenDeleted, false, 'tokenDeleted flag must be false');
  assert.notStrictEqual(result.token, null, 'token must be kept in state after a network error');
});

test('startup: network error → token in state equals the stored token', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(result.token, SAMPLE_TOKEN, 'token in state must equal the original stored token');
});

test('startup: network error → user id is populated from JWT payload', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.ok(result.user !== null, 'user must not be null after a network error');
  assert.strictEqual(result.user!.id, SAMPLE_PAYLOAD.userId, 'user.id must come from JWT payload.userId');
});

test('startup: network error → user name is populated from JWT payload', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.ok(result.user !== null, 'user must not be null after a network error');
  assert.strictEqual(result.user!.name, SAMPLE_PAYLOAD.name, 'user.name must come from JWT payload.name');
});

test('startup: network error → user phone is populated from JWT payload', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.ok(result.user !== null, 'user must not be null after a network error');
  assert.strictEqual(result.user!.phone, SAMPLE_PAYLOAD.phone, 'user.phone must come from JWT payload.phone');
});

test('startup: network error → founding-member badge status is populated from JWT payload', async () => {
  const foundingPayload = {
    ...SAMPLE_PAYLOAD,
    isFoundingMember: true,
  };
  const foundingToken = makeToken(foundingPayload);

  const result = await runStartup({
    getStoredToken: async () => foundingToken,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.ok(result.user !== null, 'user must not be null after a network error');
  assert.strictEqual(
    result.user!.isFoundingMember,
    true,
    'offline startup must preserve isFoundingMember: true from the JWT payload',
  );
});

test('startup: network error → isSignedIn would be true (token is non-null)', async () => {
  // The AuthProvider computes isSignedIn as !!token.  A non-null token means
  // the router would send the user to /map rather than /(auth)/sign-in.
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  const isSignedIn = result.token !== null;
  assert.strictEqual(isSignedIn, true, 'isSignedIn must be true after a network failure — app should route to /map');
});

// ── B2a. Sign-in → restart offline round trip ──────────────────────────────────

test('sign-in then offline restart preserves the complete signed-in identity', async () => {
  const signedInUser: RRUser = {
    id: 908,
    name: 'Alex Driver',
    phone: '+15559876543',
    isFoundingMember: false,
  };
  const signedInToken = makeToken({
    exp: FAR_FUTURE_EXP,
    userId: signedInUser.id,
    name: signedInUser.name,
    phone: signedInUser.phone,
    isFoundingMember: signedInUser.isFoundingMember,
  });

  // This is the storage boundary crossed by AuthContext.signIn(): it writes the
  // received JWT, then a fresh provider instance reads that same stored token.
  let persistedToken: string | null = null;
  async function signIn(token: string, _user: RRUser) {
    persistedToken = token;
  }

  await signIn(signedInToken, signedInUser);
  assert.strictEqual(persistedToken, signedInToken, 'signIn must save the exact JWT for the next app launch');

  const restarted = await runStartup({
    getStoredToken: async () => persistedToken,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(restarted.token, signedInToken, 'restart must retain the token saved during sign-in');
  assert.deepEqual(
    restarted.user,
    signedInUser,
    'offline restart must restore exactly the id, name, and phone supplied at sign-in',
  );
  assert.strictEqual(restarted.tokenDeleted, false, 'offline restart must not delete a valid saved token');
});

// ── B2b. Profile rename → restart offline round trip ───────────────────────────

test('profile update saves its fresh token so an offline relaunch restores the updated name', async () => {
  const currentUser: RRUser = {
    id: 908,
    name: 'Alex Driver',
    phone: '+15559876543',
    isFoundingMember: false,
  };
  const postProfile = async () => ({
    ok: true,
    json: async () => ({
      ...currentUser,
      name: 'Alex Navigator',
      token: makeToken({
        exp: FAR_FUTURE_EXP,
        userId: currentUser.id,
        name: 'Alex Navigator',
        phone: currentUser.phone,
      }),
    }),
  });
  const successfulProfileResponse = await postProfile();
  assert.strictEqual(successfulProfileResponse.ok, true, 'the simulated profile request must succeed');
  const profileResponse = await successfulProfileResponse.json();

  // Mirrors AuthContext.updateUser(): a successful profile response provides a
  // replacement JWT, which must cross the same storage boundary as sign-in.
  let inMemoryUser = currentUser;
  const storedItems = new Map<string, string>([
    [STORAGE_KEY, makeToken({
      exp: FAR_FUTURE_EXP,
      userId: currentUser.id,
      name: currentUser.name,
      phone: currentUser.phone,
    })],
  ]);
  const testStorage = {
    async getItem(key: string) {
      return storedItems.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      storedItems.set(key, value);
    },
  };
  async function updateUser(patch: Partial<RRUser>, newToken?: string) {
    if (newToken) await testStorage.setItem(STORAGE_KEY, newToken);
    inMemoryUser = { ...inMemoryUser, ...patch };
  }

  await updateUser({ name: profileResponse.name }, profileResponse.token);
  const persistedToken = await testStorage.getItem(STORAGE_KEY);

  assert.strictEqual(
    inMemoryUser.name,
    profileResponse.name,
    'updateUser must immediately update the in-memory user name',
  );
  assert.strictEqual(
    decodePayload(persistedToken!).name,
    profileResponse.name,
    'reading storage after updateUser must return a JWT with the updated name',
  );

  const relaunched = await runStartup({
    getStoredToken: async () => persistedToken,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(
    relaunched.user?.name,
    profileResponse.name,
    'offline relaunch must decode the updated name from the replacement JWT',
  );
});

// ── B3. JWT payload name / phone fallbacks ────────────────────────────────────

test('startup: network error with missing name in payload → name falls back to "Rager"', async () => {
  const payload = { exp: FAR_FUTURE_EXP, userId: 7, phone: '+15550000000' }; // no name field
  const token = makeToken(payload);

  const result = await runStartup({
    getStoredToken: async () => token,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(result.user?.name, 'Rager', 'name must fall back to "Rager" when missing from payload');
});

test('startup: network error with missing phone in payload → phone falls back to empty string', async () => {
  const payload = { exp: FAR_FUTURE_EXP, userId: 7, name: 'Rager' }; // no phone field
  const token = makeToken(payload);

  const result = await runStartup({
    getStoredToken: async () => token,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(result.user?.phone, '', 'phone must fall back to "" when missing from payload');
});

// ── B3a. Founding badge claim survives force-close / offline relaunch ─────────

test('startup: legacy JWT without isFoundingMember defaults the offline badge to false', async () => {
  const legacyToken = makeToken({
    exp: FAR_FUTURE_EXP,
    userId: 71,
    name: 'Legacy Driver',
    phone: '+15550000071',
  });

  const result = await runStartup({
    getStoredToken: async () => legacyToken,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(
    result.user?.isFoundingMember,
    false,
    'an older JWT without the founding claim must hydrate safely with no badge',
  );
});

test('startup: JWT with isFoundingMember true restores the founding badge offline', async () => {
  const foundingToken = makeToken({
    exp: FAR_FUTURE_EXP,
    userId: 72,
    name: 'Founding Driver',
    phone: '+15550000072',
    isFoundingMember: true,
  });

  const result = await runStartup({
    getStoredToken: async () => foundingToken,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => { throw new TypeError('Network request failed'); },
    nowMs: Date.now,
  });

  assert.strictEqual(
    result.user?.isFoundingMember,
    true,
    'a force-close followed by an offline reopen must restore the founding badge from the JWT',
  );
});

test('startup: successful /api/users/me founding field overrides the cached JWT claim', async () => {
  const staleJwtToken = makeToken({
    exp: FAR_FUTURE_EXP,
    userId: 73,
    name: 'Founding Driver',
    phone: '+15550000073',
    isFoundingMember: false,
  });

  const result = await runStartup({
    getStoredToken: async () => staleJwtToken,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => ({
      status: 200,
      ok: true,
      json: async () => ({
        id: 73,
        name: 'Founding Driver',
        phone: '+15550000073',
        is_founding_member: true,
      }),
    }),
    nowMs: Date.now,
  });

  assert.strictEqual(
    result.user?.isFoundingMember,
    true,
    'fresh server profile data must take precedence over a stale cached JWT claim',
  );
});

// ── B4. 401 response → token deleted, not signed in ──────────────────────────

test('startup: 401 response → token is deleted from storage', async () => {
  let deleted = false;
  await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: async () => { deleted = true; },
    decodePayload,
    fetchMe: async () => ({ status: 401, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  assert.strictEqual(deleted, true, 'deleteToken must be called when the server returns 401');
});

test('startup: 401 response → token in state is null (not signed in)', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: async () => {},
    decodePayload,
    fetchMe: async () => ({ status: 401, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  assert.strictEqual(result.token, null, 'token must be null after a 401 — user must re-authenticate');
});

test('startup: 401 response → user in state is null', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: async () => {},
    decodePayload,
    fetchMe: async () => ({ status: 401, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  assert.strictEqual(result.user, null, 'user must be null after a 401 response');
});

test('startup: 401 response → isSignedIn would be false (routes to sign-in screen)', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: async () => {},
    decodePayload,
    fetchMe: async () => ({ status: 401, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  const isSignedIn = result.token !== null;
  assert.strictEqual(isSignedIn, false, 'isSignedIn must be false after a 401 — app should route to /(auth)/sign-in');
});

test('startup: 403 response → token is also deleted (treated same as 401)', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: async () => {},
    decodePayload,
    fetchMe: async () => ({ status: 403, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  assert.strictEqual(result.token, null, 'token must be null after a 403 — forbidden is treated as unauthorized');
  assert.strictEqual(result.tokenDeleted, true, 'tokenDeleted must be true after a 403');
});

// ── B5. 200 OK response → signed in with server data ─────────────────────────

test('startup: 200 ok response → token kept, user populated from server', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => ({
      status: 200,
      ok: true,
      json: async () => SERVER_USER,
    }),
    nowMs: Date.now,
  });

  assert.strictEqual(result.token, SAMPLE_TOKEN, 'token must be kept on 200 ok');
  assert.deepEqual(
    result.user,
    {
      id: SERVER_USER.id,
      name: SERVER_USER.name,
      phone: SERVER_USER.phone,
      isFoundingMember: SERVER_USER.is_founding_member,
    },
    'user must be populated from the server response on 200 ok',
  );
});

// ── B6. Expired JWT → token deleted, not signed in ────────────────────────────

test('startup: expired JWT → token is deleted before any fetch', async () => {
  const expiredPayload = { exp: FAR_PAST_EXP, userId: 1, name: 'Rager', phone: '' };
  const expiredToken   = makeToken(expiredPayload);
  let fetchCalled = false;

  const result = await runStartup({
    getStoredToken: async () => expiredToken,
    deleteToken: async () => {},
    decodePayload,
    fetchMe: async () => { fetchCalled = true; return { status: 200, ok: true, json: async () => SERVER_USER }; },
    nowMs: Date.now,
  });

  assert.strictEqual(result.tokenDeleted, true, 'tokenDeleted must be true for an expired JWT');
  assert.strictEqual(result.token, null, 'token must be null for an expired JWT');
  assert.strictEqual(fetchCalled, false, 'fetch must NOT be called when the JWT is already expired locally');
});

// ── B7. 5xx server error → stay signed in via JWT payload ────────────────────

test('startup: 500 server error → token kept, user from JWT payload', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => ({ status: 500, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  assert.strictEqual(result.token, SAMPLE_TOKEN, 'token must be kept after a 500 server error');
  assert.ok(result.user !== null, 'user must not be null after a 500 server error');
  assert.strictEqual(result.user!.id, SAMPLE_PAYLOAD.userId, 'user.id must come from JWT payload on 500');
  assert.strictEqual(result.user!.name, SAMPLE_PAYLOAD.name, 'user.name must come from JWT payload on 500');
});

test('startup: 502 gateway error → isSignedIn would be true (routes to /map not sign-in)', async () => {
  const result = await runStartup({
    getStoredToken: async () => SAMPLE_TOKEN,
    deleteToken: neverDeleteToken,
    decodePayload,
    fetchMe: async () => ({ status: 502, ok: false, json: async () => SERVER_USER }),
    nowMs: Date.now,
  });

  const isSignedIn = result.token !== null;
  assert.strictEqual(isSignedIn, true, 'isSignedIn must be true after a 502 — app should route to /map');
});

// ── B8. Corrupt/truncated JWT → clear token, stay signed out ──────────────────

for (const [label, malformedToken] of [
  ['corrupt base64 payload', 'header.%%%not-base64%%%.sig'],
  ['truncated JWT', 'header.eyJleHAiOjE3'],
] as const) {
  test(`startup: ${label} → clears storage without leaking an exception`, async () => {
    let deleted = false;
    let fetchCalled = false;

    const result = await runStartup({
      getStoredToken: async () => malformedToken,
      deleteToken: async () => { deleted = true; },
      decodePayload,
      fetchMe: async () => {
        fetchCalled = true;
        return { status: 200, ok: true, json: async () => SERVER_USER };
      },
      nowMs: Date.now,
    });

    assert.strictEqual(deleted, true, 'deleteToken must be called for an unreadable stored token');
    assert.strictEqual(result.tokenDeleted, true, 'tokenDeleted must report that the corrupt token was cleared');
    assert.strictEqual(result.token, null, 'a corrupt token must not leave the app signed in');
    assert.strictEqual(result.user, null, 'a corrupt token must not leave stale user state behind');
    assert.strictEqual(fetchCalled, false, 'fetch must not run when JWT decoding fails');
  });
}
