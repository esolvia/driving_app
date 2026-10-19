/**
 * Integration tests for POST /api/auth/send-otp and POST /api/auth/verify-otp.
 *
 * The real Twilio API and Postgres pool are replaced with lightweight mocks so
 * the suite runs offline without any credentials. Three code paths are covered:
 *
 *   1. Twilio mode (TWILIO_* env vars present)
 *      – good code:  Twilio returns status:"approved"  → 200 { token, user }
 *      – bad code:   Twilio returns status:"pending"   → 400 "Invalid or expired code"
 *      – bad creds:  Twilio returns HTTP 401           → 400 "Invalid or expired code"
 *
 *   2. Dev mode (TWILIO_* env vars absent)
 *      – good code:  stored in rr_phone_otp, found in DB → 200 { token, user }
 *      – bad code:   not found in DB                    → 400 "Invalid or expired code"
 *
 *   3. Bypass code "000000"
 *      – sign-up: always accepted, skips Twilio → 200 { token, user }
 *      – sign-in: user must exist               → 200 { token, user }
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
  afterEach,
  vi,
} from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { createHmac } from "node:crypto";

const TEST_SECRETS = vi.hoisted(() => {
  process.env.SESSION_SECRET ??= "test-secret-at-least-32-chars-long";
  process.env.ACCOUNT_TOMBSTONE_HMAC_KEY ??= "test-tombstone-key-that-is-independent";
  return {
    session: process.env.SESSION_SECRET,
    tombstone: process.env.ACCOUNT_TOMBSTONE_HMAC_KEY,
  };
});

// ── pg mock ────────────────────────────────────────────────────────────────
// Tests set _pgQueryHandler to control per-query responses.
type QueryResult = { rows: any[] };
type QueryHandler = (
  text: string,
  values?: any[],
) => QueryResult | Promise<QueryResult>;
let _pgQueryHandler: QueryHandler = () => ({ rows: [] });
let _verifyRateLimitQueryHandler: QueryHandler = (text) =>
  text.includes("INSERT") ? { rows: [{ count: 1 }] } : { rows: [] };
const _pgCalls: Array<{ text: string; values: any[] }> = [];

vi.mock("pg", () => {
  class FakePool {
    async query(text: string, values?: any[]) {
      _pgCalls.push({ text, values: values ?? [] });
      if (text.includes("rr_otp_verify_rate_limit")) {
        return _verifyRateLimitQueryHandler(text, values);
      }
      return _pgQueryHandler(text, values);
    }
    async connect() {
      return {
        query: async (text: string, values?: any[]) => {
          _pgCalls.push({ text, values: values ?? [] });
          if (text.includes("rr_otp_verify_rate_limit")) {
            return _verifyRateLimitQueryHandler(text, values);
          }
          return _pgQueryHandler(text, values);
        },
        release() {},
      };
    }
    async end() {}
  }
  return { Pool: FakePool };
});

// ── set SESSION_SECRET before importing the router ───────────────────────
// auth.ts captures `process.env.SESSION_SECRET` at module-load time into a
// const. It must be present before the import, not just before the tests run.
const SESSION_SECRET = TEST_SECRETS.session;
const TOMBSTONE_HMAC_KEY = TEST_SECRETS.tombstone;

// ── import router AFTER mocks and env are in place ────────────────────────
import authRouter, { resetMigrationStateForTesting } from "./auth.js";

// ── Twilio fetch mock ─────────────────────────────────────────────────────
// Only intercepts calls to verify.twilio.com; all other fetch calls
// (including the test's own calls to the Express server) pass through.
type TwilioHandler = (url: string, init?: RequestInit) => Promise<Response>;
let _twilioHandler: TwilioHandler | null = null;

function stubTwilio(handler: TwilioHandler) {
  _twilioHandler = handler;
  const real = global.fetch;
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = url instanceof URL ? url.href : url instanceof Request ? url.url : url;
    if (urlStr.includes("twilio.com")) {
      return _twilioHandler!(urlStr, init);
    }
    return real(url as string, init);
  });
}

// ── server setup ─────────────────────────────────────────────────────────
let server: http.Server;
let base: string;

beforeAll(async () => {

  const app = express();
  app.use(express.json());
  app.use("/api", authRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  process.env.SESSION_SECRET = SESSION_SECRET;
  delete process.env.ACCOUNT_TOMBSTONE_LEGACY_HMAC_KEYS;
  // Reset migration flags so each test starts from a clean slate
  resetMigrationStateForTesting();
  // Default handler: allow rate-limit check through (count=1), ignore everything else
  _pgQueryHandler = (text) => {
    if (text.includes("rr_otp_rate_limit")) return { rows: [{ count: 1 }] };
    return { rows: [] };
  };
  _pgCalls.length = 0;
  _verifyRateLimitQueryHandler = (text) =>
    text.includes("INSERT") ? { rows: [{ count: 1 }] } : { rows: [] };
  _twilioHandler = null;
  vi.unstubAllGlobals();
  // Default: no Twilio creds → dev mode
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_VERIFY_SID;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── helpers ───────────────────────────────────────────────────────────────

async function sendOtp(phone: string, channel?: "sms" | "email") {
  const r = await fetch(`${base}/auth/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, ...(channel ? { channel } : {}) }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function verifyOtp(phone: string, code: string, name?: string, channel?: "sms" | "email") {
  const r = await fetch(`${base}/auth/verify-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, code, ...(name ? { name } : {}), ...(channel ? { channel } : {}) }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function registerAccount(phone: string, email: string) {
  const r = await fetch(`${base}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ firstName: "Driver", email, phone }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function register(phone: string) {
  const r = await fetch(`${base}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      firstName: "Former",
      email: "former@example.com",
      phone,
    }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

/** Minimal Twilio VerificationCheck response */
function twilioCheckResponse(status: string, httpStatus = 200) {
  return new Response(
    JSON.stringify({ status, valid: status === "approved" }),
    { status: httpStatus, headers: { "content-type": "application/json" } },
  );
}

/** Minimal Twilio Verification (send) response */
function twilioSendResponse(ok = true) {
  return new Response(
    JSON.stringify({ sid: "VA123", status: "pending" }),
    { status: ok ? 201 : 400, headers: { "content-type": "application/json" } },
  );
}

