/**
 * Phone-based auth routes — no Clerk dependency.
 * POST /api/auth/send-otp  — send OTP via Twilio Verify (SMS or saved email)
 * POST /api/auth/verify-otp — verify OTP, upsert user, return JWT
 */
import { Router } from "express";
import { Pool, type PoolClient } from "pg";
import jwt from "jsonwebtoken";
import { createHmac } from "node:crypto";
import { isValidEmailAddress, normalizeEmailAddress } from "@workspace/profile-validation";
import {
  ensureUsersEmailUniqueness,
  isUsersEmailUniquenessMigrationError,
  resetUsersEmailUniquenessForTesting,
} from "../lib/usersEmailUniqueness.js";

const router = Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.SESSION_SECRET!;
const TOMBSTONE_HMAC_KEY = process.env.ACCOUNT_TOMBSTONE_HMAC_KEY ?? JWT_SECRET;
const JWT_EXPIRY = "365d";
type OtpChannel = "sms" | "email";

// ─── OTP send-rate limiter ────────────────────────────────────────────────────
// DB-backed: 3 attempts per phone per 10-minute rolling window.
// An atomic single-statement upsert ensures correctness across multiple instances.
const RATE_LIMIT_MAX = 3;
const VERIFY_FAILURE_LIMIT = 5;
const OTP_RATE_LIMIT_WINDOW = "10 minutes";

// Keep expired buckets briefly for observability, then remove inactive phones.
// The total retention is the active rate-limit window plus a 20-minute grace.
const OTP_RATE_LIMIT_RETENTION = "30 minutes";
const FOUNDING_MEMBER_LIMIT = 5_000;
const EARLY_ADOPTER_LIMIT   = 20_000; // users 5,001 – 20,000 get 1 free year

let phoneMigrated = false;
let counterReady = false;
let earlyAdopterCounterReady = false;
let verifyRateLimitTableReady = false;

async function ensureMigration() {
  if (!phoneMigrated) {
    phoneMigrated = true;
    try {
      await pool.query(`
        DO $$ BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'rr_users_phone_key'
          ) THEN
            ALTER TABLE rr_users ADD CONSTRAINT rr_users_phone_key UNIQUE (phone);
          END IF;
        END $$;
      `);
    } catch (e) {
      console.error("auth migration — phone unique constraint:", e);
    }
    // Add founding member + subscription_active columns if they don't exist yet
    try {
      await pool.query(`
        ALTER TABLE rr_users
          ADD COLUMN IF NOT EXISTS is_founding_member       BOOLEAN     NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS subscription_active      BOOLEAN     NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS is_early_adopter         BOOLEAN     NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS early_adopter_expires_at TIMESTAMPTZ;

        CREATE TABLE IF NOT EXISTS rr_deleted_phone_tombstones (
          phone_hash TEXT PRIMARY KEY,
          deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
    } catch (e) {
      console.error("auth migration — founding/subscription columns:", e);
    }
  }

  if (!earlyAdopterCounterReady) {
    // Early-adopter counter: tracks sign-ups after founding slots are full.
    // Holds at most (EARLY_ADOPTER_LIMIT - FOUNDING_MEMBER_LIMIT) = 15 000 slots.
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rr_early_adopter_counter (
          singleton   INT PRIMARY KEY DEFAULT 1,
          taken       INT NOT NULL DEFAULT 0,
          CONSTRAINT  early_adopter_counter_singleton CHECK (singleton = 1)
        );
        INSERT INTO rr_early_adopter_counter (singleton, taken)
          SELECT 1, 0
          ON CONFLICT (singleton) DO NOTHING;
      `);
      earlyAdopterCounterReady = true;
    } catch (e) {
      console.error("auth migration — rr_early_adopter_counter:", e);
    }
  }

  if (!counterReady) {
    // Atomic founding-spot counter.  A single row stores how many spots have
    // been taken so concurrent sign-ups near the 5 000 limit stay correct.
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rr_founding_counter (
          singleton   INT PRIMARY KEY DEFAULT 1,
          taken       INT NOT NULL DEFAULT 0,
          CONSTRAINT  founding_counter_singleton CHECK (singleton = 1)
        );
        INSERT INTO rr_founding_counter (singleton, taken)
          SELECT 1, COUNT(*) FROM rr_users WHERE is_founding_member = TRUE
          ON CONFLICT (singleton) DO NOTHING;
      `);
      counterReady = true;
    } catch (e) {
      console.error("auth migration — rr_founding_counter:", e);
    }
  }

  if (!rlTableReady) {
    // Retried on every request until it succeeds (transient DB fault recovery)
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rr_otp_rate_limit (
          phone        TEXT        PRIMARY KEY,
          count        INT         NOT NULL DEFAULT 1,
          window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS rr_otp_rate_limit_window_start_idx
          ON rr_otp_rate_limit (window_start);
      `);
      rlTableReady = true;
    } catch (e) {
      console.error("auth migration — rr_otp_rate_limit table:", e);
      // rlTableReady stays false; next request will retry
    }
  }

  if (!verifyRateLimitTableReady) {
    // This is intentionally separate from the send limiter: requesting a code
    // and submitting a bad code have different abuse profiles and quotas.
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS rr_otp_verify_rate_limit (
          phone        TEXT        PRIMARY KEY,
          count        INT         NOT NULL DEFAULT 1,
          window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      verifyRateLimitTableReady = true;
    } catch (e) {
      console.error("auth migration — rr_otp_verify_rate_limit table:", e);
      // Keep retrying on later requests after transient database faults.
    }
  }
}

