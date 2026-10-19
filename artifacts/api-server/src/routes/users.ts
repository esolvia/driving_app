/**
 * Users, enemies, and insults routes for Road Rage.
 * Auth: custom JWT (signed with SESSION_SECRET) — no Clerk dependency.
 */
import { Router } from "express";
import { Pool, type PoolClient } from "pg";
import jwt from "jsonwebtoken";
import { createHmac } from "node:crypto";
import { openai } from "@workspace/integrations-openai-ai-server";
import { isValidEmailAddress, normalizeEmailAddress } from "@workspace/profile-validation";
import {
  ensureUsersEmailUniqueness,
  isUsersEmailUniquenessMigrationError,
} from "../lib/usersEmailUniqueness.js";
import { deleteAllCompanionPortraits } from "../lib/portraitStorage";

// ─── Expo push notification helper ───────────────────────────────────────────
// Sends a push to a single Expo push token. Fire-and-forget — failures are
// logged but never bubble up to callers.
async function sendExpoPush(
  pushToken: string,
  title: string,
  body: string,
): Promise<void> {
  if (!pushToken?.startsWith("ExponentPushToken[")) return;
  try {
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ to: pushToken, title, body, sound: "default" }),
    });
  } catch (err) {
    console.error("Expo push send error:", err);
  }
}

