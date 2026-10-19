/**
 * Tests for PATCH /api/users/profile — nickname round-trip safety.
 *
 * Confirms that the server-side handler:
 *   1. Preserves a stored nickname when the client omits the field entirely
 *      (the defensive path after the client-side diff fix).
 *   2. Still clears a nickname when the user intentionally sends an empty string
 *      (intentional-clear UX must remain possible).
 *   3. Updates a nickname when the user sends a new non-empty value.
 *   4. Preserves a nickname when the client echoes back the same value it seeded
 *      (the common round-trip: modal opens → user edits last name → saves without
 *       touching nickname → sends nickname:'SpeedRacer' → DB keeps 'SpeedRacer').
 *
 * The Postgres pool and the OpenAI client are replaced with lightweight mocks so
 * the suite runs fully offline without any credentials.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";

const TEST_SECRETS = vi.hoisted(() => {
  process.env.SESSION_SECRET ??= "test-secret-at-least-32-chars-long";
  process.env.ACCOUNT_TOMBSTONE_HMAC_KEY ??= "test-tombstone-key-that-is-independent";
  return {
    tombstone: process.env.ACCOUNT_TOMBSTONE_HMAC_KEY,
  };
});

// ── pg mock ────────────────────────────────────────────────────────────────────
// Use an object wrapper rather than a plain `let` so the FakePool closure can
// read the handler even during the hoisted vi.mock factory execution (avoiding
// the TDZ crash that occurs when users.ts fires ensureColumns at module load).
type QueryHandler = (text: string, values?: unknown[]) => { rows: unknown[] };
const pg$ = {
  handler: ((_text: string, _values?: unknown[]) => ({ rows: [] })) as QueryHandler,
  authUserExists: true,
};

vi.mock("pg", () => {
  class FakePool {
    async query(text: string, values?: unknown[]) {
      if (text.includes("SELECT 1 FROM rr_users WHERE id = $1")) {
        return { rows: pg$.authUserExists ? [{ "?column?": 1 }] : [] };
      }
      return pg$.handler(text, values);
    }
    async connect() {
      return {
        query: (text: string, values?: unknown[]) => pg$.handler(text, values),
        release() {},
      };
    }
    async end() {}
  }
  return { Pool: FakePool };
});

// ── openai mock ────────────────────────────────────────────────────────────────
// users.ts imports openai only for the /enemies/:id/insult route, which is not
// exercised here. A minimal stub satisfies the import without error.
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: {
      completions: {
        create: async () => ({ choices: [{ message: { content: "mock insult" } }] }),
      },
    },
  },
}));

// ── env + router import ────────────────────────────────────────────────────────
// users.ts captures `process.env.SESSION_SECRET` at module-load time into the
// module-level `JWT_SECRET` const.  Static ESM imports are hoisted above
// all top-level code, so the env var may already be set by the shell (Replit
// injects it as a secret).  We read it back via process.env in beforeAll so
// that the JWT we mint matches whatever the module actually captured.

import usersRouter from "./users.js";
import rageRouter from "./openai/rage.js";
import cameraReportsRouter from "./maps/cameraReports.js";
import clientCrashRouter from "./clientCrash.js";
import rejectDeletedAccount from "../middlewares/rejectDeletedAccount.js";

const TOMBSTONE_HMAC_KEY = process.env.ACCOUNT_TOMBSTONE_HMAC_KEY!;

// ── server setup ───────────────────────────────────────────────────────────────
let server: http.Server;
let base: string;
let authHeader: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", rejectDeletedAccount);
  app.use("/api", usersRouter);
  app.use("/api", rageRouter);
  app.use("/api", cameraReportsRouter);
  app.use("/api", clientCrashRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;

  // Pre-mint a valid JWT for userId=1 using the secret that was already in the
  // environment when users.ts loaded — not a hardcoded value, because the module
  // captures process.env.SESSION_SECRET at import time into JWT_SECRET.
  const runtimeSecret = process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long";
  const token = jwt.sign({ userId: 1 }, runtimeSecret, { expiresIn: "1h" });
  authHeader = `Bearer ${token}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  pg$.authUserExists = true;
  pg$.handler = () => ({ rows: [] });
});

// ── helpers ────────────────────────────────────────────────────────────────────

/**
 * Build the default pg mock used by most PATCH tests.
 *
 * @param currentNickname  The nickname currently stored in the DB for this user.
 *                         Returned by the SELECT that fetches existing values.
 * @param captureUpdate    Optional callback that receives the UPDATE params array
 *                         so individual tests can inspect what was written.
 */