async function claimVerifyAttempt(phone: string): Promise<number | null> {
  const result = await pool.query(
    `INSERT INTO rr_otp_verify_rate_limit (phone, count, window_start)
     VALUES ($1, 1, NOW())
     ON CONFLICT (phone) DO UPDATE SET
       count = CASE
         WHEN NOW() - rr_otp_verify_rate_limit.window_start >= INTERVAL '${OTP_RATE_LIMIT_WINDOW}'
         THEN 1
         ELSE rr_otp_verify_rate_limit.count + 1
       END,
       window_start = CASE
         WHEN NOW() - rr_otp_verify_rate_limit.window_start >= INTERVAL '${OTP_RATE_LIMIT_WINDOW}'
         THEN NOW()
         ELSE rr_otp_verify_rate_limit.window_start
       END
     WHERE NOW() - rr_otp_verify_rate_limit.window_start >= INTERVAL '${OTP_RATE_LIMIT_WINDOW}'
        OR rr_otp_verify_rate_limit.count < $2
     RETURNING count`,
    [phone, VERIFY_FAILURE_LIMIT],
  );
  return result.rows.length ? Number(result.rows[0].count) : null;
}

async function resetVerifyFailures(phone: string): Promise<void> {
  await pool.query("DELETE FROM rr_otp_verify_rate_limit WHERE phone = $1", [phone]);
}

async function resetSendRateLimit(phone: string): Promise<void> {
  await pool.query("DELETE FROM rr_otp_rate_limit WHERE phone = $1", [phone]);
}

function canonicalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `1${digits}` : digits;
}

function phoneTombstoneHashes(phone: string): string[] {
  const canonical = canonicalPhone(phone);
  const current = createHmac("sha256", TOMBSTONE_HMAC_KEY).update(canonical).digest("hex");
  const legacyKeys = [
    JWT_SECRET,
    ...(process.env.ACCOUNT_TOMBSTONE_LEGACY_HMAC_KEYS ?? "").split(","),
  ].filter((key): key is string =>
    typeof key === "string" && key.length > 0 && key !== TOMBSTONE_HMAC_KEY,
  );
  return [
    current,
    ...legacyKeys.map((key) =>
      createHmac("sha256", key).update(canonical).digest("hex"),
    ),
  ];
}

