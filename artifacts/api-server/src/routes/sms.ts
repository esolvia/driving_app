// POST /api/sms/quote — text a Rager quote to a friend after a trip.
//
// Fire-and-forget by design: the mobile client does NOT wait on this response
// (the UI closes immediately). One attempt, hard 10s timeout, no retries.
//
// Abuse protection: the endpoint sends paid SMS through the project's Twilio
// account, so it requires a signed-in user (same JWT scheme as /users) and
// applies in-memory rate limits per user and per destination number.
//
// Requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER
// (the Twilio number the text is sent FROM).
import { Router, type IRouter } from "express";
import jwt from "jsonwebtoken";
import { Pool } from "pg";
import { openai } from "@workspace/integrations-openai-ai-server";

const router: IRouter = Router();

const JWT_SECRET = process.env.SESSION_SECRET!;

const MAX_QUOTE_CHARS = 400;
const MAX_NAME_CHARS = 40;

// ─── Auth middleware (same contract as routes/users.ts) ─────────────────────
function requireAuth(req: any, res: any, next: any) {
  const header = req.headers.authorization as string | undefined;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const decoded = jwt.verify(header.slice(7), JWT_SECRET) as { userId: number };
    req.userId = decoded.userId;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

// ─── In-memory rate limiter ──────────────────────────────────────────────────
// Sliding one-hour window. In-memory is acceptable here: the worst case after
// a restart is a fresh window, and the endpoint is already auth-gated.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_USER = 5; // texts per user per hour
const MAX_PER_DEST = 3; // texts to one number per hour (all users combined)
const sendLog = new Map<string, number[]>();

function allow(key: string, max: number): boolean {
  const now = Date.now();
  const recent = (sendLog.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= max) {
    sendLog.set(key, recent);
    return false;
  }
  recent.push(now);
  sendLog.set(key, recent);
  return true;
}

/**
 * Ask the AI to pick the single best quote of the trip. Falls back to the
 * last quote on any failure — this must never block the send for long.
 */
async function pickBestQuote(quotes: string[]): Promise<string> {
  if (quotes.length === 1) return quotes[0];
  const fallback = quotes[quotes.length - 1];
  try {
    const numbered = quotes.map((q, i) => `${i + 1}. ${q}`).join("\n");
    const completion = await openai.chat.completions.create(
      {
        model: "gpt-5.4-mini",
        messages: [
          {
            role: "user",
            content:
              `Below are lines a sassy in-car navigator character said during one road trip. ` +
              `Pick the single funniest, most memorable line to text to the driver's friend. ` +
              `Reply with ONLY the number of that line, nothing else.\n\n${numbered}`,
          },
        ],
        max_completion_tokens: 8,
      },
      { timeout: 8_000 },
    );
    const n = parseInt(completion.choices[0]?.message?.content?.trim() ?? "", 10);
    if (Number.isInteger(n) && n >= 1 && n <= quotes.length) return quotes[n - 1];
    return fallback;
  } catch {
    return fallback;
  }
}

router.post("/sms/quote", requireAuth, async (req: any, res) => {
  const { phone, quote, quotes, characterName } = req.body ?? {};

  if (!phone) return res.status(400).json({ error: "phone is required" });
  // Accept either quotes: string[] (AI picks the best) or legacy quote: string
  const pool: string[] = (Array.isArray(quotes) ? quotes : [quote])
    .filter((q: unknown): q is string => typeof q === "string" && !!q.trim())
    .map((q: string) => q.trim().slice(0, MAX_QUOTE_CHARS))
    .slice(0, 50);
  if (pool.length === 0) {
    return res.status(400).json({ error: "quote is required" });
  }

  const digits = String(phone).replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) {
    return res.status(400).json({ error: "Invalid phone number" });
  }
  // Normalize to E.164: 10-digit US → +1XXXXXXXXXX, 11-digit starting with 1 → +1XXXXXXXXXX
  const normalized = digits.length === 10 ? `1${digits}` : digits;
  if (!normalized.startsWith("1")) {
    return res.status(400).json({ error: "Invalid phone number" });
  }

  if (!allow(`u:${req.userId}`, MAX_PER_USER) || !allow(`d:${normalized}`, MAX_PER_DEST)) {
    return res.status(429).json({ error: "Too many texts — try again later" });
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const fromNumber = process.env.TWILIO_PHONE_NUMBER;
  if (!accountSid || !authToken || !fromNumber) {
    return res.status(503).json({ error: "SMS not configured" });
  }

  const name =
    typeof characterName === "string" && characterName.trim()
      ? characterName.trim().slice(0, MAX_NAME_CHARS)
      : "my navigator";
  const bestQuote = await pickBestQuote(pool);
  const body =
    `\u{1F92C} "${bestQuote}"\n\n` +
    `— ${name}, riding shotgun on Shotgun Navigator`;

  // Single attempt, hard timeout, no retry — a failed text is simply dropped.
  try {
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(`${accountSid}:${authToken}`).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          To: `+${normalized}`,
          From: fromNumber,
          Body: body,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      console.error(`sms/quote twilio error ${resp.status}: ${detail.slice(0, 300)}`);
      return res.status(502).json({ error: "SMS send failed" });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("sms/quote send error:", err instanceof Error ? err.message : err);
    return res.status(502).json({ error: "SMS send failed" });
  }
});

// ─── Quote of the Day (#quote-of-day) ────────────────────────────────────────
// A friends list that can hold ANYONE — platform member or not. Each friend is
// just a name + phone number owned by the user. When the quote-of-the-day text
// goes to a number that has no Shotgun Navigator account, the message gets a
// signup pitch with both app-store links appended.

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const APP_STORE_IOS = "https://apps.apple.com/app/id6798103855";
const APP_STORE_ANDROID = "https://play.google.com/store/apps/details?id=com.roadrage.navigator";
const MAX_SUBJECT_CHARS = 80;
const MAX_MESSAGE_CHARS = 600;

let friendsTableReady: Promise<void> | null = null;
function ensureFriendsTable(): Promise<void> {
  if (!friendsTableReady) {
    friendsTableReady = pool
      .query(
        `CREATE TABLE IF NOT EXISTS rr_quote_friends (
           id BIGSERIAL PRIMARY KEY,
           user_id INTEGER NOT NULL REFERENCES rr_users(id) ON DELETE CASCADE,
           name TEXT NOT NULL,
           phone TEXT NOT NULL,
           created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
           UNIQUE (user_id, phone)
         )`,
      )
      .then(async () => {
        // Older instances may have created the table without the FK — add the
        // cascade so account deletion never orphans saved contact PII.
        await pool
          .query(
            `DO $$ BEGIN
               IF NOT EXISTS (
                 SELECT 1 FROM pg_constraint WHERE conname = 'rr_quote_friends_user_fk'
               ) AND NOT EXISTS (
                 SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'rr_quote_friends'::regclass AND contype = 'f'
               ) THEN
                 DELETE FROM rr_quote_friends WHERE user_id NOT IN (SELECT id FROM rr_users);
                 ALTER TABLE rr_quote_friends
                   ADD CONSTRAINT rr_quote_friends_user_fk
                   FOREIGN KEY (user_id) REFERENCES rr_users(id) ON DELETE CASCADE;
               END IF;
             END $$;`,
          )
          .catch(() => {});
      })
      .catch((err) => {
        friendsTableReady = null;
        throw err;
      });
  }
  return friendsTableReady;
}

/** Normalize any phone-ish input to 10 US digits, or null when invalid. */
function tenDigits(phone: unknown): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return null;
}