function makeProfileDb(
  currentRow: {
    name?: string;
    first_name?: string | null;
    last_name?: string | null;
    nickname?: string | null;
    email?: string | null;
    country?: string | null;
    state?: string | null;
    age?: number | null;
    occupation?: string | null;
  },
  captureUpdate?: (values: unknown[]) => void,
): QueryHandler {
  const current = {
    name: "Rager",
    first_name: "Road",
    last_name: null,
    nickname: null,
    email: null,
    country: null,
    state: null,
    age: null,
    occupation: null,
    ...currentRow,
  };

  return (text, values) => {
    // Column migration DDL — always succeed silently
    if (text.includes("ALTER TABLE")) return { rows: [] };

    // SELECT to fetch current user values
    if (text.includes("SELECT") && text.includes("first_name")) {
      return { rows: [current] };
    }

    // UPDATE — build a plausible RETURNING row from the params the server sent
    if (text.includes("UPDATE") && text.includes("first_name")) {
      if (captureUpdate && values) captureUpdate(values);

      const [newFirstName, newLastName, newNickname, newCountry, newState, newAge, newOccupation, newName, newEmail] =
        values as unknown[];

      return {
        rows: [
          {
            id: 1,
            name: newName,
            first_name: newFirstName,
            last_name: newLastName,
            nickname: newNickname,
            email: newEmail,
            phone: null,
            country: newCountry,
            state: newState,
            age: newAge,
            occupation: newOccupation,
            is_founding_member: false,
            subscription_active: false,
          },
        ],
      };
    }

    return { rows: [] };
  };
}

async function patchProfile(body: Record<string, unknown>) {
  const r = await fetch(`${base}/users/profile`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: (await r.json()) as Record<string, unknown> };
}

async function postProfile(body: Record<string, unknown>) {
  const r = await fetch(`${base}/users/profile`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: (await r.json()) as Record<string, unknown> };
}

// ─────────────────────────────────────────────────────────────────────────────
// Legacy profile JWT refresh
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/users/profile — founding member JWT claim", () => {
  it.each([
    { isFoundingMember: true, label: "founding members" },
    { isFoundingMember: false, label: "non-founding members" },
  ])("preserves founding status for $label when re-issuing the token", async ({
    isFoundingMember,
  }) => {
    pg$.handler = (text) => {
      if (text.includes("UPDATE rr_users SET") && text.includes("username")) {
        return {
          rows: [{
            id: 1,
            name: "Renamed Driver",
            phone: "+15551234567",
            username: "renamed-driver",
            is_founding_member: isFoundingMember,
          }],
        };
      }
      return { rows: [] };
    };

    const { status, data } = await postProfile({ name: "Renamed Driver" });

    expect(status).toBe(200);
    expect(typeof data.token).toBe("string");
    const payload = jwt.verify(
      data.token as string,
      process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long",
    ) as jwt.JwtPayload;
    expect(payload.isFoundingMember).toBe(isFoundingMember);
  });
});

async function deleteCurrentUser() {
  const r = await fetch(`${base}/users/me`, {
    method: "DELETE",
    headers: { Authorization: authHeader },
  });
  return { status: r.status, data: (await r.json()) as Record<string, unknown> };
}

async function getCurrentUser() {
  const r = await fetch(`${base}/users/me`, {
    headers: { Authorization: authHeader },
  });
  return { status: r.status, data: (await r.json()) as Record<string, unknown> };
}

// ─────────────────────────────────────────────────────────────────────────────
// Nickname round-trip safety
// ─────────────────────────────────────────────────────────────────────────────