// ─── One-time migration for push_token and profile columns ───────────────────
let columnsMigrated = false;
async function ensureColumns(pool: Pool) {
  if (columnsMigrated) return;
  try {
    await pool.query(`
      ALTER TABLE rr_users
        ADD COLUMN IF NOT EXISTS push_token TEXT,
        ADD COLUMN IF NOT EXISTS first_name TEXT,
        ADD COLUMN IF NOT EXISTS last_name   TEXT,
        ADD COLUMN IF NOT EXISTS nickname    TEXT,
        ADD COLUMN IF NOT EXISTS country     TEXT,
        ADD COLUMN IF NOT EXISTS state       TEXT,
        ADD COLUMN IF NOT EXISTS age         INT,
        ADD COLUMN IF NOT EXISTS occupation  TEXT;

      CREATE TABLE IF NOT EXISTS rr_deleted_phone_tombstones (
        phone_hash TEXT PRIMARY KEY,
        deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    columnsMigrated = true;
  } catch (e) {
    console.error("users migration — columns:", e);
    // columnsMigrated stays false so the next request retries
  }
}

// ─── One-time migration for the pokes table ──────────────────────────────────
// Friends poke each other; the poke is DELIVERED by the recipient's own
// companion (their character speaks it on their app), so the row only stores
// who poked whom plus an optional note — no pre-generated message.
let pokesMigrated = false;
async function ensurePokesTable(pool: Pool) {
  if (pokesMigrated) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rr_pokes (
        id           SERIAL PRIMARY KEY,
        sender_id    INTEGER NOT NULL REFERENCES rr_users(id) ON DELETE CASCADE,
        recipient_id INTEGER NOT NULL REFERENCES rr_users(id) ON DELETE CASCADE,
        note         TEXT,
        delivered    BOOLEAN NOT NULL DEFAULT FALSE,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    pokesMigrated = true;
  } catch (e) {
    console.error("users migration — pokes table:", e);
    // pokesMigrated stays false so the next request retries
  }
}

const router = Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.SESSION_SECRET!;
const configuredTombstoneHmacKey = process.env.ACCOUNT_TOMBSTONE_HMAC_KEY;
if (!configuredTombstoneHmacKey) {
  throw new Error("ACCOUNT_TOMBSTONE_HMAC_KEY is required for deleted-account protection");
}
const TOMBSTONE_HMAC_KEY: string = configuredTombstoneHmacKey;

function canonicalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `1${digits}` : digits;
}

function phoneTombstoneHash(phone: string): string {
  return createHmac("sha256", TOMBSTONE_HMAC_KEY).update(canonicalPhone(phone)).digest("hex");
}

async function lockPhone(client: PoolClient, phone: string): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    [canonicalPhone(phone)],
  );
}

// Run the column migration eagerly at module load so the schema is ready before
// any request arrives — ensures PATCH /api/users/profile is safe even for databases
// that predate the demographic columns (first_name, last_name, nickname, etc.).
ensureColumns(pool).catch((e) => console.error("users startup migration failed:", e));
ensureUsersEmailUniqueness(pool).catch((e) =>
  console.error("users startup migration — email uniqueness:", e),
);
ensurePokesTable(pool).catch((e) => console.error("pokes startup migration failed:", e));

// ─── Auth middleware ──────────────────────────────────────────────────────────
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

// ─── User profile ─────────────────────────────────────────────────────────────

// POST /api/users/push-token — store/update the device's Expo push token
router.post("/users/push-token", requireAuth, async (req: any, res) => {
  await ensureColumns(pool);
  const { token } = req.body;
  if (!token || typeof token !== "string") {
    return res.status(400).json({ error: "token is required" });
  }
  try {
    await pool.query(
      "UPDATE rr_users SET push_token = $1 WHERE id = $2",
      [token, req.userId],
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// POST /api/users/profile — update name/username (legacy single-field editor)
router.post("/users/profile", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  const { name, username } = req.body;
  try {
    const result = await pool.query(
      `UPDATE rr_users SET
         name = COALESCE($1, name),
         username = COALESCE($2, username)
       WHERE id = $3
       RETURNING id, name, phone, username, is_founding_member`,
      [name || null, username || null, myId],
    );
    if (!result.rows.length) return res.status(404).json({ error: "User not found" });
    const updatedUser = result.rows[0];
    // Re-issue the JWT so the token payload reflects the updated name immediately.
    // The client stores this token and uses it as the offline fallback — without
    // this, the old name stays frozen in the JWT until the driver logs out.
    // isFoundingMember is included so founding status isn't lost from the payload.
    const freshToken = jwt.sign(
      {
        userId: updatedUser.id,
        name: updatedUser.name,
        phone: updatedUser.phone,
        isFoundingMember: updatedUser.is_founding_member ?? false,
        isPremium: (updatedUser.is_founding_member ?? false) || (updatedUser.subscription_active ?? false),
      },
      JWT_SECRET,
      { expiresIn: "365d" },
    );
    res.json({ ...updatedUser, token: freshToken });
  } catch (err: any) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "Username already taken" });
    }
    res.status(500).json({ error: "DB error" });
  }
});

// PATCH /api/users/profile — update extended profile fields
router.patch("/users/profile", requireAuth, async (req: any, res) => {
  const { firstName, lastName, nickname, country, state, age, occupation, email } = req.body;

  if (firstName !== undefined && !String(firstName ?? "").trim()) {
    return res.status(400).json({ error: "First name cannot be blank" });
  }

  if (email !== undefined) {
    if (!isValidEmailAddress(email)) {
      return res.status(400).json({ error: "A valid email address is required" });
    }
  }

  try {
    await Promise.all([
      ensureColumns(pool),
      ensureUsersEmailUniqueness(pool),
    ]);

    // Fetch current values so we can fill in anything not sent
    const cur = await pool.query(
      `SELECT name, first_name, last_name, nickname, email, country, state, age, occupation
       FROM rr_users WHERE id = $1`,
      [req.userId],
    );
    if (!cur.rows.length) return res.status(404).json({ error: "User not found" });
    const c = cur.rows[0];

    // Apply incoming values (undefined = keep current; empty string = clear)
    const newFirstName  = firstName   !== undefined ? (String(firstName).trim()   || null) : c.first_name;
    const newLastName   = lastName    !== undefined ? (String(lastName).trim()    || null) : c.last_name;
    const newNickname   = nickname    !== undefined ? (String(nickname).trim()    || null) : c.nickname;
    const newCountry    = country     !== undefined ? (String(country).trim()     || null) : c.country;
    const newState      = state       !== undefined ? (String(state).trim()       || null) : c.state;
    const newAge        = age         !== undefined ? (age !== null && age !== "" ? Number(age) : null) : c.age;
    const newOccupation = occupation  !== undefined ? (String(occupation).trim()  || null) : c.occupation;
    const newEmail      = email       !== undefined ? normalizeEmailAddress(email)         : c.email;

    // Re-derive display name: nickname wins over firstName, falls back to existing name
    const newName = newNickname || newFirstName || c.name;

    const result = await pool.query(
      `UPDATE rr_users SET
         first_name = $1,
         last_name  = $2,
         nickname   = $3,
         country    = $4,
         state      = $5,
         age        = $6,
         occupation = $7,
         name       = $8,
         email      = $9
       WHERE id = $10
       RETURNING id, name, first_name, last_name, nickname, email, phone,
                 country, state, age, occupation, is_founding_member, subscription_active`,
      [newFirstName, newLastName, newNickname, newCountry, newState,
       newAge, newOccupation, newName, newEmail, req.userId],
    );

    const updated = result.rows[0];
    // Re-issue JWT so the offline fallback reflects the new display name
    const updatedFoundingMember = updated.is_founding_member ?? false;
    const updatedIsPremium = updatedFoundingMember || (updated.subscription_active ?? false);
    const freshToken = jwt.sign(
      { userId: updated.id, name: updated.name, phone: updated.phone,
        isFoundingMember: updatedFoundingMember, isPremium: updatedIsPremium },
      JWT_SECRET,
      { expiresIn: "365d" },
    );
    res.json({ ...updated, token: freshToken });
  } catch (err: any) {
    if (isUsersEmailUniquenessMigrationError(err)) {
      console.error("profile PATCH blocked — email uniqueness unavailable:", err);
      return res.status(503).json({
        error: "Profile updates are temporarily unavailable. Try again shortly.",
      });
    }
    if (err.code === "23505") {
      return res.status(409).json({ error: "Email already in use" });
    }
    console.error("profile PATCH error:", err);
    res.status(500).json({ error: "DB error" });
  }
});

// GET /api/users/me — get current user
router.get("/users/me", requireAuth, async (req: any, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM rr_users WHERE id = $1",
      [req.userId],
    );
    if (!result.rows.length) return res.status(404).json({ error: "Not found" });
    res.json(result.rows[0]);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// GET /api/users/search?q= — find users by name/username/phone
router.get("/users/search", requireAuth, async (req: any, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return res.json([]);
  try {
    const result = await pool.query(
      `SELECT id, name, username FROM rr_users
       WHERE id != $1
         AND (
           name ILIKE $2
           OR username ILIKE $2
           OR phone ILIKE $2
         )
       LIMIT 10`,
      [req.userId, `%${q}%`],
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// ─── Enemies ──────────────────────────────────────────────────────────────────

// GET /api/enemies — list accepted enemies
router.get("/enemies", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    const result = await pool.query(
      `SELECT e.id, e.status, e.created_at,
              u.id AS enemy_id, u.name AS enemy_name, u.username AS enemy_username,
              (SELECT COUNT(*) FROM rr_insults i
               WHERE i.recipient_id = $1 AND i.sender_id = u.id) AS insults_received,
              (SELECT COUNT(*) FROM rr_insults i
               WHERE i.sender_id = $1 AND i.recipient_id = u.id) AS insults_sent
       FROM rr_enemies e
       JOIN rr_users u ON (
         CASE WHEN e.user_id = $1 THEN e.enemy_id ELSE e.user_id END = u.id
       )
       WHERE (e.user_id = $1 OR e.enemy_id = $1)
         AND e.status = 'accepted'
       ORDER BY e.created_at DESC`,
      [myId],
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// GET /api/enemies/requests — pending requests sent TO me
router.get("/enemies/requests", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    const result = await pool.query(
      `SELECT e.id, e.created_at, u.id AS sender_id, u.name AS sender_name
       FROM rr_enemies e
       JOIN rr_users u ON e.user_id = u.id
       WHERE e.enemy_id = $1 AND e.status = 'pending'
       ORDER BY e.created_at DESC`,
      [myId],
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// POST /api/enemies — send enemy request
router.post("/enemies", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  const { enemyId } = req.body;
  if (!enemyId) return res.status(400).json({ error: "enemyId is required" });
  if (Number(enemyId) === myId)
    return res.status(400).json({ error: "You can't be your own enemy" });

  try {
    const result = await pool.query(
      `INSERT INTO rr_enemies (user_id, enemy_id, status)
       VALUES ($1, $2, 'pending')
       ON CONFLICT (user_id, enemy_id) DO NOTHING
       RETURNING *`,
      [myId, enemyId],
    );
    if (!result.rows.length) {
      return res.status(409).json({ error: "Already requested" });
    }

    // Notify the target that someone wants to be their enemy
    await ensureColumns(pool);
    const [senderRow, targetRow] = await Promise.all([
      pool.query("SELECT name FROM rr_users WHERE id = $1", [myId]),
      pool.query("SELECT push_token FROM rr_users WHERE id = $1", [enemyId]),
    ]);
    const senderName = senderRow.rows[0]?.name ?? "Someone";
    const targetToken = targetRow.rows[0]?.push_token as string | undefined;
    if (targetToken) {
      sendExpoPush(
        targetToken,
        "New friend request 👋",
        `${senderName} wants to be your friend on Shotgun Navigator.`,
      ).catch(() => {});
    }

    res.json(result.rows[0]);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// PUT /api/enemies/:id/accept — accept a pending request
router.put("/enemies/:id/accept", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    const result = await pool.query(
      `UPDATE rr_enemies SET status = 'accepted'
       WHERE id = $1 AND enemy_id = $2 AND status = 'pending'
       RETURNING *`,
      [req.params.id, myId],
    );
    if (!result.rows.length)
      return res.status(404).json({ error: "Request not found" });

    // Notify the original requester that their enemy request was accepted
    await ensureColumns(pool);
    const enemyRow = result.rows[0];
    const [acceptorRow, requesterRow] = await Promise.all([
      pool.query("SELECT name FROM rr_users WHERE id = $1", [myId]),
      pool.query("SELECT push_token FROM rr_users WHERE id = $1", [enemyRow.user_id]),
    ]);
    const acceptorName = acceptorRow.rows[0]?.name ?? "Someone";
    const requesterToken = requesterRow.rows[0]?.push_token as string | undefined;
    if (requesterToken) {
      sendExpoPush(
        requesterToken,
        "Friend request accepted! 🎉",
        `${acceptorName} accepted your friend request. Go poke them.`,
      ).catch(() => {});
    }

    res.json(enemyRow);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// DELETE /api/enemies/:id — remove enemy
router.delete("/enemies/:id", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    await pool.query(
      `DELETE FROM rr_enemies
       WHERE id = $1 AND (user_id = $2 OR enemy_id = $2)`,
      [req.params.id, myId],
    );
    res.json({ removed: true });
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// POST /api/enemies/:id/insult — Karen generates and stores an insult
router.post("/enemies/:id/insult", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  const enemyRelId = Number(req.params.id);
  const { customAngle } = req.body;

  try {
    const enemyRel = await pool.query(
      `SELECT e.id, u.id AS enemy_id, u.name AS enemy_name
       FROM rr_enemies e
       JOIN rr_users u ON (
         CASE WHEN e.user_id = $1 THEN e.enemy_id ELSE e.user_id END = u.id
       )
       WHERE e.id = $2
         AND (e.user_id = $1 OR e.enemy_id = $1)
         AND e.status = 'accepted'`,
      [myId, enemyRelId],
    );

    if (!enemyRel.rows.length)
      return res.status(404).json({ error: "Enemy not found" });

    const { enemy_id: recipientId, enemy_name: enemyName } = enemyRel.rows[0];

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM rr_insults
       WHERE sender_id = $1 AND recipient_id = $2 AND created_at >= $3`,
      [myId, recipientId, today],
    );
    if (Number(countResult.rows[0].count) >= 3) {
      return res.status(429).json({ error: "Karen needs a break. 3 insults/day max." });
    }

    const senderResult = await pool.query(
      "SELECT name FROM rr_users WHERE id = $1",
      [myId],
    );
    const senderName = senderResult.rows[0]?.name ?? "someone";

    const prompt = customAngle
      ? `You are Karen, an extremely petty and foul-mouthed road rage navigator. 
         Your friend ${senderName} has a specific message for their enemy ${enemyName}: "${customAngle}".
         Write ONE short, devastating, R-rated insult to ${enemyName} based on this angle. 
         Be crude, personal, and funny. 1-3 sentences max. No emojis.`
      : `You are Karen, an extremely petty and foul-mouthed road rage navigator.
         ${senderName} wants to insult their enemy ${enemyName}.
         Write ONE short, devastating, R-rated insult to ${enemyName}.
         Be crude, creative, and funny. 1-3 sentences max. No emojis.`;

    const completion = await openai.chat.completions.create({
      model: "gpt-5.4-mini",
      messages: [{ role: "user", content: prompt }],
      max_completion_tokens: 100,
    });

    const message =
      completion.choices[0]?.message?.content?.trim() ?? "Your face is a GPS error.";

    const insultResult = await pool.query(
      `INSERT INTO rr_insults (sender_id, recipient_id, message)
       VALUES ($1, $2, $3) RETURNING *`,
      [myId, recipientId, message],
    );

    // Fire push notification to recipient (non-blocking)
    await ensureColumns(pool);
    const recipientRow = await pool.query(
      "SELECT push_token FROM rr_users WHERE id = $1",
      [recipientId],
    );
    const recipientToken = recipientRow.rows[0]?.push_token as string | undefined;
    if (recipientToken) {
      const truncated = message.length > 80 ? message.slice(0, 77) + "…" : message;
      sendExpoPush(recipientToken, `${senderName} says…`, truncated).catch(() => {});
    }

    res.json({ insult: insultResult.rows[0], message });
  } catch (err) {
    console.error("Insult error:", err);
    res.status(500).json({ error: "Karen had a stroke. Try again." });
  }
});