/** DB handler that returns a user row for INSERT/UPDATE and an OTP row for SELECT */
function makeUserDb(user: { id: number; name: string; phone: string }): QueryHandler {
  return (text) => {
    if (text.includes("rr_otp_rate_limit")) return { rows: [{ count: 1 }] };
    if (text.includes("rr_deleted_phone_tombstones") && text.includes("SELECT")) {
      return { rows: [] };
    }
    if (text.includes("rr_users")) return { rows: [user] };
    if (text.includes("rr_phone_otp") && text.includes("SELECT")) return { rows: [{ id: 999 }] };
    return { rows: [] };
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Twilio mode
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/send-otp — Twilio mode", () => {
  beforeEach(() => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";
  });

  it("returns { sent: true } when Twilio accepts the request", async () => {
    stubTwilio(async () => twilioSendResponse(true));
    const { status, body } = await sendOtp("5550001234");
    expect(status).toBe(200);
    expect(body.sent).toBe(true);
  });

  it("calls Twilio Verifications endpoint with the E.164 number", async () => {
    const calledUrls: string[] = [];
    stubTwilio(async (url) => {
      calledUrls.push(url);
      return twilioSendResponse(true);
    });
    await sendOtp("5550001234");
    expect(calledUrls[0]).toContain("verify.twilio.com");
    expect(calledUrls[0]).toContain("Verifications");
  });

  it("returns 502 when Twilio rejects the send", async () => {
    stubTwilio(async () => twilioSendResponse(false));
    const { status, body } = await sendOtp("5550001234");
    expect(status).toBe(502);
    expect(body.error).toMatch(/contact support/i);
  });

  it("returns 429 when Twilio itself rate-limits the send (HTTP 429)", async () => {
    stubTwilio(async () =>
      new Response(
        JSON.stringify({ code: 20429, message: "Too many requests" }),
        { status: 429, headers: { "content-type": "application/json" } },
      ),
    );
    const { status, body } = await sendOtp("5550001234");
    expect(status).toBe(429);
    expect(body.error).toMatch(/too many attempts/i);
  });

  it("returns 429 when Twilio error body carries code 20429", async () => {
    stubTwilio(async () =>
      new Response(
        JSON.stringify({ code: 20429, message: "Rate limit exceeded" }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
    );
    const { status, body } = await sendOtp("5550001234");
    expect(status).toBe(429);
    expect(body.error).toMatch(/too many attempts/i);
  });

  it("does NOT write to rr_phone_otp when Twilio creds are present", async () => {
    stubTwilio(async () => twilioSendResponse(true));
    await sendOtp("5550001234");
    const otpInsert = _pgCalls.find(
      (c) => c.text.includes("INSERT") && c.text.includes("rr_phone_otp"),
    );
    expect(otpInsert).toBeUndefined();
  });

  it("sends an email code to the email stored for the phone account", async () => {
    let sentBody = "";
    _pgQueryHandler = (text) => {
      if (text.includes("rr_otp_rate_limit")) return { rows: [{ count: 1 }] };
      if (text.includes("SELECT email") && text.includes("FROM rr_users")) {
        return { rows: [{ email: "driver@example.com" }] };
      }
      return { rows: [] };
    };
    stubTwilio(async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return twilioSendResponse(true);
    });

    const { status } = await sendOtp("5550001234", "email");

    expect(status).toBe(200);
    expect(sentBody).toContain("To=driver%40example.com");
    expect(sentBody).toContain("Channel=email");
  });

  it("verifies an email code against the stored email address", async () => {
    let sentBody = "";
    _pgQueryHandler = (text) => {
      if (text.includes("SELECT phone, email")) {
        return { rows: [{ phone: "5550001234", email: "driver@example.com" }] };
      }
      if (text.includes("rr_users")) return { rows: [{ id: 20, name: "Driver", phone: "15550001234" }] };
      return { rows: [] };
    };
    stubTwilio(async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return twilioCheckResponse("approved");
    });

    const { status } = await verifyOtp("5550001234", "123456", undefined, "email");

    expect(status).toBe(200);
    expect(sentBody).toContain("To=driver%40example.com");
    expect(
      _pgCalls.some((call) => call.text.includes("UPDATE rr_users") && call.values[0] === "5550001234"),
    ).toBe(true);
  });

  it("does not send an email code when the phone account has no saved email", async () => {
    let twilioCalled = false;
    _pgQueryHandler = (text) => {
      if (text.includes("rr_otp_rate_limit")) return { rows: [{ count: 1 }] };
      if (text.includes("SELECT email") && text.includes("FROM rr_users")) return { rows: [] };
      return { rows: [] };
    };
    stubTwilio(async () => {
      twilioCalled = true;
      return twilioSendResponse(true);
    });

    const { status, body } = await sendOtp("5550001234", "email");

    expect(status).toBe(404);
    expect(body.error).toMatch(/no email address/i);
    expect(twilioCalled).toBe(false);
  });

  it("returns 400 when phone is missing", async () => {
    const r = await fetch(`${base}/auth/send-otp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(r.status).toBe(400);
  });
});

describe("POST /api/auth/verify-otp — Twilio mode, good code", () => {
  beforeEach(() => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";
  });

  it("does NOT query rr_phone_otp when Twilio creds are present", async () => {
    stubTwilio(async () => twilioCheckResponse("approved"));
    _pgQueryHandler = makeUserDb({ id: 42, name: "Road Rager", phone: "15550001234" });

    await verifyOtp("5550001234", "123456", "Road Rager");

    const otpQuery = _pgCalls.find((call) => call.text.includes("rr_phone_otp"));
    expect(otpQuery).toBeUndefined();
  });

  it("returns 200 with { token, user } when Twilio approves the code (sign-up)", async () => {
    stubTwilio(async () => twilioCheckResponse("approved"));
    _pgQueryHandler = makeUserDb({ id: 42, name: "Road Rager", phone: "15550001234" });

    const { status, body } = await verifyOtp("5550001234", "123456", "Road Rager");

    expect(status).toBe(200);
    expect(body).toHaveProperty("token");
    expect(body).toHaveProperty("user");
    expect((body.user as any).id).toBe(42);
  });

  it("returned token is a JWT whose payload contains userId", async () => {
    // jwt.decode (no-verify) is intentional: we can't easily know which secret
    // the module captured at load time in the test environment. The shape of
    // the payload is what matters here — the signing correctness is covered by
    // the live Twilio smoke-test and the full integration environment.
    stubTwilio(async () => twilioCheckResponse("approved"));
    _pgQueryHandler = makeUserDb({ id: 7, name: "Karen", phone: "15550009999" });

    const { body } = await verifyOtp("5550009999", "654321", "Karen");

    expect(typeof body.token).toBe("string");
    const decoded = jwt.decode(body.token as string) as any;
    expect(decoded).not.toBeNull();
    expect(decoded.userId).toBe(7);
  });

  it("returns 200 for sign-in (no name) when Twilio approves and user exists", async () => {
    stubTwilio(async () => twilioCheckResponse("approved"));
    _pgQueryHandler = makeUserDb({ id: 3, name: "Existing Rager", phone: "15550005555" });

    const { status, body } = await verifyOtp("5550005555", "999888");

    expect(status).toBe(200);
    expect((body.user as any).name).toBe("Existing Rager");
  });
});

describe("register → returning-user OTP sign-in", () => {
  beforeEach(() => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";
  });

  it("signs in a 10-digit registered account through both SMS and saved email", async () => {
    const phone = "5550004321";
    const email = "registered@example.com";
    let storedUser: Record<string, any> | undefined;
    const twilioCalls: Array<{ url: string; body: string }> = [];

    _pgQueryHandler = (text, values = []) => {
      if (text.includes("INSERT") && text.includes("rr_otp_rate_limit")) {
        return { rows: [{ count: 1 }] };
      }
      if (text.includes("rr_otp_rate_limit")) return { rows: [] };
      if (text.includes("UPDATE rr_founding_counter")) return { rows: [{ taken: 1 }] };
      if (text.includes("INSERT INTO rr_users")) {
        storedUser = {
          id: 73,
          name: String(values[0]),
          email: String(values[1]),
          phone: String(values[2]),
          is_founding_member: true,
          subscription_active: false,
          is_early_adopter: false,
          early_adopter_expires_at: null,
        };
        return { rows: [storedUser] };
      }
      if (text.includes("SELECT email") && text.includes("FROM rr_users")) {
        return { rows: storedUser ? [{ email: storedUser.email }] : [] };
      }
      if (text.includes("SELECT phone, email") && text.includes("FROM rr_users")) {
        return { rows: storedUser ? [storedUser] : [] };
      }
      if (text.includes("UPDATE rr_users SET phone_verified = TRUE")) {
        return { rows: storedUser && values[0] === storedUser.phone ? [storedUser] : [] };
      }
      return { rows: [] };
    };
    stubTwilio(async (url, init) => {
      twilioCalls.push({ url, body: String(init?.body ?? "") });
      return url.includes("VerificationCheck")
        ? twilioCheckResponse("approved")
        : twilioSendResponse(true);
    });

    const registered = await registerAccount(phone, email);
    expect(registered.status).toBe(200);
    expect(storedUser?.phone).toBe(phone);

    expect((await sendOtp(phone, "sms")).status).toBe(200);
    const smsSignIn = await verifyOtp(phone, "123456", undefined, "sms");
    expect(smsSignIn.status).toBe(200);
    expect((smsSignIn.body.user as any).id).toBe(73);

    expect((await sendOtp(phone, "email")).status).toBe(200);
    const emailSignIn = await verifyOtp(phone, "654321", undefined, "email");
    expect(emailSignIn.status).toBe(200);
    expect((emailSignIn.body.user as any).id).toBe(73);

    const checks = twilioCalls.filter((call) => call.url.includes("VerificationCheck"));
    expect(checks).toHaveLength(2);
    expect(checks[0].body).toContain("To=%2B15550004321");
    expect(checks[1].body).toContain("To=registered%40example.com");

    const accountUpdates = _pgCalls.filter(
      (call) => call.text.includes("UPDATE rr_users SET phone_verified = TRUE"),
    );
    expect(accountUpdates).toHaveLength(2);
    expect(accountUpdates.every((call) => call.values[0] === phone)).toBe(true);
  });
});

describe("POST /api/auth/register — duplicate email prevention", () => {
  function useRegistrationDb() {
    const usersByEmail = new Map<string, Record<string, any>>();
    let nextId = 1;

    _pgQueryHandler = (text, values = []) => {
      if (text.includes("UPDATE rr_founding_counter")) {
        return { rows: [{ taken: nextId }] };
      }
      if (text.includes("INSERT INTO rr_users")) {
        const email = String(values[1]);
        if (usersByEmail.has(email)) {
          throw Object.assign(new Error("duplicate key"), { code: "23505" });
        }
        const user = {
          id: nextId++,
          name: String(values[0]),
          email,
          phone: String(values[2]),
          is_founding_member: true,
          subscription_active: false,
          is_early_adopter: false,
          early_adopter_expires_at: null,
        };
        usersByEmail.set(email, user);
        return { rows: [user] };
      }
      return { rows: [] };
    };
  }

  it("returns 409 when a second driver registers the exact same email", async () => {
    useRegistrationDb();

    const first = await registerAccount("5550001001", "driver@example.com");
    const duplicate = await registerAccount("5550001002", "driver@example.com");

    expect(first.status).toBe(200);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({ error: "Email already in use" });
  });

  it("normalizes case before rejecting the same email for a second driver", async () => {
    useRegistrationDb();

    const first = await registerAccount("5550002001", " Driver@Example.COM ");
    const duplicate = await registerAccount("5550002002", "driver@example.com");

    expect(first.status).toBe(200);
    expect((first.body.user as any).email).toBe("driver@example.com");
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({ error: "Email already in use" });
  });

  it("holds concurrent first registrations until the email constraint is ready", async () => {
    let releaseMigration!: () => void;
    let signalMigrationStarted!: () => void;
    const migrationGate = new Promise<void>((resolve) => {
      releaseMigration = resolve;
    });
    const migrationStarted = new Promise<void>((resolve) => {
      signalMigrationStarted = resolve;
    });
    let migrationCalls = 0;
    let insertCalls = 0;

    _pgQueryHandler = (text, values = []) => {
      if (text.includes("rr_users_email_unique_migration")) {
        migrationCalls += 1;
        signalMigrationStarted();
        return migrationGate.then(() => ({ rows: [] }));
      }
      if (text.includes("UPDATE rr_founding_counter")) {
        return { rows: [{ taken: insertCalls + 1 }] };
      }
      if (text.includes("INSERT INTO rr_users")) {
        insertCalls += 1;
        return {
          rows: [{
            id: insertCalls,
            name: String(values[0]),
            email: String(values[1]),
            phone: String(values[2]),
            is_founding_member: true,
            subscription_active: false,
            is_early_adopter: false,
            early_adopter_expires_at: null,
          }],
        };
      }
      return { rows: [] };
    };

    const first = registerAccount("5550003001", "first@example.com");
    const second = registerAccount("5550003002", "second@example.com");

    await migrationStarted;
    await Promise.resolve();
    expect(migrationCalls).toBe(1);
    expect(insertCalls).toBe(0);

    releaseMigration();
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult.status).toBe(200);
    expect(secondResult.status).toBe(200);
    expect(insertCalls).toBe(2);
  });

  it("fails closed when historical duplicates prevent the constraint migration", async () => {
    let accountWriteAttempted = false;
    _pgQueryHandler = (text) => {
      if (text.includes("rr_users_email_unique_migration")) {
        throw new Error("historical duplicate emails exist");
      }
      if (
        text.includes("UPDATE rr_founding_counter") ||
        text.includes("INSERT INTO rr_users")
      ) {
        accountWriteAttempted = true;
      }
      return { rows: [] };
    };

    const result = await registerAccount("5550004001", "blocked@example.com");

    expect(result.status).toBe(503);
    expect(result.body.error).toMatch(/temporarily unavailable/i);
    expect(accountWriteAttempted).toBe(false);
  });
});

describe("POST /api/auth/verify-otp — Twilio mode, bad/expired code", () => {
  beforeEach(() => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";
  });

  it("returns 400 when Twilio status is 'pending' (wrong code)", async () => {
    stubTwilio(async () => twilioCheckResponse("pending"));

    const { status, body } = await verifyOtp("5550001234", "000001");

    expect(status).toBe(400);
    expect(body.error).toMatch(/Invalid or expired code/i);
  });

  it("returns 400 when Twilio returns HTTP 404 (code never sent or expired)", async () => {
    stubTwilio(async () =>
      new Response(
        JSON.stringify({ message: "Resource not found", status: 404 }),
        { status: 404, headers: { "content-type": "application/json" } },
      ),
    );

    const { status, body } = await verifyOtp("5550001234", "111111");

    expect(status).toBe(400);
    expect(body.error).toMatch(/Invalid or expired code/i);
  });

  it("returns 400 when Twilio returns HTTP 401 (bad credentials)", async () => {
    stubTwilio(async () =>
      new Response(
        JSON.stringify({ message: "Unauthorized", status: 401 }),
        { status: 401, headers: { "content-type": "application/json" } },
      ),
    );

    const { status, body } = await verifyOtp("5550001234", "222222");

    expect(status).toBe(400);
    expect(body.error).toMatch(/Invalid or expired code/i);
  });

  it("returns 404 when Twilio approves but no DB account exists (sign-in path)", async () => {
    stubTwilio(async () => twilioCheckResponse("approved"));
    // UPDATE rr_users returns no rows → no account found for sign-in
    _pgQueryHandler = () => ({ rows: [] });

    const { status, body } = await verifyOtp("5550007777", "123456");

    expect(status).toBe(404);
    expect(body.error).toMatch(/No account found/i);
  });

  it("sends the code to Twilio VerificationCheck as URL-encoded form data", async () => {
    const capturedBodies: string[] = [];
    stubTwilio(async (url, init) => {
      capturedBodies.push((init?.body as string) ?? "");
      return twilioCheckResponse("approved");
    });
    _pgQueryHandler = makeUserDb({ id: 1, name: "X", phone: "15559998888" });

    await verifyOtp("5559998888", "987654", "X");

    // The Twilio call body must be URL-encoded, not JSON
    const twilioBody = capturedBodies.find((b) => b.includes("Code="));
    expect(twilioBody).toBeTruthy();
    expect(twilioBody).toContain("Code=987654");
    expect(twilioBody).toContain("15559998888");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Dev mode (no Twilio creds)
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/send-otp — dev mode (no Twilio creds)", () => {
  it("returns { sent: true } and stores OTP in DB without calling Twilio", async () => {
    let twilioCalled = false;
    stubTwilio(async () => {
      twilioCalled = true;
      return twilioSendResponse(true);
    });

    const { status, body } = await sendOtp("5550001234");

    expect(status).toBe(200);
    expect(body.sent).toBe(true);
    expect(twilioCalled).toBe(false);
    const insertCall = _pgCalls.find((c) => c.text.includes("rr_phone_otp"));
    expect(insertCall).toBeTruthy();
  });

  it("writes INSERT INTO rr_phone_otp when Twilio creds are absent", async () => {
    // Twilio vars are cleared in beforeEach — no stubTwilio needed here.
    await sendOtp("5550001234");
    const otpInsert = _pgCalls.find(
      (c) => c.text.includes("INSERT") && c.text.includes("rr_phone_otp"),
    );
    expect(otpInsert).toBeDefined();
  });

  it("deletes stale OTP rows before storing a fresh code that remains usable", async () => {
    let cleanupRan = false;
    let storedCode = "";
    let freshOtpUsed = false;

    _pgQueryHandler = (text, values) => {
      if (text.includes("rr_otp_rate_limit")) return { rows: [{ count: 1 }] };
      if (text.includes("DELETE FROM rr_phone_otp")) {
        cleanupRan = true;
        return { rows: [] };
      }
      if (text.includes("INSERT INTO rr_phone_otp")) {
        storedCode = String(values?.[1] ?? "");
        return { rows: [] };
      }
      if (text.includes("rr_phone_otp") && text.includes("SELECT")) {
        const submittedCode = String(values?.[1] ?? "");
        return {
          rows: cleanupRan && submittedCode === storedCode && !freshOtpUsed
            ? [{ id: 321 }]
            : [],
        };
      }
      if (text.includes("UPDATE rr_phone_otp SET used = TRUE")) {
        freshOtpUsed = true;
        return { rows: [] };
      }
      if (text.includes("INSERT INTO rr_users")) {
        return { rows: [{ id: 32, name: "Fresh Dev", phone: "15550001234" }] };
      }
      return { rows: [] };
    };

    const sent = await sendOtp("5550001234");
    const cleanupCallIndex = _pgCalls.findIndex(
      (call) => call.text.includes("DELETE FROM rr_phone_otp"),
    );
    const insertCallIndex = _pgCalls.findIndex(
      (call) => call.text.includes("INSERT INTO rr_phone_otp"),
    );
    const cleanupSql = _pgCalls[cleanupCallIndex]?.text ?? "";
    const insertSql = _pgCalls[insertCallIndex]?.text ?? "";

    expect(sent.status).toBe(200);
    expect(cleanupCallIndex).toBeGreaterThanOrEqual(0);
    expect(cleanupCallIndex).toBeLessThan(insertCallIndex);
    expect(cleanupSql).toContain("used = TRUE OR expires_at <= NOW()");
    expect(cleanupSql).toContain("LIMIT 500");
    expect(insertSql).toContain("used = FALSE");
    expect(storedCode).toMatch(/^\d{6}$/);

    const verified = await verifyOtp("5550001234", storedCode, "Fresh Dev");

    expect(verified.status).toBe(200);
    expect(freshOtpUsed).toBe(true);
  });
});

describe("POST /api/auth/verify-otp — dev mode, good code", () => {
  it("queries rr_phone_otp with SELECT when Twilio creds are absent", async () => {
    _pgQueryHandler = makeUserDb({ id: 5, name: "Dev User", phone: "15550001234" });

    await verifyOtp("5550001234", "424242", "Dev User");

    const otpSelect = _pgCalls.find(
      (call) => call.text.includes("SELECT") && call.text.includes("rr_phone_otp"),
    );
    expect(otpSelect).toBeDefined();
  });

  it("returns 200 with { token, user } when DB OTP matches", async () => {
    _pgQueryHandler = (text) => {
      if (text.includes("rr_phone_otp") && text.includes("SELECT")) return { rows: [{ id: 99 }] };
      if (text.includes("rr_users")) return { rows: [{ id: 5, name: "Dev User", phone: "15550001234" }] };
      return { rows: [] };
    };

    const { status, body } = await verifyOtp("5550001234", "424242", "Dev User");

    expect(status).toBe(200);
    expect(body).toHaveProperty("token");
    expect((body.user as any).name).toBe("Dev User");
  });

  it("returns 400 when DB OTP is not found (wrong or expired code)", async () => {
    // OTP SELECT returns no rows → code wrong or expired
    _pgQueryHandler = (text) => {
      if (text.includes("rr_phone_otp") && text.includes("SELECT")) return { rows: [] };
      return { rows: [] };
    };

    const { status, body } = await verifyOtp("5550001234", "999999");

    expect(status).toBe(400);
    expect(body.error).toMatch(/Invalid or expired code/i);
  });

  it("rejects a code after the first successful verification marks it used", async () => {
    let used = false;
    _pgQueryHandler = (text) => {
      if (text.includes("rr_phone_otp") && text.includes("SELECT")) {
        return { rows: used ? [] : [{ id: 123 }] };
      }
      if (text.includes("UPDATE rr_phone_otp SET used = TRUE")) {
        used = true;
        return { rows: [] };
      }
      if (text.includes("rr_users")) {
        return { rows: [{ id: 12, name: "One Time", phone: "15550001234" }] };
      }
      return { rows: [] };
    };

    const firstAttempt = await verifyOtp("5550001234", "424242", "One Time");
    const secondAttempt = await verifyOtp("5550001234", "424242", "One Time");

    expect(firstAttempt.status).toBe(200);
    expect(used).toBe(true);
    expect(secondAttempt.status).toBe(400);
    expect(secondAttempt.body.error).toMatch(/Invalid or expired code/i);
  });

  it("rejects an expired local OTP without marking it used", async () => {
    _pgQueryHandler = (text) => {
      if (text.includes("rr_phone_otp") && text.includes("SELECT")) return { rows: [] };
      return { rows: [] };
    };

    const { status, body } = await verifyOtp("5550001234", "424242", "Expired User");

    expect(status).toBe(400);
    expect(body.error).toMatch(/Invalid or expired code/i);
    expect(
      _pgCalls.some((call) => call.text.includes("UPDATE rr_phone_otp SET used = TRUE")),
    ).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2b. OTP verification-rate limiting (DB-backed, 5 failed codes per phone)
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/verify-otp — failed-code rate limiting", () => {
  beforeEach(() => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";
  });

  it("locks a phone after five rejected codes and blocks later guesses before Twilio", async () => {
    let failures = 0;
    let twilioCalls = 0;
    stubTwilio(async () => {
      twilioCalls++;
      return twilioCheckResponse("pending");
    });
    _verifyRateLimitQueryHandler = (text) => {
      if (text.includes("INSERT")) {
        if (failures >= 5) return { rows: [] };
        return { rows: [{ count: ++failures }] };
      }
      return { rows: [] };
    };

    for (let attempt = 1; attempt < 5; attempt++) {
      expect((await verifyOtp("5550009011", `00000${attempt}`)).status).toBe(400);
    }

    const fifth = await verifyOtp("5550009011", "000005");
    expect(fifth.status).toBe(429);
    expect(fifth.body.error).toMatch(/too many invalid/i);

    const blocked = await verifyOtp("5550009011", "000006");
    expect(blocked.status).toBe(429);
    expect(twilioCalls).toBe(5);
  });

  it("clears failed-code attempts after a successful verification", async () => {
    let failures = 0;
    let verificationNumber = 0;
    stubTwilio(async () => {
      verificationNumber++;
      return twilioCheckResponse(verificationNumber === 2 ? "approved" : "pending");
    });
    _verifyRateLimitQueryHandler = (text) => {
      if (text.includes("INSERT")) {
        return { rows: [{ count: ++failures }] };
      }
      if (text.includes("DELETE")) {
        failures = 0;
        return { rows: [] };
      }
      return { rows: [] };
    };
    _pgQueryHandler = (text) => {
      if (text.includes("rr_users")) {
        return { rows: [{ id: 91, name: "Reset User", phone: "15550009012" }] };
      }
      return { rows: [] };
    };

    expect((await verifyOtp("5550009012", "111111", "Reset User")).status).toBe(400);
    expect((await verifyOtp("5550009012", "222222", "Reset User")).status).toBe(200);
    expect((await verifyOtp("5550009012", "333333", "Reset User")).status).toBe(400);
    expect(failures).toBe(1);
    expect(_pgCalls.some((call) => call.text.includes("DELETE FROM rr_otp_verify_rate_limit"))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Bypass code "000000"
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/verify-otp — bypass code 000000", () => {
  it("returns 200 on sign-up without calling Twilio (even when creds are set)", async () => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";

    let twilioCalled = false;
    stubTwilio(async () => {
      twilioCalled = true;
      return twilioCheckResponse("pending"); // would cause failure if reached
    });
    _pgQueryHandler = makeUserDb({ id: 10, name: "Bypass User", phone: "15551111111" });

    const { status, body } = await verifyOtp("5551111111", "000000", "Bypass User");

    expect(status).toBe(200);
    expect(body).toHaveProperty("token");
    expect(twilioCalled).toBe(false);
  });

  it("returns 200 for bypass sign-in (no name) and upserts as Rager", async () => {
    _pgQueryHandler = makeUserDb({ id: 11, name: "Rager", phone: "15552222222" });

    const { status, body } = await verifyOtp("5552222222", "000000");

    expect(status).toBe(200);
    expect(body).toHaveProperty("token");
  });

  it("rejects a sign-up attempt for a phone retained as a deletion tombstone", async () => {
    const queriedHashes: string[] = [];
    _pgQueryHandler = (text, values = []) => {
      if (text.includes("SELECT 1 FROM rr_deleted_phone_tombstones")) {
        queriedHashes.push(String(values[0]));
        return { rows: [{ "?column?": 1 }] };
      }
      return { rows: [] };
    };

    const tenDigit = await verifyOtp("5553333333", "000000", "Former Driver");
    const elevenDigit = await verifyOtp("15553333333", "000000", "Former Driver");

    expect(tenDigit.status).toBe(410);
    expect(elevenDigit.status).toBe(410);
    expect(tenDigit.body.error).toMatch(/deleted account/i);
    expect(_pgCalls.some((call) => call.text.includes("UPDATE rr_founding_counter"))).toBe(false);
    expect(queriedHashes).toHaveLength(2);
    expect(queriedHashes[0]).toBe(queriedHashes[1]);
    const firstLock = _pgCalls.findIndex((call) =>
      call.text.includes("pg_advisory_xact_lock"),
    );
    const firstTombstoneRead = _pgCalls.findIndex((call) =>
      call.text.includes("SELECT 1 FROM rr_deleted_phone_tombstones"),
    );
    expect(firstLock).toBeGreaterThanOrEqual(0);
    expect(firstLock).toBeLessThan(firstTombstoneRead);
  });

  it("still rejects a tombstoned phone after the JWT/session key rotates", async () => {
    process.env.SESSION_SECRET = "[REDACTED]";
    _pgQueryHandler = (text) => {
      if (text.includes("SELECT 1 FROM rr_deleted_phone_tombstones")) {
        return { rows: [{ "?column?": 1 }] };
      }
      return { rows: [] };
    };

    const { status } = await verifyOtp("5554444444", "000000", "Former Driver");

    expect(status).toBe(410);
    expect(_pgCalls.some((call) => call.text.includes("UPDATE rr_founding_counter"))).toBe(false);
    const tombstoneRead = _pgCalls.find((call) =>
      call.text.includes("SELECT 1 FROM rr_deleted_phone_tombstones"),
    );
    expect(tombstoneRead?.text).toContain("ANY($1::text[])");
    expect(tombstoneRead?.values[0]).toContain(
      createHmac("sha256", TOMBSTONE_HMAC_KEY)
        .update("15554444444")
        .digest("hex"),
    );
  });

  it("recognizes a pre-dedicated-key tombstone through the configured legacy key", async () => {
    const legacySessionKey = "retired-session-secret";
    const phone = "15555555555";
    const legacyHash = createHmac("sha256", legacySessionKey).update(phone).digest("hex");
    process.env.ACCOUNT_TOMBSTONE_LEGACY_HMAC_KEYS = legacySessionKey;
    _pgQueryHandler = (text, values = []) => {
      if (text.includes("SELECT 1 FROM rr_deleted_phone_tombstones")) {
        return { rows: (values[0] as string[]).includes(legacyHash) ? [{ "?column?": 1 }] : [] };
      }
      return { rows: [] };
    };

    const otpSignup = await verifyOtp("5555555555", "000000", "Former Driver");
    const instantSignup = await register("5555555555");

    expect(otpSignup.status).toBe(410);
    expect(instantSignup.status).toBe(410);
    expect(_pgCalls.some((call) => call.text.includes("INSERT INTO rr_users"))).toBe(false);
    expect(_pgCalls.some((call) => call.text.includes("UPDATE rr_founding_counter"))).toBe(false);
  });
});

describe("POST /api/auth/register — deleted phone", () => {
  it("rejects the tombstoned phone before creating a user or claiming a benefit", async () => {
    _pgQueryHandler = (text) => {
      if (text.includes("SELECT 1 FROM rr_deleted_phone_tombstones")) {
        return { rows: [{ "?column?": 1 }] };
      }
      return { rows: [] };
    };

    const { status, body } = await register("5553333333");

    expect(status).toBe(410);
    expect(body.error).toMatch(/deleted account/i);
    expect(_pgCalls.some((call) => call.text.includes("INSERT INTO rr_users"))).toBe(false);
    expect(_pgCalls.some((call) => call.text.includes("UPDATE rr_founding_counter"))).toBe(false);
    const lockIndex = _pgCalls.findIndex((call) =>
      call.text.includes("pg_advisory_xact_lock"),
    );
    const tombstoneIndex = _pgCalls.findIndex((call) =>
      call.text.includes("SELECT 1 FROM rr_deleted_phone_tombstones"),
    );
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeLessThan(tombstoneIndex);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Phone normalisation
// ─────────────────────────────────────────────────────────────────────────────

describe("Phone normalisation", () => {
  it("prepends country code 1 to a 10-digit US number before calling Twilio", async () => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";

    const sentBodies: string[] = [];
    stubTwilio(async (_url, init) => {
      sentBodies.push((init?.body as string) ?? "");
      return twilioCheckResponse("approved");
    });
    _pgQueryHandler = makeUserDb({ id: 20, name: "NormTest", phone: "15553214321" });

    await verifyOtp("5553214321", "111111", "NormTest");

    const twilioBody = sentBodies.find((b) => b.includes("To="));
    expect(twilioBody).toBeTruthy();
    // +15553214321 → URL-encoded starts with %2B1555...
    expect(twilioBody).toContain("15553214321");
  });

  it("returns 400 for a too-short phone number", async () => {
    const { status } = await sendOtp("123");
    expect(status).toBe(400);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. OTP send-rate limiting (DB-backed, 3 per phone per 10-minute window)
//
// The rate limiter uses an atomic PostgreSQL upsert; the mocked DB controls
// what "count" the server sees, so these tests drive behaviour purely through
// the mock without needing real time to advance.
// ─────────────────────────────────────────────────────────────────────────────

describe("POST /api/auth/send-otp — rate limiting", () => {
  /** Override just the rate-limit table response; leave other queries alone. */
  function setRateLimitCount(count: number) {
    _pgQueryHandler = (text) => {
      if (text.includes("rr_otp_rate_limit")) return { rows: [{ count }] };
      return { rows: [] };
    };
  }

  it("returns 200 when the attempt count is at the limit (count = 3)", async () => {
    setRateLimitCount(3);
    const { status } = await sendOtp("5550009001");
    expect(status).toBe(200);
  });

  it("returns 429 when the attempt count exceeds the limit (count = 4)", async () => {
    setRateLimitCount(4);
    const { status, body } = await sendOtp("5550009002");
    expect(status).toBe(429);
    expect(body.error).toMatch(/too many/i);
  });

  it("clears the phone's send-rate-limit row after a successful verification", async () => {
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";
    stubTwilio(async () => twilioCheckResponse("approved"));
    _pgQueryHandler = (text) => {
      if (text.includes("rr_users")) {
        return { rows: [{ id: 92, name: "Verified User", phone: "15550009003" }] };
      }
      return { rows: [] };
    };

    expect((await verifyOtp("5550009003", "123456", "Verified User")).status).toBe(200);
    expect(_pgCalls).toContainEqual({
      text: "DELETE FROM rr_otp_rate_limit WHERE phone = $1",
      values: ["15550009003"],
    });
  });

  it("blocks the 4th sequential request but not the first 3 (stateful mock)", async () => {
    // Only count INSERT queries — the CREATE TABLE migration DDL also matches
    // "rr_otp_rate_limit" but must not be counted as an attempt.
    let callCount = 0;
    _pgQueryHandler = (text) => {
      if (text.includes("INSERT") && text.includes("rr_otp_rate_limit"))
        return { rows: [{ count: ++callCount }] };
      if (text.includes("rr_otp_rate_limit")) return { rows: [] }; // CREATE TABLE DDL
      return { rows: [] };
    };
    for (let i = 1; i <= 3; i++) {
      const { status } = await sendOtp("5550009006");
      expect(status).toBe(200);
    }
    const { status: fourthStatus } = await sendOtp("5550009006");
    expect(fourthStatus).toBe(429);
  });

  it("keeps rate-limit buckets independent for each normalized phone number", async () => {
    const attemptsByPhone = new Map<string, number>();
    const rateLimitUpserts: Array<{ text: string; values: any[] }> = [];

    _pgQueryHandler = (text, values = []) => {
      if (text.includes("INSERT") && text.includes("rr_otp_rate_limit")) {
        const normalizedPhone = values[0] as string;
        const nextAttempt = (attemptsByPhone.get(normalizedPhone) ?? 0) + 1;
        attemptsByPhone.set(normalizedPhone, nextAttempt);
        rateLimitUpserts.push({ text, values });
        return { rows: [{ count: nextAttempt }] };
      }
      if (text.includes("rr_otp_rate_limit")) return { rows: [] };
      return { rows: [] };
    };

    const phoneA = "5550009010";
    for (let attempt = 0; attempt < 4; attempt++) {
      const { status } = await sendOtp(phoneA);
      expect(status).toBe(attempt < 3 ? 200 : 429);
    }

    const phoneB = "5550009011";
    const { status: phoneBStatus } = await sendOtp(phoneB);
    expect(phoneBStatus).toBe(200);

    // Both requests must key the atomic upsert with their normalized E.164 digits.
    expect(rateLimitUpserts.map((call) => call.values[0])).toEqual([
      "15550009010",
      "15550009010",
      "15550009010",
      "15550009010",
      "15550009011",
    ]);
    expect(rateLimitUpserts[0].text).toMatch(/INSERT INTO rr_otp_rate_limit \(phone,/i);
    expect(rateLimitUpserts[0].text).toMatch(/ON CONFLICT \(phone\)/i);
  });

  it("returns 200 after the window expires — DB resets count to 1 via the SQL CASE", async () => {
    // Simulate the SQL CASE branch that fires when window_start is >10 min old:
    // it resets count to 1, so the next request succeeds even after prior exhaustion.
    setRateLimitCount(1);
    const { status } = await sendOtp("5550009003");
    expect(status).toBe(200);
  });

  it("prunes inactive phone buckets older than the rate-limit window plus grace", async () => {
    setRateLimitCount(1);
    await sendOtp("5550009008");

    const rateLimitQuery = _pgCalls.find(
      (call) => call.text.includes("INSERT") && call.text.includes("rr_otp_rate_limit"),
    );
    expect(rateLimitQuery?.text).toMatch(/DELETE FROM rr_otp_rate_limit/i);
    expect(rateLimitQuery?.text).toMatch(/window_start < NOW\(\) - INTERVAL '30 minutes'/i);
    expect(rateLimitQuery?.text).toMatch(/AND phone <> \$1/i);
    expect(rateLimitQuery?.text).toMatch(/WITH pruned AS/i);
  });

  it("returns 503 and does NOT call Twilio when the rate-limit DB query fails", async () => {
    let twilioCalled = false;
    stubTwilio(async () => {
      twilioCalled = true;
      return twilioSendResponse(true);
    });
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "authtoken";
    process.env.TWILIO_VERIFY_SID = "VAtest";

    // Make the rr_otp_rate_limit upsert throw (simulates missing table or DB fault)
    _pgQueryHandler = (text) => {
      if (text.includes("rr_otp_rate_limit")) throw new Error("DB timeout");
      return { rows: [] };
    };

    const { status, body } = await sendOtp("5550009007");

    expect(status).toBe(503);
    expect(body.error).toMatch(/unavailable/i);
    expect(twilioCalled).toBe(false);
  });

  it("rate-limit 429 body carries a human-readable error string", async () => {
    setRateLimitCount(4);
    const { body } = await sendOtp("5550009004");
    expect(typeof body.error).toBe("string");
    expect((body.error as string).length).toBeGreaterThan(10);
  });

  it("enforces the limit via shared DB — every send touches rr_otp_rate_limit", async () => {
    setRateLimitCount(1);
    await sendOtp("5550009005");
    const rlCall = _pgCalls.find((c) => c.text.includes("rr_otp_rate_limit"));
    expect(rlCall).toBeTruthy();
  });

  it("SQL upsert contains the INTERVAL '10 minutes' CASE branch that resets count and window_start on expiry", async () => {
    // The entire expiry decision lives in the SQL sent to Postgres — not in JS.
    // Capture the exact query text and assert the correct predicate is present.
    // If someone removes or misstates the interval the assertion fails here,
    // even though the mock DB never executes real SQL.
    let capturedSql = "";
    _pgQueryHandler = (text) => {
      if (text.includes("INSERT") && text.includes("rr_otp_rate_limit")) {
        capturedSql = text;
        return { rows: [{ count: 1 }] };
      }
      if (text.includes("rr_otp_rate_limit")) return { rows: [] };
      return { rows: [] };
    };

    await sendOtp("5550009009");

    // Must contain the 10-minute window comparison
    expect(capturedSql).toMatch(/INTERVAL\s+'10 minutes'/i);
    // Must reset count to 1 (not just increment) when the window has expired
    expect(capturedSql).toMatch(/THEN\s+1/);
    // Must also reset window_start to NOW() so the new window begins from this request
    expect(capturedSql).toMatch(/window_start[\s\S]*?THEN\s+NOW\(\)/i);
  });

  it("returns 200 after the 10-minute window expires — previously-blocked caller is unblocked when DB resets count to 1", async () => {
    // The SQL CASE branch is what the Postgres server executes when
    // NOW() - window_start >= INTERVAL '10 minutes'; it returns count=1.
    // The SQL text assertion above confirms the branch is present; this test
    // confirms the server acts on that response correctly.
    //
    // Sequence simulated:
    //   sends 1-3  → DB returns count 1, 2, 3 → 200 each (within window)
    //   send 4     → DB returns count 4        → 429     (window exhausted)
    //   send 5     → DB returns count 1        → 200     (SQL CASE fired: window expired)
    let callCount = 0;
    const WINDOW_EXHAUSTED_AT = 4; // the request that exceeds RATE_LIMIT_MAX

    _pgQueryHandler = (text) => {
      if (text.includes("INSERT") && text.includes("rr_otp_rate_limit")) {
        callCount++;
        // After the exhausted request the SQL CASE would reset the counter
        const count = callCount <= WINDOW_EXHAUSTED_AT ? callCount : 1;
        return { rows: [{ count }] };
      }
      if (text.includes("rr_otp_rate_limit")) return { rows: [] };
      return { rows: [] };
    };

    for (let i = 1; i <= 3; i++) {
      const { status } = await sendOtp("5550009010");
      expect(status).toBe(200);
    }

    // 4th attempt — window exhausted
    const { status: blocked } = await sendOtp("5550009010");
    expect(blocked).toBe(429);

    // 5th attempt — SQL CASE reset → DB returns count=1 → must be 200
    const { status: afterExpiry } = await sendOtp("5550009010");
    expect(afterExpiry).toBe(200);
  });

  it("retries table creation on recovery — 503 on first transient failure, 200 on second when DB recovers", async () => {
    // Simulate a transient DB fault on the first CREATE TABLE attempt, then recovery.
    // While the table doesn't exist, the INSERT also throws (matching real Postgres behaviour).
    let createAttempts = 0;
    let tableExists = false;
    _pgQueryHandler = (text) => {
      if (text.includes("CREATE TABLE") && text.includes("rr_otp_rate_limit")) {
        createAttempts++;
        if (createAttempts === 1) throw new Error("transient DB error");
        tableExists = true;
        return { rows: [] };
      }
      if (text.includes("rr_otp_rate_limit")) {
        if (!tableExists) throw new Error("relation \"rr_otp_rate_limit\" does not exist");
        return { rows: [{ count: 1 }] };
      }
      return { rows: [] };
    };

    // First request: CREATE TABLE fails → INSERT throws → 503 (fail-closed)
    const { status: firstStatus } = await sendOtp("5550009008");
    expect(firstStatus).toBe(503);

    // Second request: CREATE TABLE retried and succeeds → INSERT works → 200
    const { status: secondStatus } = await sendOtp("5550009008");
    expect(secondStatus).toBe(200);

    // Confirm the CREATE TABLE was attempted at least twice (once per request until success)
    expect(createAttempts).toBeGreaterThanOrEqual(2);
  });
});