async function lockPhone(client: PoolClient, phone: string): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    [canonicalPhone(phone)],
  );
}

async function isDeletedPhone(phone: string, db: Pool | PoolClient = pool): Promise<boolean> {
  const hashes = phoneTombstoneHashes(phone);
  const result = await db.query(
    `SELECT 1 FROM rr_deleted_phone_tombstones
     WHERE phone_hash = ANY($1::text[])
     LIMIT 1`,
    [hashes],
  );
  return result.rows.length > 0;
}

function deletedAccountResponse(res: any) {
  return res.status(410).json({
    error: "This phone number belongs to a deleted account and cannot be registered again.",
  });
}

// POST /api/auth/send-otp
router.post("/auth/send-otp", async (req, res) => {
  await ensureMigration();
  const { phone, channel: requestedChannel } = req.body;
  if (!phone) return res.status(400).json({ error: "phone is required" });
  if (requestedChannel !== undefined && requestedChannel !== "email" && requestedChannel !== "sms") {
    return res.status(400).json({ error: "channel must be sms or email" });
  }
  const channel: OtpChannel = requestedChannel === "email" ? "email" : "sms";
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) {
    return res.status(400).json({ error: "Invalid phone number" });
  }
  // Normalize to E.164: 10-digit US → +1XXXXXXXXXX, 11-digit starting with 1 → +1XXXXXXXXXX
  const normalized = digits.length === 10 ? `1${digits}` : digits;
  let destination = `+${normalized}`;

  // ── Rate limit check (atomic DB upsert — safe across multiple instances) ──
  // Increments the counter for this phone within the current 10-minute window.
  // The same statement prunes inactive phone buckets older than the window plus
  // a grace period, so the table cannot accumulate historic phone numbers.
  // When the window has expired the CASE resets both counter and window_start.
  try {
    const rlResult = await pool.query(
       `WITH pruned AS (
          DELETE FROM rr_otp_rate_limit
          WHERE window_start < NOW() - INTERVAL '${OTP_RATE_LIMIT_RETENTION}'
            AND phone <> $1
        ),
        attempt AS (
          INSERT INTO rr_otp_rate_limit (phone, count, window_start)
          VALUES ($1, 1, NOW())
          ON CONFLICT (phone) DO UPDATE SET
            count = CASE
              WHEN NOW() - rr_otp_rate_limit.window_start >= INTERVAL '${OTP_RATE_LIMIT_WINDOW}'
              THEN 1
              ELSE rr_otp_rate_limit.count + 1
            END,
            window_start = CASE
              WHEN NOW() - rr_otp_rate_limit.window_start >= INTERVAL '${OTP_RATE_LIMIT_WINDOW}'
              THEN NOW()
              ELSE rr_otp_rate_limit.window_start
            END
          RETURNING count
        )
        SELECT count FROM attempt`,
      [normalized],
    );
    const attemptCount: number = rlResult.rows[0]?.count ?? 1;
    if (attemptCount > RATE_LIMIT_MAX) {
      return res
        .status(429)
        .json({ error: "Too many code requests. Please wait 10 minutes before trying again." });
    }
  } catch (rlErr) {
    // Rate-limit check failed (table missing, DB fault, etc.) — fail closed to
    // prevent an attacker from exploiting DB downtime to bypass the limit.
    console.error("rate-limit check error:", rlErr);
    return res.status(503).json({ error: "Service temporarily unavailable. Please try again shortly." });
  }

  // Email OTPs are only sent to an address already attached to this phone
  // account. The client never supplies an email address for this endpoint.
  if (channel === "email") {
    try {
      const userResult = await pool.query(
        `SELECT email
         FROM rr_users
         WHERE phone IN ($1, $2)
         ORDER BY CASE WHEN phone = $1 THEN 0 ELSE 1 END
         LIMIT 1`,
        [normalized, digits],
      );
      const email = userResult.rows[0]?.email;
      if (typeof email !== "string" || !email.trim()) {
        return res.status(404).json({
          error: "No email address is saved for this phone number. Try SMS or sign in another way.",
        });
      }
      destination = email.trim();
    } catch (err) {
      console.error("email OTP account lookup error:", err);
      return res.status(503).json({ error: "Service temporarily unavailable. Please try again shortly." });
    }
  }


  const sid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const verifySid = process.env.TWILIO_VERIFY_SID;

  try {
    if (sid && authToken && verifySid) {
      // Twilio Verify path — POST to /Verifications to *initiate* the OTP.
      // Twilio generates and delivers the code via SMS automatically.
      // (/VerificationCheck is only used in verify-otp to *check* a submitted code.)
        const resp = await fetch(
          `https://verify.twilio.com/v2/Services/${verifySid}/Verifications`,
          {
            method: "POST",
            headers: {
              Authorization: "Basic " + Buffer.from(`${sid}:${authToken}`).toString("base64"),
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ To: destination, Channel: channel }).toString(),
          }
        );
      if (!resp.ok) {
        let twilioCode: number | undefined;
        try {
          const errJson: any = await resp.json();
          twilioCode = errJson?.code;
          console.error("Twilio send error:", JSON.stringify({ status: resp.status, body: errJson }));
        } catch {
          console.error("Twilio send error: non-JSON response, status", resp.status);
        }
        // 20003 = auth failure (bad credentials)
        // 21608 = trial account — destination number not verified
        // 21612 = carrier does not support this channel
        // 21614 = invalid mobile number
        // 60200 = invalid parameter
        if (resp.status === 429 || twilioCode === 20429) {
          return res.status(429).json({ error: "Too many attempts — wait 10 minutes and try again." });
        }
        return res.status(502).json({
          error: `We couldn't send a code by ${channel === "email" ? "email" : "SMS"} — please contact support.`,
          code: twilioCode,
        });
      }
    } else {
      // No Twilio credentials — dev path
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      // Keep the dev-only OTP table bounded without turning each send into an
      // unbounded delete. Re-check the stale predicate in the outer DELETE so
      // a concurrently refreshed row cannot be removed after the subquery
      // selected it.
      await pool.query(`
        DELETE FROM rr_phone_otp
        WHERE id IN (
          SELECT id
          FROM rr_phone_otp
          WHERE used = TRUE OR expires_at <= NOW()
          ORDER BY expires_at ASC, id ASC
          LIMIT 500
        )
        AND (used = TRUE OR expires_at <= NOW())
      `);
      await pool.query(
        `INSERT INTO rr_phone_otp (phone, code, expires_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (phone) DO UPDATE
         SET code = $2, expires_at = $3, used = FALSE`,
        [normalized, code, expiresAt]
      );
      console.log(`\n📱 ${channel.toUpperCase()} OTP for ${destination}: ${code}\n`);
    }

    res.json({ sent: true });
  } catch (err) {
    console.error("send-otp error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/auth/verify-otp
router.post("/auth/verify-otp", async (req, res) => {
  await ensureMigration();
  const { phone, code, name, channel: requestedChannel } = req.body;
  if (!phone || !code) return res.status(400).json({ error: "phone and code are required" });
  if (requestedChannel !== undefined && requestedChannel !== "email" && requestedChannel !== "sms") {
    return res.status(400).json({ error: "channel must be sms or email" });
  }
  const channel: OtpChannel = requestedChannel === "email" ? "email" : "sms";
  const digits = String(phone).replace(/\D/g, "");
  const normalized = digits.length === 10 ? `1${digits}` : digits;
  let destination = `+${normalized}`;
  let accountPhone = normalized;

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const verifySid = process.env.TWILIO_VERIFY_SID;

  const tombstoneClient = await pool.connect();
  let tombstoneTransactionStarted = false;
  try {
    await tombstoneClient.query("BEGIN");
    tombstoneTransactionStarted = true;
    await lockPhone(tombstoneClient, normalized);
    if (await isDeletedPhone(normalized, tombstoneClient)) {
      await tombstoneClient.query("ROLLBACK");
      tombstoneTransactionStarted = false;
      return deletedAccountResponse(res);
    }
    await tombstoneClient.query("COMMIT");
    tombstoneTransactionStarted = false;
  } catch (error) {
    if (tombstoneTransactionStarted) {
      await tombstoneClient.query("ROLLBACK").catch(() => {});
    }
    console.error("verify-otp tombstone check error:", error);
    return res.status(503).json({ error: "Service temporarily unavailable. Please try again shortly." });
  } finally {
    tombstoneClient.release();
  }

  try {
    // Atomically reserve an attempt before contacting Twilio. This prevents
    // parallel requests from racing past the limit across server instances.
    // Approved codes delete the row below, leaving only rejected attempts.
    const attemptCount = await claimVerifyAttempt(normalized);
    if (attemptCount === null) {
      return res
        .status(429)
        .json({ error: "Too many invalid code attempts. Please wait 10 minutes before trying again." });
    }

    // Master bypass for testing — only accepted outside production
    const isBypass = String(code) === "000000" && process.env.NODE_ENV !== "production";

    // Resolve the persisted account representation before completing either
    // channel. Onboarding historically stored 10-digit numbers while Twilio
    // uses 11-digit E.164 digits, so the final UPDATE must use the row's value.
    const accountResult = await pool.query(
      `SELECT phone, email
       FROM rr_users
       WHERE phone IN ($1, $2)
       ORDER BY CASE WHEN phone = $1 THEN 0 ELSE 1 END
       LIMIT 1`,
      [normalized, digits],
    );
    const account = accountResult.rows[0];
    if (typeof account?.phone === "string" && account.phone) {
      accountPhone = account.phone;
    }

    if (channel === "email") {
      const email = account?.email;
      if (typeof email !== "string" || !email.trim()) {
        return res.status(404).json({
          error: "No email address is saved for this phone number. Try SMS or sign in another way.",
        });
      }
      destination = email.trim();
    }

    if (!isBypass) {
      if (sid && authToken && verifySid) {
        const resp = await fetch(
          `https://verify.twilio.com/v2/Services/${verifySid}/VerificationCheck`,
          {
            method: "POST",
            headers: {
              Authorization: "Basic " + Buffer.from(`${sid}:${authToken}`).toString("base64"),
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ To: destination, Code: String(code) }).toString(),
          }
        );
        const data: any = await resp.json();
        console.log("Twilio VerificationCheck response:", JSON.stringify({ status: resp.status, data }));
        if (!resp.ok || data.status !== "approved") {
          const reason = data?.message || data?.status || "unknown";
          console.error(`Twilio verify failed for +${normalized}: ${reason}`);
          if (attemptCount >= VERIFY_FAILURE_LIMIT) {
            return res
              .status(429)
              .json({ error: "Too many invalid code attempts. Please wait 10 minutes before trying again." });
          }
          return res.status(400).json({ error: "Invalid or expired code", detail: reason });
        }
      } else {
        // Dev mode: check local DB
        const otpResult = await pool.query(
          `SELECT id FROM rr_phone_otp
           WHERE phone = $1 AND code = $2 AND expires_at > NOW() AND used = FALSE
           ORDER BY created_at DESC LIMIT 1`,
          [normalized, String(code)]
        );
        if (!otpResult.rows.length) {
          if (attemptCount >= VERIFY_FAILURE_LIMIT) {
            return res
              .status(429)
              .json({ error: "Too many invalid code attempts. Please wait 10 minutes before trying again." });
          }
          return res.status(400).json({ error: "Invalid or expired code" });
        }
        await pool.query("UPDATE rr_phone_otp SET used = TRUE WHERE id = $1", [otpResult.rows[0].id]);
      }
    }

    // The check was approved (or explicitly bypassed in development), so the
    // next typo starts a new consecutive-failure streak and a future code
    // request is not blocked by sends that happened before verification.
    await Promise.all([
      resetVerifyFailures(normalized),
      resetSendRateLimit(normalized),
    ]);

    let user: any;

    const isBypassSignIn = isBypass && !name;

    if (name || isBypassSignIn) {
      const client = await pool.connect();
      let transactionStarted = false;
      try {
        await client.query("BEGIN");
        transactionStarted = true;
        await lockPhone(client, normalized);
        if (await isDeletedPhone(normalized, client)) {
          await client.query("ROLLBACK");
          transactionStarted = false;
          return deletedAccountResponse(res);
        }

        // Sign-up path — atomically claim a founding spot (if any remain).
        const slotResult = await client.query(
          `UPDATE rr_founding_counter
           SET taken = taken + 1
           WHERE singleton = 1 AND taken < $1
           RETURNING taken`,
          [FOUNDING_MEMBER_LIMIT],
        );
        const isFoundingMember = slotResult.rows.length > 0;

        let isEarlyAdopter = false;
        if (!isFoundingMember) {
          const eaSlot = await client.query(
            `UPDATE rr_early_adopter_counter
             SET taken = taken + 1
             WHERE singleton = 1 AND taken < $1
             RETURNING taken`,
            [EARLY_ADOPTER_LIMIT - FOUNDING_MEMBER_LIMIT],
          );
          isEarlyAdopter = eaSlot.rows.length > 0;
        }
        const earlyAdopterExpiresAt = isEarlyAdopter
          ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
          : null;

        const result = await client.query(
          `INSERT INTO rr_users
             (name, phone, phone_verified, is_founding_member, is_early_adopter, early_adopter_expires_at)
           VALUES ($1, $2, TRUE, $3, $4, $5)
           ON CONFLICT (phone) DO UPDATE SET
             name = EXCLUDED.name,
             phone_verified = TRUE,
             is_founding_member = rr_users.is_founding_member OR EXCLUDED.is_founding_member,
             is_early_adopter = rr_users.is_early_adopter OR EXCLUDED.is_early_adopter,
             early_adopter_expires_at = COALESCE(rr_users.early_adopter_expires_at, EXCLUDED.early_adopter_expires_at)
           RETURNING id, name, phone, is_founding_member, subscription_active,
                     is_early_adopter, early_adopter_expires_at`,
          [String(name ?? "Rager").trim() || "Rager", accountPhone,
           isFoundingMember, isEarlyAdopter, earlyAdopterExpiresAt],
        );
        user = result.rows[0];
        await client.query("COMMIT");
        transactionStarted = false;
        foundingCache = null;
      } catch (transactionError) {
        if (transactionStarted) {
          await client.query("ROLLBACK").catch(() => {});
        }
        throw transactionError;
      } finally {
        client.release();
      }
    } else {
      // Sign-in: must have existing account
      const result = await pool.query(
        `UPDATE rr_users SET phone_verified = TRUE WHERE phone = $1
         RETURNING id, name, phone, is_founding_member, subscription_active,
                   is_early_adopter, early_adopter_expires_at`,
        [accountPhone]
      );
      if (!result.rows.length) {
        return res.status(404).json({ error: "No account found for that number. Please sign up first." });
      }
      user = result.rows[0];
    }

    const isFoundingMember    = user.is_founding_member ?? false;
    const subscriptionActive  = user.subscription_active ?? false;
    const earlyAdopterActive  = (user.is_early_adopter ?? false) &&
      user.early_adopter_expires_at &&
      new Date(user.early_adopter_expires_at) > new Date();
    const isPremium = isFoundingMember || subscriptionActive || !!earlyAdopterActive;

    const token = jwt.sign(
      { userId: user.id, phone: user.phone, name: user.name,
        isFoundingMember, isEarlyAdopter: user.is_early_adopter ?? false, isPremium },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    res.json({ token, user: { ...user, isFoundingMember,
      isEarlyAdopter: user.is_early_adopter ?? false, isPremium } });
  } catch (err) {
    console.error("verify-otp error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// ─── POST /api/auth/register — instant signup, no verification ───────────────
router.post("/auth/register", async (req, res) => {
  await ensureMigration();

  const {
    firstName, lastName, nickname, email, phone,
    country, state, age, occupation,
  } = req.body;

  if (!firstName?.trim()) return res.status(400).json({ error: "First name is required" });
  const normalizedEmail = normalizeEmailAddress(email);
  if (!normalizedEmail) return res.status(400).json({ error: "Email is required" });
  if (!isValidEmailAddress(normalizedEmail)) {
    return res.status(400).json({ error: "A valid email address is required" });
  }
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length < 7)  return res.status(400).json({ error: "Valid phone number is required" });

  // The display name Karen uses: nickname if given, otherwise first name
  const displayName = nickname?.trim() || String(firstName).trim();

  let client: PoolClient | undefined;
  let registrationTransactionStarted = false;
  try {
    // Fail closed: no account write may begin until the database invariant is
    // active, even when registration is the first request after startup.
    await ensureUsersEmailUniqueness(pool);

    // Add demographic columns if they don't exist yet
    await pool.query(`
      ALTER TABLE rr_users
        ADD COLUMN IF NOT EXISTS last_name   TEXT,
        ADD COLUMN IF NOT EXISTS nickname    TEXT,
        ADD COLUMN IF NOT EXISTS country     TEXT,
        ADD COLUMN IF NOT EXISTS state       TEXT,
        ADD COLUMN IF NOT EXISTS age         INT,
        ADD COLUMN IF NOT EXISTS occupation  TEXT;
    `).catch(() => {}); // ignore if already exist

    client = await pool.connect();
    await client.query("BEGIN");
    registrationTransactionStarted = true;
    await lockPhone(client, digits);
    if (await isDeletedPhone(digits, client)) {
      await client.query("ROLLBACK");
      registrationTransactionStarted = false;
      return deletedAccountResponse(res);
    }

    // Atomically claim a founding spot if any remain (race-free counter).
    const slotResult = await client.query(
      `UPDATE rr_founding_counter
       SET taken = taken + 1
       WHERE singleton = 1 AND taken < $1
       RETURNING taken`,
      [FOUNDING_MEMBER_LIMIT]
    );
    const isFoundingMember = slotResult.rows.length > 0;

    // If no founding slot, try an early-adopter slot (users 5,001 – 20,000).
    let isEarlyAdopter = false;
    if (!isFoundingMember) {
      const eaSlot = await client.query(
        `UPDATE rr_early_adopter_counter
         SET taken = taken + 1
         WHERE singleton = 1 AND taken < $1
         RETURNING taken`,
        [EARLY_ADOPTER_LIMIT - FOUNDING_MEMBER_LIMIT]
      );
      isEarlyAdopter = eaSlot.rows.length > 0;
    }
    const earlyAdopterExpiresAt = isEarlyAdopter
      ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      : null;

    // Upsert by phone — same phone gets their account back on reinstall
    const result = await client.query(
      `INSERT INTO rr_users
         (name, email, phone, phone_verified, last_name, nickname, country, state, age, occupation,
          is_founding_member, is_early_adopter, early_adopter_expires_at)
       VALUES ($1,$2,$3,TRUE,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (phone) DO UPDATE SET
         name       = EXCLUDED.name,
         email      = EXCLUDED.email,
         last_name  = COALESCE(EXCLUDED.last_name,  rr_users.last_name),
         nickname   = COALESCE(EXCLUDED.nickname,   rr_users.nickname),
         country    = COALESCE(EXCLUDED.country,    rr_users.country),
         state      = COALESCE(EXCLUDED.state,      rr_users.state),
         age        = COALESCE(EXCLUDED.age,        rr_users.age),
         occupation = COALESCE(EXCLUDED.occupation, rr_users.occupation),
         is_founding_member        = rr_users.is_founding_member OR EXCLUDED.is_founding_member,
         is_early_adopter          = rr_users.is_early_adopter   OR EXCLUDED.is_early_adopter,
         early_adopter_expires_at  = COALESCE(rr_users.early_adopter_expires_at, EXCLUDED.early_adopter_expires_at)
       RETURNING id, name, phone, email, is_founding_member, subscription_active,
                 is_early_adopter, early_adopter_expires_at`,
      [displayName, normalizedEmail, digits,
       lastName?.trim() || null, nickname?.trim() || null,
       country?.trim() || null, state?.trim() || null,
       age ? Number(age) : null, occupation?.trim() || null,
       isFoundingMember, isEarlyAdopter, earlyAdopterExpiresAt]
    );

    const user = result.rows[0];
    await client.query("COMMIT");
    registrationTransactionStarted = false;
    foundingCache = null; // bust cache so /stats/founding reflects new count

    const foundingFlag        = user.is_founding_member ?? false;
    const subscriptionActive  = user.subscription_active ?? false;
    const earlyAdopterActive  = (user.is_early_adopter ?? false) &&
      user.early_adopter_expires_at &&
      new Date(user.early_adopter_expires_at) > new Date();
    const isPremium = foundingFlag || subscriptionActive || !!earlyAdopterActive;

    const token = jwt.sign(
      { userId: user.id, phone: user.phone, name: user.name,
        isFoundingMember: foundingFlag, isEarlyAdopter: user.is_early_adopter ?? false,
        isPremium },
      JWT_SECRET,
      { expiresIn: "3650d" } // 10 years — they never sign in again
    );

    res.json({
      token,
      user: { id: user.id, name: user.name, phone: user.phone,
              email: user.email, isFoundingMember: foundingFlag,
              isEarlyAdopter: user.is_early_adopter ?? false, isPremium },
    });
  } catch (err: any) {
    if (client && registrationTransactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }
    if (isUsersEmailUniquenessMigrationError(err)) {
      console.error("register blocked — email uniqueness unavailable:", err);
      return res.status(503).json({
        error: "Signup is temporarily unavailable. Try again shortly.",
      });
    }
    if (err.code === "23505") {
      return res.status(409).json({ error: "Email already in use" });
    }
    console.error("register error:", err);
    res.status(500).json({ error: "Could not create account" });
  } finally {
    client?.release();
  }
});

// ─── GET /api/stats/founding — no auth required ──────────────────────────────
let foundingCache: { spotsTaken: number; ts: number } | null = null;
const FOUNDING_CACHE_TTL_MS = 60_000;

router.get("/stats/founding", async (_req, res) => {
  try {
    const now = Date.now();
    if (!foundingCache || now - foundingCache.ts > FOUNDING_CACHE_TTL_MS) {
      // Read from the atomic counter — O(1) and consistent with allocations.
      const result = await pool.query(
        `SELECT COALESCE(taken, 0) AS taken FROM rr_founding_counter WHERE singleton = 1`
      );
      foundingCache = { spotsTaken: Number(result.rows[0]?.taken ?? 0), ts: now };
    }
    const { spotsTaken } = foundingCache;
    const spotsLeft = Math.max(0, FOUNDING_MEMBER_LIMIT - spotsTaken);
    res.json({
      spotsTotal: FOUNDING_MEMBER_LIMIT,
      spotsTaken,
      spotsLeft,
      isOpen: spotsLeft > 0,
    });
  } catch (err) {
    console.error("founding stats error:", err);
    res.status(500).json({ error: "Could not fetch founding stats" });
  }
});

export default router;

let rlTableReady = false;

/** Exported for test teardown only — never call in production code. */
export function resetMigrationStateForTesting() {
  phoneMigrated = false;
  counterReady = false;
  earlyAdopterCounterReady = false;
  rlTableReady = false;
  verifyRateLimitTableReady = false;
  resetUsersEmailUniquenessForTesting();
}