// ─── Pokes ────────────────────────────────────────────────────────────────────

// POST /api/enemies/:id/poke — poke a friend. The poke text itself is NOT
// generated here: the recipient's own companion character delivers it on
// their app (via the friend_poke quip event), so we only store sender + note.
router.post("/enemies/:id/poke", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  const relId = Number(req.params.id);
  const rawNote = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  if (rawNote.length > 200)
    return res.status(400).json({ error: "Note too long (200 characters max)" });
  const note = rawNote || null;

  try {
    await ensurePokesTable(pool);
    const rel = await pool.query(
      `SELECT e.id, u.id AS friend_id, u.name AS friend_name
       FROM rr_enemies e
       JOIN rr_users u ON (
         CASE WHEN e.user_id = $1 THEN e.enemy_id ELSE e.user_id END = u.id
       )
       WHERE e.id = $2
         AND (e.user_id = $1 OR e.enemy_id = $1)
         AND e.status = 'accepted'`,
      [myId, relId],
    );
    if (!rel.rows.length)
      return res.status(404).json({ error: "Friend not found" });

    const { friend_id: recipientId, friend_name: friendName } = rel.rows[0];

    // Rate limit + insert atomically: an advisory lock on the (sender,
    // recipient) pair serializes concurrent pokes so the 10/day cap can't be
    // raced past by parallel requests.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const client = await pool.connect();
    let pokeRow: any;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
        myId,
        recipientId,
      ]);
      const countResult = await client.query(
        `SELECT COUNT(*) FROM rr_pokes
         WHERE sender_id = $1 AND recipient_id = $2 AND created_at >= $3`,
        [myId, recipientId, today],
      );
      if (Number(countResult.rows[0].count) >= 10) {
        await client.query("ROLLBACK");
        return res
          .status(429)
          .json({ error: `Easy there — you've poked ${friendName} enough for one day.` });
      }
      const insertResult = await client.query(
        `INSERT INTO rr_pokes (sender_id, recipient_id, note)
         VALUES ($1, $2, $3) RETURNING *`,
        [myId, recipientId, note],
      );
      await client.query("COMMIT");
      pokeRow = insertResult.rows[0];
    } catch (txErr) {
      await client.query("ROLLBACK").catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }

    const senderResult = await pool.query(
      "SELECT name FROM rr_users WHERE id = $1",
      [myId],
    );
    const senderName = senderResult.rows[0]?.name ?? "A friend";

    // Push so the friend opens the app — where their companion delivers it.
    await ensureColumns(pool);
    const recipientRow = await pool.query(
      "SELECT push_token FROM rr_users WHERE id = $1",
      [recipientId],
    );
    const recipientToken = recipientRow.rows[0]?.push_token as string | undefined;
    if (recipientToken) {
      sendExpoPush(
        recipientToken,
        `👋 ${senderName} poked you!`,
        "Open Shotgun Navigator — your companion has something to say about it.",
      ).catch(() => {});
    }

    res.json({ poke: pokeRow, friendName });
  } catch (err) {
    console.error("Poke error:", err);
    res.status(500).json({ error: "Poke failed. Try again." });
  }
});