/** True when this phone number belongs to a registered platform user. */
async function isPlatformUser(digits10: string): Promise<boolean> {
  try {
    const r = await pool.query(
      `SELECT 1 FROM rr_users
       WHERE RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
       LIMIT 1`,
      [digits10],
    );
    return (r.rowCount ?? 0) > 0;
  } catch {
    // On lookup failure assume member — better to omit the pitch than spam one.
    return true;
  }
}

router.get("/quote-friends", requireAuth, async (req: any, res) => {
  try {
    await ensureFriendsTable();
    const r = await pool.query(
      `SELECT id, name, phone FROM rr_quote_friends WHERE user_id = $1 ORDER BY name ASC`,
      [req.userId],
    );
    const friends = await Promise.all(
      r.rows.map(async (f: any) => ({
        id: Number(f.id),
        name: f.name,
        phone: f.phone,
        onPlatform: await isPlatformUser(f.phone),
      })),
    );
    res.json({ friends });
  } catch (err) {
    console.error("quote-friends list error:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "Could not load friends" });
  }
});

router.post("/quote-friends", requireAuth, async (req: any, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, MAX_NAME_CHARS) : "";
  const digits = tenDigits(req.body?.phone);
  if (!name) return res.status(400).json({ error: "name is required" });
  if (!digits) return res.status(400).json({ error: "Enter a valid 10-digit phone number" });
  try {
    await ensureFriendsTable();
    const r = await pool.query(
      `INSERT INTO rr_quote_friends (user_id, name, phone) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, phone) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, name, phone`,
      [req.userId, name, digits],
    );
    const f = r.rows[0];
    res.json({ friend: { id: Number(f.id), name: f.name, phone: f.phone, onPlatform: await isPlatformUser(f.phone) } });
  } catch (err) {
    console.error("quote-friends add error:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "Could not save friend" });
  }
});

router.delete("/quote-friends/:id", requireAuth, async (req: any, res) => {
  try {
    await ensureFriendsTable();
    await pool.query(`DELETE FROM rr_quote_friends WHERE id = $1 AND user_id = $2`, [
      Number(req.params.id) || 0,
      req.userId,
    ]);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "Could not remove friend" });
  }
});