describe("PATCH /api/users/profile — nickname preservation", () => {
  it("preserves a stored nickname when the client omits the field entirely", async () => {
    // Simulates the post-fix client behaviour: client detected nickname was
    // unchanged so it did not include it in the request body.
    let writtenNickname: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ nickname: "SpeedRacer" }, (values) => {
      writtenNickname = values[2]; // $3 in the UPDATE is newNickname
    });

    const { status, data } = await patchProfile({ firstName: "Road", lastName: "Rager" });

    expect(status).toBe(200);
    // The UPDATE must write back the existing 'SpeedRacer', not null
    expect(writtenNickname).toBe("SpeedRacer");
    expect(data.nickname).toBe("SpeedRacer");
  });

  it("preserves a stored nickname when the client echoes back the same value it seeded", async () => {
    // Simulates the common round-trip: modal opens → user only edits last name
    // → nickname field stays pre-filled with 'SpeedRacer' → saved unchanged.
    let writtenNickname: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ nickname: "SpeedRacer" }, (values) => {
      writtenNickname = values[2];
    });

    const { status, data } = await patchProfile({
      firstName: "Road",
      lastName: "Rager",
      nickname: "SpeedRacer", // seeded value echoed back
    });

    expect(status).toBe(200);
    expect(writtenNickname).toBe("SpeedRacer");
    expect(data.nickname).toBe("SpeedRacer");
  });

  it("clears the nickname when the user intentionally sends an empty string", async () => {
    // The user opened the modal, deleted the nickname, and saved.  The client
    // sends nickname:'' because it changed from its seeded 'SpeedRacer' value.
    let writtenNickname: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ nickname: "SpeedRacer" }, (values) => {
      writtenNickname = values[2];
    });

    const { status, data } = await patchProfile({
      firstName: "Road",
      nickname: "",        // intentional clear
    });

    expect(status).toBe(200);
    expect(writtenNickname).toBeNull(); // '' → null in the DB
    expect(data.nickname).toBeNull();
  });

  it("updates the nickname when the user sends a new non-empty value", async () => {
    let writtenNickname: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ nickname: "SpeedRacer" }, (values) => {
      writtenNickname = values[2];
    });

    const { status, data } = await patchProfile({
      firstName: "Road",
      nickname: "KarenSlayer",
    });

    expect(status).toBe(200);
    expect(writtenNickname).toBe("KarenSlayer");
    expect(data.nickname).toBe("KarenSlayer");
  });

  it("sets a nickname for a user who had none", async () => {
    let writtenNickname: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ nickname: null }, (values) => {
      writtenNickname = values[2];
    });

    const { status, data } = await patchProfile({
      firstName: "Road",
      nickname: "NightRider",
    });

    expect(status).toBe(200);
    expect(writtenNickname).toBe("NightRider");
    expect(data.nickname).toBe("NightRider");
  });

  it("preserves a null nickname (no nickname set) when the field is omitted", async () => {
    // User never set a nickname; client omits it; DB should remain null.
    let writtenNickname: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ nickname: null }, (values) => {
      writtenNickname = values[2];
    });

    const { status } = await patchProfile({ firstName: "Road" });

    expect(status).toBe(200);
    expect(writtenNickname).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────────────────────