// GET /api/pokes/pending — undelivered pokes for the current user
router.get("/pokes/pending", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    await ensurePokesTable(pool);
    const result = await pool.query(
      `SELECT p.id, p.note, p.created_at, u.name AS sender_name
       FROM rr_pokes p
       JOIN rr_users u ON p.sender_id = u.id
       WHERE p.recipient_id = $1 AND p.delivered = FALSE
       ORDER BY p.created_at ASC`,
      [myId],
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// PUT /api/pokes/:id/delivered — atomically CLAIM a poke for delivery.
// `claimed` is true only for the ONE caller that flipped delivered — a
// second device (or a foreground/interval race) gets claimed:false and must
// NOT speak the poke. This is the only double-delivery guard that works
// across devices.
router.put("/pokes/:id/delivered", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    const result = await pool.query(
      `UPDATE rr_pokes SET delivered = TRUE
       WHERE id = $1 AND recipient_id = $2 AND delivered = FALSE
       RETURNING id`,
      [req.params.id, myId],
    );
    res.json({ ok: true, claimed: result.rows.length > 0 });
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// ─── Inbox ────────────────────────────────────────────────────────────────────

// GET /api/insults/pending — undelivered insults for current user
router.get("/insults/pending", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    const result = await pool.query(
      `SELECT i.id, i.message, i.created_at, u.name AS sender_name
       FROM rr_insults i
       JOIN rr_users u ON i.sender_id = u.id
       WHERE i.recipient_id = $1 AND i.delivered = FALSE
       ORDER BY i.created_at ASC`,
      [myId],
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// PUT /api/insults/:id/delivered — mark as delivered
router.put("/insults/:id/delivered", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  try {
    await pool.query(
      "UPDATE rr_insults SET delivered = TRUE WHERE id = $1 AND recipient_id = $2",
      [req.params.id, myId],
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "DB error" });
  }
});

// ─── Account deletion ─────────────────────────────────────────────────────────

async function verifyAccountDeletionCascades() {
  const foreignKeys = await pool.query(`
    SELECT child_namespace.nspname AS child_schema,
           child.relname AS child_table,
           con.conname AS constraint_name,
           con.confdeltype AS delete_action
      FROM pg_constraint con
      JOIN pg_class child
        ON child.oid = con.conrelid
      JOIN pg_namespace child_namespace
        ON child_namespace.oid = child.relnamespace
     WHERE con.contype = 'f'
       AND con.confrelid = TO_REGCLASS('public.rr_users')
  `);

  const unsafeForeignKey = foreignKeys.rows.find(
    (row) => row.delete_action !== "c",
  );
  if (unsafeForeignKey) {
    throw new Error(
      `Unsafe account-deletion foreign key: ${unsafeForeignKey.child_schema}.${unsafeForeignKey.child_table}.${unsafeForeignKey.constraint_name}`,
    );
  }

  // The catalog scan above catches every FK that exists. This reviewed
  // ownership inventory additionally catches a user-owned column whose FK is
  // missing entirely. Optional tables are enforced as soon as they exist.
  const expectedRelationships = await pool.query(`
    WITH expected(table_name, column_name, required) AS (
      VALUES
        ('rr_enemies', 'user_id', TRUE),
        ('rr_enemies', 'enemy_id', TRUE),
        ('rr_insults', 'sender_id', TRUE),
        ('rr_insults', 'recipient_id', TRUE),
        ('rr_pokes', 'sender_id', FALSE),
        ('rr_pokes', 'recipient_id', FALSE),
        ('rr_companion_profile', 'user_id', FALSE),
        ('rr_companion_memory', 'user_id', FALSE),
        ('rr_quote_friends', 'user_id', FALSE),
        ('rr_trips', 'user_id', FALSE)
    )
    SELECT expected.table_name,
           expected.column_name,
           expected.required,
           child.oid IS NOT NULL AS table_exists,
           COALESCE(
             BOOL_OR(
               con.confrelid = TO_REGCLASS('public.rr_users')
               AND con.confdeltype = 'c'
             ),
             FALSE
           ) AS has_delete_cascade
      FROM expected
      LEFT JOIN pg_class child
        ON child.oid = TO_REGCLASS('public.' || expected.table_name)
      LEFT JOIN pg_attribute attribute
        ON attribute.attrelid = child.oid
       AND attribute.attname = expected.column_name
       AND NOT attribute.attisdropped
      LEFT JOIN pg_constraint con
        ON con.conrelid = child.oid
       AND con.contype = 'f'
       AND attribute.attnum = ANY(con.conkey)
     GROUP BY expected.table_name,
              expected.column_name,
              expected.required,
              child.oid
  `);

  const unsafeRelationship = expectedRelationships.rows.find((row) => {
    const tableMustExist = row.required === true || row.required === "t";
    const tableExists = row.table_exists === true || row.table_exists === "t";
    const hasDeleteCascade =
      row.has_delete_cascade === true || row.has_delete_cascade === "t";
    return (tableMustExist && !tableExists) || (tableExists && !hasDeleteCascade);
  });

  if (unsafeRelationship) {
    throw new Error(
      `Unsafe account-deletion relationship: ${unsafeRelationship.table_name}.${unsafeRelationship.column_name}`,
    );
  }
}

// DELETE /api/users/me — permanently delete the authenticated user's account.
// FK cascades remove related data. A keyed phone fingerprint is retained in a
// separate tombstone table solely to prevent silent account re-creation.
router.delete("/users/me", requireAuth, async (req: any, res) => {
  const myId = req.userId;
  await ensureColumns(pool);
  const client = await pool.connect();
  try {
    await verifyAccountDeletionCascades();
    await client.query("BEGIN");
    const initialUser = await client.query(
      "SELECT phone FROM rr_users WHERE id = $1",
      [myId],
    );
    if (!initialUser.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "User not found" });
    }

    const phone = String(initialUser.rows[0].phone ?? "");
    if (phone) {
      // All account creation and deletion paths take this lock before touching
      // the user row, closing the tombstone-check/account-write race.
      await lockPhone(client, phone);
    }

    const lockedUser = await client.query(
      "SELECT phone FROM rr_users WHERE id = $1 FOR UPDATE",
      [myId],
    );
    if (!lockedUser.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "User not found" });
    }

    if (phone) {
      await client.query(
        `INSERT INTO rr_deleted_phone_tombstones (phone_hash)
         VALUES ($1)
         ON CONFLICT (phone_hash) DO UPDATE SET deleted_at = NOW()`,
        [phoneTombstoneHash(phone)],
      );
    }
    await deleteAllCompanionPortraits(myId);
    await client.query("DELETE FROM rr_users WHERE id = $1", [myId]);
    await client.query("COMMIT");
    res.json({ deleted: true });
  } catch (err) {
    await Promise.resolve(client.query("ROLLBACK")).catch(() => {});
    console.error("delete account error:", err);
    res.status(500).json({ error: "DB error" });
  } finally {
    client.release();
  }
});

export default router;