/**
 * POST /api/sms/pick-quote — preview step: the AI picks the single best line
 * of the day from the client's collected quotes and suggests a subject line.
 * Never blocks hard: any AI failure falls back to the most recent quote.
 */
router.post("/sms/pick-quote", requireAuth, async (req: any, res) => {
  // Rate-limit the AI preview too — it's a paid OpenAI call. Generous enough
  // for real use (each open of the sheet costs one), hostile to loops.
  if (!allow(`pick:${req.userId}`, 20)) {
    return res.status(429).json({ error: "Too many previews — try again later" });
  }
  const pool_: string[] = (Array.isArray(req.body?.quotes) ? req.body.quotes : [])
    .filter((q: unknown): q is string => typeof q === "string" && !!q.trim())
    .map((q: string) => q.trim().slice(0, MAX_QUOTE_CHARS))
    .slice(0, 50);
  if (pool_.length === 0) return res.status(400).json({ error: "quotes is required" });
  const characterName =
    typeof req.body?.characterName === "string" && req.body.characterName.trim()
      ? req.body.characterName.trim().slice(0, MAX_NAME_CHARS)
      : "My navigator";

  const fallback = pool_[pool_.length - 1];
  let best = fallback;
  let subject = `${characterName}'s line of the day`;
  try {
    const numbered = pool_.map((q, i) => `${i + 1}. ${q}`).join("\n");
    const completion = await openai.chat.completions.create(
      {
        model: "gpt-5.4-mini",
        messages: [
          {
            role: "user",
            content:
              `Below are lines an in-car AI companion named ${characterName} said today. ` +
              `Pick the single funniest, most shareable line, and write a short punchy ` +
              `text-message subject line (max 8 words) teasing it. ` +
              `Reply in EXACTLY this format and nothing else:\n` +
              `LINE: <number>\nSUBJECT: <subject>\n\n${numbered}`,
          },
        ],
        max_completion_tokens: 60,
      },
      { timeout: 8_000 },
    );
    const out = completion.choices[0]?.message?.content ?? "";
    const n = parseInt(/LINE:\s*(\d+)/i.exec(out)?.[1] ?? "", 10);
    if (Number.isInteger(n) && n >= 1 && n <= pool_.length) best = pool_[n - 1];
    const subj = /SUBJECT:\s*(.+)/i.exec(out)?.[1]?.trim();
    if (subj) subject = subj.slice(0, MAX_SUBJECT_CHARS);
  } catch {
    // fall back silently
  }
  res.json({ quote: best, subject });
});

/**
 * POST /api/sms/quote-of-day — send the (possibly edited) quote of the day to
 * a saved friend. Non-member recipients get the signup pitch appended.
 */
router.post("/sms/quote-of-day", requireAuth, async (req: any, res) => {
  const friendId = Number(req.body?.friendId) || 0;
  const subject =
    typeof req.body?.subject === "string" ? req.body.subject.trim().slice(0, MAX_SUBJECT_CHARS) : "";
  const message =
    typeof req.body?.message === "string" ? req.body.message.trim().slice(0, MAX_MESSAGE_CHARS) : "";
  if (!friendId) return res.status(400).json({ error: "friendId is required" });
  if (!message) return res.status(400).json({ error: "message is required" });

  try {
    await ensureFriendsTable();
    const r = await pool.query(
      `SELECT id, name, phone FROM rr_quote_friends WHERE id = $1 AND user_id = $2`,
      [friendId, req.userId],
    );
    if (r.rowCount === 0) return res.status(404).json({ error: "Friend not found" });
    const friend = r.rows[0];
    const normalized = `1${friend.phone}`;

    if (!allow(`u:${req.userId}`, MAX_PER_USER) || !allow(`d:${normalized}`, MAX_PER_DEST)) {
      return res.status(429).json({ error: "Too many texts — try again later" });
    }

    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const fromNumber = process.env.TWILIO_PHONE_NUMBER;
    if (!accountSid || !authToken || !fromNumber) {
      return res.status(503).json({ error: "SMS not configured" });
    }

    const onPlatform = await isPlatformUser(friend.phone);
    let body = subject ? `${subject}\n\n${message}` : message;
    if (!onPlatform) {
      body +=
        `\n\n—\nWant a friend like this riding shotgun on YOUR drives? ` +
        `Get Shotgun Navigator and pick your own drive-along companion:\n` +
        `\u{1F34E} iPhone: ${APP_STORE_IOS}\n` +
        `\u{1F916} Android: ${APP_STORE_ANDROID}`;
    }

    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization:
            "Basic " + Buffer.from(`${accountSid}:${authToken}`).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          To: `+${normalized}`,
          From: fromNumber,
          Body: body,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      console.error(`sms/quote-of-day twilio error ${resp.status}: ${detail.slice(0, 300)}`);
      return res.status(502).json({ error: "SMS send failed" });
    }
    res.json({ ok: true, invited: !onPlatform });
  } catch (err) {
    console.error("sms/quote-of-day error:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "SMS send failed" });
  }
});

export default router;