describe("PATCH /api/users/profile — validation", () => {
  it("returns 400 when firstName is an empty string", async () => {
    const { status, data } = await patchProfile({ firstName: "" });
    expect(status).toBe(400);
    expect(data.error).toMatch(/first name/i);
  });

  it("returns 400 when firstName is whitespace only", async () => {
    const { status, data } = await patchProfile({ firstName: "   " });
    expect(status).toBe(400);
    expect(data.error).toMatch(/first name/i);
  });

  it.each([
    "not-an-email",
    "a@",
    "@example.com",
    "first last@example.com",
  ])("returns 400 for malformed email %j", async (email) => {
    const { status, data } = await patchProfile({ email });
    expect(status).toBe(400);
    expect(data.error).toMatch(/valid email/i);
  });

  it("returns 401 without an auth token", async () => {
    const r = await fetch(`${base}/users/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ firstName: "Road" }),
    });
    expect(r.status).toBe(401);
  });

  it("returns 404 when the user row is not found in the DB", async () => {
    pg$.handler = (text) => {
      if (text.includes("ALTER TABLE")) return { rows: [] };
      // SELECT returns no rows → user not found
      return { rows: [] };
    };

    const { status } = await patchProfile({ firstName: "Road" });
    expect(status).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Contact details
// ─────────────────────────────────────────────────────────────────────────────

describe("PATCH /api/users/profile — email updates", () => {
  it("persists a valid email address and returns it to the driver", async () => {
    let writtenEmail: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ email: "before@example.com" }, (values) => {
      writtenEmail = values[8]; // $9 = newEmail
    });

    const { status, data } = await patchProfile({ email: "after@example.com" });

    expect(status).toBe(200);
    expect(writtenEmail).toBe("after@example.com");
    expect(data.email).toBe("after@example.com");
  });

  it("returns 409 with a clear message when another driver already has the email", async () => {
    pg$.handler = (text) => {
      if (text.includes("ALTER TABLE") || text.includes("CREATE UNIQUE INDEX")) {
        return { rows: [] };
      }
      if (text.includes("SELECT name, first_name")) {
        return {
          rows: [{
            name: "Road",
            first_name: "Road",
            last_name: null,
            nickname: null,
            email: "before@example.com",
            country: null,
            state: null,
            age: null,
            occupation: null,
          }],
        };
      }
      if (text.includes("UPDATE rr_users SET")) {
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
      }
      return { rows: [] };
    };

    const { status, data } = await patchProfile({ email: "already-used@example.com" });

    expect(status).toBe(409);
    expect(data).toEqual({ error: "Email already in use" });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Display name derivation (name column)
// ─────────────────────────────────────────────────────────────────────────────

describe("PATCH /api/users/profile — display name derivation", () => {
  it("sets display name to nickname when nickname is provided", async () => {
    let writtenName: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ name: "Road", nickname: null }, (values) => {
      writtenName = values[7]; // $8 = newName
    });

    const { status } = await patchProfile({ firstName: "Road", nickname: "ZoomZoom" });

    expect(status).toBe(200);
    expect(writtenName).toBe("ZoomZoom");
  });

  it("sets display name to firstName when no nickname is active", async () => {
    let writtenName: unknown = "NOT_SET";
    pg$.handler = makeProfileDb({ name: "Road", first_name: "Road", nickname: null }, (values) => {
      writtenName = values[7];
    });

    const { status } = await patchProfile({ firstName: "NewFirst" });

    expect(status).toBe(200);
    expect(writtenName).toBe("NewFirst");
  });

  it("falls back to the stored name when firstName is omitted and first_name is null in DB", async () => {
    // The server only 400s when firstName is EXPLICITLY sent as blank; omitting it
    // entirely keeps the existing DB value.  When first_name is also null in the DB,
    // newName falls back to the existing name column value.
    let writtenName: unknown = "NOT_SET";
    pg$.handler = makeProfileDb(
      { name: "ExistingName", first_name: null, nickname: null },
      (values) => { writtenName = values[7]; },
    );

    const { status } = await patchProfile({ lastName: "Updated" }); // firstName omitted
    expect(status).toBe(200);
    // name falls back to c.name since both newNickname and newFirstName are null
    expect(writtenName).toBe("ExistingName");
  });
});
// ─────────────────────────────────────────────────────────────────────────────
// Account deletion
// ─────────────────────────────────────────────────────────────────────────────

describe("DELETE /api/users/me — permanent account deletion", () => {
  it("preserves valid non-user operations JWTs through the app middleware stack", async () => {
    pg$.handler = () => ({ rows: [] });
    const runtimeSecret =
      process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long";
    const operationsToken = jwt.sign({ sub: "ops" }, runtimeSecret, {
      expiresIn: "1h",
    });
    const headers = { Authorization: `Bearer ${operationsToken}` };

    const crashes = await fetch(`${base}/client-crashes`, { headers });
    expect(crashes.status).toBe(200);

    const cameraExport = await fetch(
      `${base}/maps/cameras/reports/export`,
      { headers },
    );
    expect(cameraExport.status).toBe(200);
  });

  it("removes the user and all related rows, then denies the old token access", async () => {
    const db = {
      users: [{ id: 1, name: "Delete Me" }, { id: 2, name: "Keep Me" }],
      enemies: [
        { id: 10, user_id: 1, enemy_id: 2 },
        { id: 11, user_id: 2, enemy_id: 1 },
      ],
      insults: [
        { id: 20, sender_id: 1, recipient_id: 2 },
        { id: 21, sender_id: 2, recipient_id: 1 },
      ],
      trips: [
        { id: 30, user_id: 1 },
        { id: 31, user_id: 2 },
      ],
      pokes: [
        { id: 40, sender_id: 1, recipient_id: 2 },
        { id: 41, sender_id: 2, recipient_id: 1 },
      ],
      companionProfiles: [{ user_id: 1 }, { user_id: 2 }],
      companionMemories: [{ user_id: 1 }, { user_id: 2 }],
      quoteFriends: [{ id: 50, user_id: 1 }, { id: 51, user_id: 2 }],
    };

    pg$.handler = (text, values) => {
      if (
        text.includes("FROM pg_constraint con") &&
        text.includes("child_namespace")
      ) {
        return {
          rows: [
            {
              child_schema: "public",
              child_table: "rr_pokes",
              constraint_name: "rr_pokes_sender_id_fkey",
              delete_action: "c",
            },
          ],
        };
      }

      if (text.includes("WITH expected(table_name, column_name, required)")) {
        return {
          rows: [
            {
              table_name: "rr_enemies",
              column_name: "user_id",
              required: true,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_enemies",
              column_name: "enemy_id",
              required: true,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_insults",
              column_name: "sender_id",
              required: true,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_insults",
              column_name: "recipient_id",
              required: true,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_pokes",
              column_name: "sender_id",
              required: false,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_pokes",
              column_name: "recipient_id",
              required: false,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_companion_profile",
              column_name: "user_id",
              required: false,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_companion_memory",
              column_name: "user_id",
              required: false,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_quote_friends",
              column_name: "user_id",
              required: false,
              table_exists: true,
              has_delete_cascade: true,
            },
            {
              table_name: "rr_trips",
              column_name: "user_id",
              required: false,
              table_exists: true,
              has_delete_cascade: true,
            },
          ],
        };
      }

      if (text.includes("SELECT phone FROM rr_users")) {
        const userId = Number(values?.[0]);
        return {
          rows: db.users
            .filter((user) => user.id === userId)
            .map(() => ({ phone: "15550000000" })),
        };
      }

      if (text.includes("DELETE FROM rr_users")) {
        const userId = Number(values?.[0]);
        const userIndex = db.users.findIndex((user) => user.id === userId);
        if (userIndex === -1) return { rows: [] };

        db.users.splice(userIndex, 1);
        db.enemies = db.enemies.filter(
          (enemy) => enemy.user_id !== userId && enemy.enemy_id !== userId,
        );
        db.insults = db.insults.filter(
          (insult) => insult.sender_id !== userId && insult.recipient_id !== userId,
        );
        db.trips = db.trips.filter((trip) => trip.user_id !== userId);
        db.pokes = db.pokes.filter(
          (poke) => poke.sender_id !== userId && poke.recipient_id !== userId,
        );
        db.companionProfiles = db.companionProfiles.filter(
          (profile) => profile.user_id !== userId,
        );
        db.companionMemories = db.companionMemories.filter(
          (memory) => memory.user_id !== userId,
        );
        db.quoteFriends = db.quoteFriends.filter(
          (friend) => friend.user_id !== userId,
        );
        pg$.authUserExists = false;
        return { rows: [{ id: userId }] };
      }

      if (text.includes("SELECT * FROM rr_users")) {
        const userId = Number(values?.[0]);
        return { rows: db.users.filter((user) => user.id === userId) };
      }

      return { rows: [] };
    };

    const anonymousRageRequest = await fetch(`${base}/openai/rage/quips`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(anonymousRageRequest.status).toBe(400);

    const activeRageRequest = await fetch(`${base}/openai/rage/quips`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(activeRageRequest.status).toBe(400);

    const deletion = await deleteCurrentUser();
    expect(deletion.status).toBe(200);
    expect(deletion.data).toEqual({ deleted: true });

    expect(db.users.filter((user) => user.id === 1)).toEqual([]);
    expect(
      db.enemies.filter((enemy) => enemy.user_id === 1 || enemy.enemy_id === 1),
    ).toEqual([]);
    expect(
      db.insults.filter(
        (insult) => insult.sender_id === 1 || insult.recipient_id === 1,
      ),
    ).toEqual([]);
    expect(db.trips.filter((trip) => trip.user_id === 1)).toEqual([]);
    expect(
      db.pokes.filter((poke) => poke.sender_id === 1 || poke.recipient_id === 1),
    ).toEqual([]);
    expect(
      db.companionProfiles.filter((profile) => profile.user_id === 1),
    ).toEqual([]);
    expect(
      db.companionMemories.filter((memory) => memory.user_id === 1),
    ).toEqual([]);
    expect(db.quoteFriends.filter((friend) => friend.user_id === 1)).toEqual([]);

    // Rows owned only by another user must not be swept up by account deletion.
    expect(db.users).toContainEqual({ id: 2, name: "Keep Me" });
    expect(db.trips).toContainEqual({ id: 31, user_id: 2 });
    expect(db.companionProfiles).toContainEqual({ user_id: 2 });
    expect(db.companionMemories).toContainEqual({ user_id: 2 });
    expect(db.quoteFriends).toContainEqual({ id: 51, user_id: 2 });

    const subsequentAccess = await getCurrentUser();
    expect(subsequentAccess.status).toBe(401);
    expect(subsequentAccess.data).not.toEqual(
      expect.objectContaining({ id: 1, name: "Delete Me" }),
    );

    const staleRageRequest = await fetch(`${base}/openai/rage/quips`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(staleRageRequest.status).toBe(401);
  });

  it("refuses to delete the user when any discovered foreign key does not cascade", async () => {
    let deleteWasAttempted = false;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    pg$.handler = (text) => {
      if (
        text.includes("FROM pg_constraint con") &&
        text.includes("child_namespace")
      ) {
        return {
          rows: [
            {
              child_schema: "public",
              child_table: "rr_pokes",
              constraint_name: "rr_pokes_sender_id_fkey",
              delete_action: "a",
            },
          ],
        };
      }
      if (text.includes("DELETE FROM rr_users")) deleteWasAttempted = true;
      return { rows: [] };
    };

    try {
      const deletion = await deleteCurrentUser();
      expect(deletion.status).toBe(500);
      expect(deleteWasAttempted).toBe(false);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("refuses to delete the user when a known user-owned column has no foreign key", async () => {
    let deleteWasAttempted = false;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    pg$.handler = (text) => {
      if (
        text.includes("FROM pg_constraint con") &&
        text.includes("child_namespace")
      ) {
        return { rows: [] };
      }
      if (text.includes("WITH expected(table_name, column_name, required)")) {
        return {
          rows: [
            {
              table_name: "rr_insults",
              column_name: "recipient_id",
              required: true,
              table_exists: true,
              has_delete_cascade: false,
            },
          ],
        };
      }
      if (text.includes("DELETE FROM rr_users")) deleteWasAttempted = true;
      return { rows: [] };
    };

    try {
      const deletion = await deleteCurrentUser();
      expect(deletion.status).toBe(500);
      expect(deleteWasAttempted).toBe(false);
    } finally {
      consoleError.mockRestore();
    }
  });
});
// ─────────────────────────────────────────────────────────────────────────────
// Account deletion
// ─────────────────────────────────────────────────────────────────────────────

describe("DELETE /api/users/me", () => {
  it("hard-deletes the user after saving a non-plaintext phone tombstone", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    pg$.handler = (text, values = []) => {
      queries.push({ text, values });
      if (text.includes("ALTER TABLE")) return { rows: [] };
      if (text.includes("SELECT phone FROM rr_users")) {
        return { rows: [{ phone: "15553334444" }] };
      }
      return { rows: [] };
    };

    const response = await fetch(`${base}/users/me`, {
      method: "DELETE",
      headers: { Authorization: authHeader },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(queries.some((query) => query.text === "BEGIN")).toBe(true);
    expect(queries.some((query) => query.text.includes("DELETE FROM rr_users"))).toBe(true);
    expect(queries.some((query) => query.text === "COMMIT")).toBe(true);

    const lockIndex = queries.findIndex((query) =>
      query.text.includes("pg_advisory_xact_lock"),
    );
    const tombstoneIndex = queries.findIndex((query) =>
      query.text.includes("INSERT INTO rr_deleted_phone_tombstones"),
    );
    const deleteIndex = queries.findIndex((query) =>
      query.text.includes("DELETE FROM rr_users"),
    );
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeLessThan(tombstoneIndex);
    expect(tombstoneIndex).toBeLessThan(deleteIndex);

    const tombstone = queries.find((query) =>
      query.text.includes("INSERT INTO rr_deleted_phone_tombstones"),
    );
    expect(tombstone?.values[0]).toBe(
      createHmac("sha256", TOMBSTONE_HMAC_KEY)
        .update("15553334444")
        .digest("hex"),
    );
  });

  it("writes a tombstone that remains independent of JWT/session key rotation", async () => {
    process.env.SESSION_SECRET = "[REDACTED]";
    const queries: Array<{ text: string; values: unknown[] }> = [];
    pg$.handler = (text, values = []) => {
      queries.push({ text, values });
      if (text.includes("ALTER TABLE")) return { rows: [] };
      if (text.includes("SELECT phone FROM rr_users")) {
        return { rows: [{ phone: "15556667777" }] };
      }
      return { rows: [] };
    };

    const response = await fetch(`${base}/users/me`, {
      method: "DELETE",
      headers: { Authorization: authHeader },
    });

    expect(response.status).toBe(200);
    const tombstone = queries.find((query) =>
      query.text.includes("INSERT INTO rr_deleted_phone_tombstones"),
    );
    expect(tombstone?.values[0]).toBe(
      createHmac("sha256", TOMBSTONE_HMAC_KEY)
        .update("15556667777")
        .digest("hex"),
    );
    expect(tombstone?.values[0]).not.toBe(
      createHmac("sha256", "rotated-session-secret")
        .update("15556667777")
        .digest("hex"),
    );
  });
});
