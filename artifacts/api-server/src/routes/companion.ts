/**
 * Companion profile and memory routes.
 *
 * GET  /api/companion/profile          — fetch current user's profile (creates a neutral default if none)
 * PUT  /api/companion/profile          — save profile settings
 * POST /api/companion/memory/update    — summarise a trip's turns and upsert into memory
 * DELETE /api/companion/memory         — wipe the current user's memory and trip count
 *
 * Auth: custom JWT (same pattern as users.ts / auth.ts).
 */

import { Router } from "express";
import { Pool } from "pg";
import jwt from "jsonwebtoken";
import { openai } from "@workspace/integrations-openai-ai-server";
import {
  NEUTRAL_DEFAULTS,
  KID_SAFE_CHARACTER_TYPES,
  buildCompanionSystemPrompt,
  sampleQuoteUserPrompt,
  VALID_CHARACTER_TYPES,
  type CompanionProfile,
  type ProfanityLevel,
  type SexualContentLevel,
  type ReplyLength,
} from "./openai/persona";
import { prettifyDuoText } from "./openai/duoSpeech";
import { hasActiveRevenueCatPremiumEntitlement } from "../lib/revenuecat";
import { sanitizeStoredPortraitUrl } from "../lib/portraitUrls";
import {
  companionPortraitExists,
  deleteCompanionPortrait,
  saveCompanionPortrait,
} from "../lib/portraitStorage";

const router = Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.SESSION_SECRET!;

// ─── Auth middleware ──────────────────────────────────────────────────────────

function requireAuth(req: any, res: any, next: any) {
  const header = req.headers.authorization as string | undefined;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const decoded = jwt.verify(header.slice(7), JWT_SECRET) as {
      userId: number;
      isFoundingMember?: boolean;
      isPremium?: boolean;
    };
    req.userId = decoded.userId;
    req.isFoundingMember = decoded.isFoundingMember ?? false;
    // isPremium is true for founding members and active RevenueCat subscribers.
    // Fall back to isFoundingMember for older JWTs that predate this field.
    req.isPremium = decoded.isPremium ?? decoded.isFoundingMember ?? false;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

// ─── DB migration ─────────────────────────────────────────────────────────────

let tablesReady = false;

export async function ensureCompanionTables() {
  if (tablesReady) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rr_companion_profile (
        user_id             INT         PRIMARY KEY REFERENCES rr_users(id) ON DELETE CASCADE,
        character_type      TEXT        NOT NULL DEFAULT 'buddy',
        cultural_voice      TEXT        NOT NULL DEFAULT 'american',
        sex                 TEXT        NOT NULL DEFAULT 'female',
        age_bracket         TEXT        NOT NULL DEFAULT 'middle',
        personality_dial    INT         NOT NULL DEFAULT 100 CHECK (personality_dial BETWEEN 0 AND 100),
        tone_dial           INT         NOT NULL DEFAULT 80  CHECK (tone_dial BETWEEN 0 AND 100),
        profanity_level     TEXT        NOT NULL DEFAULT 'mild',
        sexual_content_level TEXT       NOT NULL DEFAULT 'none',
        frequency_dial      INT         NOT NULL DEFAULT 100 CHECK (frequency_dial BETWEEN 0 AND 100),
        companion_name      TEXT        NOT NULL DEFAULT 'Buddy',
        portrait_url        TEXT,
        wizard_completed    BOOLEAN     NOT NULL DEFAULT false,
        companion_selected_at TIMESTAMPTZ,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      -- Migration: add wizard_completed to existing tables that pre-date this column.
      ALTER TABLE rr_companion_profile ADD COLUMN IF NOT EXISTS wizard_completed BOOLEAN NOT NULL DEFAULT false;
      -- Records that the driver deliberately finished companion selection.
      -- It lets us distinguish that choice from the old auto-created Karen row.
      ALTER TABLE rr_companion_profile ADD COLUMN IF NOT EXISTS companion_selected_at TIMESTAMPTZ;
      -- Rows completed through the existing wizard are deliberate choices, including Karen.
      UPDATE rr_companion_profile
         SET companion_selected_at = COALESCE(updated_at, NOW())
       WHERE wizard_completed = true
         AND companion_selected_at IS NULL;
      -- Migration: add speak_language to existing tables that pre-date this column.
      ALTER TABLE rr_companion_profile ADD COLUMN IF NOT EXISTS speak_language TEXT NOT NULL DEFAULT 'en';
      ALTER TABLE rr_companion_profile ADD COLUMN IF NOT EXISTS ethnicity TEXT NOT NULL DEFAULT 'white';
      -- Migration: driver's preferred reply length from the get-to-know-you interview.
      ALTER TABLE rr_companion_profile ADD COLUMN IF NOT EXISTS reply_length TEXT NOT NULL DEFAULT 'medium';
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rr_companion_memory (
        user_id         INT         PRIMARY KEY REFERENCES rr_users(id) ON DELETE CASCADE,
        memory_summary  TEXT        NOT NULL DEFAULT '',
        trip_count      INT         NOT NULL DEFAULT 0,
        last_updated    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS rr_companion_memory_epoch (
        user_id         INT         PRIMARY KEY REFERENCES rr_users(id) ON DELETE CASCADE,
        reset_epoch     INT         NOT NULL DEFAULT 0 CHECK (reset_epoch >= 0),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    // Migration: store structured interview Q&A so the driver can review/edit answers.
    await pool.query(`
      ALTER TABLE rr_companion_profile ADD COLUMN IF NOT EXISTS interview_answers JSONB NOT NULL DEFAULT '[]'::jsonb;
    `);
    tablesReady = true;
  } catch (err) {
    console.error("companion tables migration error:", err);
    // tablesReady stays false so we retry on the next request
  }
}

// ─── Shared helper ────────────────────────────────────────────────────────────

type CompanionProfileQueryer = {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
};

function neutralProfileValues(userId: number): Array<string | number> {
  return [
    userId,
    NEUTRAL_DEFAULTS.character_type,
    NEUTRAL_DEFAULTS.cultural_voice,
    NEUTRAL_DEFAULTS.sex,
    NEUTRAL_DEFAULTS.age_bracket,
    NEUTRAL_DEFAULTS.personality_dial,
    NEUTRAL_DEFAULTS.tone_dial,
    NEUTRAL_DEFAULTS.profanity_level,
    NEUTRAL_DEFAULTS.sexual_content_level,
    NEUTRAL_DEFAULTS.frequency_dial,
    NEUTRAL_DEFAULTS.companion_name,
  ];
}

async function migrateLegacyAutoCreatedKaren(
  queryer: CompanionProfileQueryer,
  userId: number,
  existingRow?: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const row = existingRow ?? (
    await queryer.query(
      `SELECT * FROM rr_companion_profile WHERE user_id = $1`,
      [userId],
    )
  ).rows[0];
  if (!row || !isLegacyAutoCreatedKaren(row)) return row ?? null;

  // The full predicate is repeated in SQL to keep a concurrent explicit save
  // from being overwritten between the read and update.
  const migrated = await queryer.query(
    `UPDATE rr_companion_profile
        SET character_type = $2,
            cultural_voice = $3,
            sex = $4,
            age_bracket = $5,
            personality_dial = $6,
            tone_dial = $7,
            profanity_level = $8,
            sexual_content_level = $9,
            frequency_dial = $10,
            companion_name = $11,
            updated_at = NOW()
      WHERE user_id = $1
        AND wizard_completed = false
        AND companion_selected_at IS NULL
        AND character_type = 'karen'
        AND cultural_voice = 'american'
        AND sex = 'female'
        AND age_bracket = 'middle'
        AND personality_dial = 100
        AND tone_dial = 80
        AND profanity_level = 'unhinged'
        AND sexual_content_level = 'none'
        AND frequency_dial = 100
        AND companion_name = 'Karen'
      RETURNING *`,
    neutralProfileValues(userId),
  );
  if (migrated.rows[0]) return migrated.rows[0];
  // A concurrent explicit save may have set companion_selected_at after our
  // read. Return that winning row instead of serving the stale placeholder.
  return (
    await queryer.query(
      `SELECT * FROM rr_companion_profile WHERE user_id = $1`,
      [userId],
    )
  ).rows[0] ?? row;
}

/**
 * Fetch the companion profile for a user, auto-creating a NEUTRAL default
 * row (never Karen) when none exists yet. Exported so rage.ts routes can
 * reuse it.
 */
export async function getCompanionProfile(userId: number): Promise<CompanionProfile> {
  await ensureCompanionTables();

  const existing = await pool.query(
    `SELECT * FROM rr_companion_profile WHERE user_id = $1`,
    [userId],
  );

  if (existing.rows.length) {
    const row = await migrateLegacyAutoCreatedKaren(
      pool,
      userId,
      existing.rows[0],
    );
    return rowToProfile(row);
  }

  // Auto-create neutral defaults. Values are passed explicitly (not left to
  // DB column defaults) so pre-existing tables whose columns still default to
  // the legacy Karen values can never produce a Karen placeholder row.
  const inserted = await pool.query(
    `INSERT INTO rr_companion_profile
       (user_id, character_type, cultural_voice, sex, age_bracket,
        personality_dial, tone_dial, profanity_level, sexual_content_level,
        frequency_dial, companion_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
     RETURNING *`,
    neutralProfileValues(userId),
  );
  return rowToProfile(inserted.rows[0]);
}

/** Exact fingerprint of the pre-wizard auto-created Karen placeholder. */
export function isLegacyAutoCreatedKaren(row: Record<string, unknown>): boolean {
  return (
    row.wizard_completed !== true &&
    row.companion_selected_at == null &&
    row.character_type === 'karen' &&
    row.cultural_voice === 'american' &&
    row.sex === 'female' &&
    row.age_bracket === 'middle' &&
    Number(row.personality_dial) === 100 &&
    Number(row.tone_dial) === 80 &&
    row.profanity_level === 'unhinged' &&
    row.sexual_content_level === 'none' &&
    Number(row.frequency_dial) === 100 &&
    row.companion_name === 'Karen'
  );
}

/**
 * Fetch the memory summary for a user (returns null when none exists yet).
 * Exported so rage.ts routes can optionally pull memory.
 */
export async function getCompanionMemory(userId: number): Promise<string | null> {
  await ensureCompanionTables();
  const result = await pool.query(
    `SELECT memory_summary FROM rr_companion_memory WHERE user_id = $1`,
    [userId],
  );
  const summary = result.rows[0]?.memory_summary?.trim();
  return summary || null;
}

// ─── Row → profile mapper ─────────────────────────────────────────────────────

function rowToProfile(row: any): CompanionProfile {
  const character_type = row.character_type ?? NEUTRAL_DEFAULTS.character_type;
  const kidSafe = KID_SAFE_CHARACTER_TYPES.includes(character_type);
  // Kid-safe invariant on read: normalize legacy rows that were persisted with
  // unsafe levels (before the write-time clamp existed) so they always read
  // back as none/none.
  const profanity_level = (kidSafe
    ? 'none'
    : (row.profanity_level ?? NEUTRAL_DEFAULTS.profanity_level)) as ProfanityLevel;
  const sexual_content_level = (kidSafe
    ? 'none'
    : (row.sexual_content_level ?? NEUTRAL_DEFAULTS.sexual_content_level)) as SexualContentLevel;
  return {
    user_id: row.user_id,
    character_type,
    cultural_voice: row.cultural_voice ?? NEUTRAL_DEFAULTS.cultural_voice,
    sex: row.sex ?? NEUTRAL_DEFAULTS.sex,
    age_bracket: row.age_bracket ?? NEUTRAL_DEFAULTS.age_bracket,
    personality_dial: Number(row.personality_dial ?? NEUTRAL_DEFAULTS.personality_dial),
    tone_dial: Number(row.tone_dial ?? NEUTRAL_DEFAULTS.tone_dial),
    profanity_level,
    sexual_content_level,
    frequency_dial: Number(row.frequency_dial ?? NEUTRAL_DEFAULTS.frequency_dial),
    companion_name: row.companion_name ?? NEUTRAL_DEFAULTS.companion_name,
    portrait_url: sanitizeStoredPortraitUrl(row.portrait_url),
    ethnicity: row.ethnicity ?? 'white',
    speak_language: row.speak_language ?? 'en',
    wizard_completed: Boolean(row.wizard_completed),
    reply_length: (VALID_REPLY_LENGTHS.includes(row.reply_length) ? row.reply_length : 'medium') as ReplyLength,
  };
}

// ─── Validation helpers ───────────────────────────────────────────────────────

const VALID_PROFANITY: ProfanityLevel[] = ['none', 'mild', 'medium', 'heavy', 'unhinged'];
const VALID_ETHNICITIES = ['black', 'white', 'east_asian', 'south_asian', 'latino', 'middle_eastern', 'native_american'];
const VALID_SPEAK_LANGUAGES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'zh', 'ja', 'ko', 'ar', 'hi', 'nl'];
const VALID_SEXUAL: SexualContentLevel[] = ['none', 'mild', 'medium', 'explicit'];
const VALID_REPLY_LENGTHS: string[] = ['short', 'medium', 'long'];

function clampDial(value: unknown): number | undefined {
  const n = Number(value);
  if (Number.isNaN(n)) return undefined;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function parseMemoryResetEpoch(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

// ─── GET /api/companion/profile ───────────────────────────────────────────────

router.get("/companion/profile", requireAuth, async (req: any, res) => {
  try {
    const profile = await getCompanionProfile(req.userId);

    // Read memory and its reset fence under the same per-user lock used by
    // update/delete so Settings never receives a pre-delete summary paired
    // with a post-delete epoch (or the reverse).
    const client = await pool.connect();
    let memory = { memory_summary: "", trip_count: 0 };
    let resetEpoch = 0;
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('rr_companion_memory' || $1::text))",
        [req.userId],
      );
      const memRow = await client.query(
        `SELECT memory_summary, trip_count FROM rr_companion_memory WHERE user_id = $1`,
        [req.userId],
      );
      const epochRow = await client.query(
        `SELECT reset_epoch FROM rr_companion_memory_epoch WHERE user_id = $1`,
        [req.userId],
      );
      memory = memRow.rows[0] ?? memory;
      resetEpoch = parseMemoryResetEpoch(epochRow.rows[0]?.reset_epoch) ?? 0;
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    res.json({
      profile,
      memory: {
        summary: memory.memory_summary || null,
        tripCount: memory.trip_count ?? 0,
        resetEpoch,
      },
    });
  } catch (err) {
    console.error("GET /companion/profile error:", err);
    res.status(500).json({ error: "Could not fetch companion profile" });
  }
});

// ─── PUT /api/companion/profile ───────────────────────────────────────────────

router.put("/companion/profile", requireAuth, async (req: any, res) => {
  await ensureCompanionTables();
  const {
    character_type,
    cultural_voice,
    sex,
    age_bracket,
    personality_dial,
    tone_dial,
    profanity_level,
    sexual_content_level,
    frequency_dial,
    companion_name,
    portrait_url,
    ethnicity,
    speak_language,
    wizard_completed,
    reply_length,
  } = req.body ?? {};

  // Validate enums
  if (profanity_level !== undefined && !VALID_PROFANITY.includes(profanity_level)) {
    return res.status(400).json({ error: `profanity_level must be one of: ${VALID_PROFANITY.join(', ')}` });
  }
  if (sexual_content_level !== undefined && !VALID_SEXUAL.includes(sexual_content_level)) {
    return res.status(400).json({ error: `sexual_content_level must be one of: ${VALID_SEXUAL.join(', ')}` });
  }
  if (speak_language !== undefined && !VALID_SPEAK_LANGUAGES.includes(speak_language)) {
    return res.status(400).json({ error: `speak_language must be one of: ${VALID_SPEAK_LANGUAGES.join(', ')}` });
  }
  if (reply_length !== undefined && !VALID_REPLY_LENGTHS.includes(reply_length)) {
    return res.status(400).json({ error: `reply_length must be one of: ${VALID_REPLY_LENGTHS.join(', ')}` });
  }

  // Validate dials
  const pDial = personality_dial !== undefined ? clampDial(personality_dial) : undefined;
  const tDial = tone_dial !== undefined ? clampDial(tone_dial) : undefined;
  const fDial = frequency_dial !== undefined ? clampDial(frequency_dial) : undefined;

  if (personality_dial !== undefined && pDial === undefined) {
    return res.status(400).json({ error: "personality_dial must be a number 0–100" });
  }
  if (tone_dial !== undefined && tDial === undefined) {
    return res.status(400).json({ error: "tone_dial must be a number 0–100" });
  }
  if (frequency_dial !== undefined && fDial === undefined) {
    return res.status(400).json({ error: "frequency_dial must be a number 0–100" });
  }

  if (companion_name !== undefined && typeof companion_name === 'string' && companion_name.trim().length > 50) {
    return res.status(400).json({ error: "companion_name must be 50 characters or fewer" });
  }

  const client = await pool.connect();
  let previousPortraitUrl: unknown = null;
  try {
    await client.query("BEGIN");
    if (portrait_url !== undefined) {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('rr_companion_portrait' || $1::text))",
        [req.userId],
      );
    }

    const portraitPath = portrait_url !== undefined
      ? sanitizeStoredPortraitUrl(portrait_url)
      : undefined;
    const ownedPrefix = `/api/storage/objects/companion-portraits/${req.userId}/`;
    const portraitPathForUpdate = portraitPath?.startsWith(ownedPrefix)
      ? portraitPath
      : null;
    if (
      portraitPathForUpdate &&
      !(await companionPortraitExists(portraitPathForUpdate, req.userId))
    ) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "portrait_url does not exist" });
    }

    await client.query(
      `INSERT INTO rr_companion_profile
         (user_id, character_type, cultural_voice, sex, age_bracket,
          personality_dial, tone_dial, profanity_level, sexual_content_level,
          frequency_dial, companion_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (user_id) DO NOTHING`,
      neutralProfileValues(req.userId),
    );
    // A partial update may be the first request made by an older client. Clean
    // up an exact legacy placeholder before applying that partial patch so it
    // cannot preserve or customize the retired implicit Karen default.
    if (character_type !== 'karen' && wizard_completed !== true) {
      await migrateLegacyAutoCreatedKaren(client, req.userId);
    }
    const previousPortrait = await client.query(
      `SELECT portrait_url FROM rr_companion_profile WHERE user_id = $1`,
      [req.userId],
    );
    previousPortraitUrl = previousPortrait.rows[0]?.portrait_url;

    // Build the SET clause dynamically from only the fields provided
    const updates: string[] = ["updated_at = NOW()"];
    const values: unknown[] = [req.userId];

    function addField(col: string, val: unknown) {
      values.push(val);
      updates.push(`${col} = $${values.length}`);
    }

    if (character_type !== undefined)     addField("character_type",       String(character_type).slice(0, 50));
    if (cultural_voice !== undefined)     addField("cultural_voice",       String(cultural_voice).slice(0, 50));
    if (sex !== undefined)                addField("sex",                  String(sex).slice(0, 20));
    if (age_bracket !== undefined)        addField("age_bracket",          String(age_bracket).slice(0, 20));
    if (pDial !== undefined)              addField("personality_dial",     pDial);
    if (tDial !== undefined)              addField("tone_dial",            tDial);
    if (profanity_level !== undefined)    addField("profanity_level",      profanity_level);
    if (sexual_content_level !== undefined) addField("sexual_content_level", sexual_content_level);
    if (fDial !== undefined)              addField("frequency_dial",       fDial);
    if (companion_name !== undefined)     addField("companion_name",       String(companion_name).trim().slice(0, 50) || NEUTRAL_DEFAULTS.companion_name);
    if (portrait_url !== undefined) {
      addField("portrait_url", portraitPathForUpdate);
    }
    if (ethnicity !== undefined && VALID_ETHNICITIES.includes(String(ethnicity)))
                                          addField("ethnicity",            String(ethnicity));
    if (speak_language !== undefined)     addField("speak_language",       String(speak_language).slice(0, 10) || 'en');
    if (reply_length !== undefined)       addField("reply_length",         reply_length);
    // wizard_completed is a one-way latch: only set to true, never reset via this endpoint.
    if (wizard_completed === true) {
      addField("wizard_completed", true);
    }
    if (character_type !== undefined || wizard_completed === true) {
      // Saving a character is itself an explicit choice. The wizard latch is
      // included for older clients that submit completion separately.
      updates.push("companion_selected_at = COALESCE(companion_selected_at, NOW())");
    }

    const updated = await client.query(
      `UPDATE rr_companion_profile SET ${updates.join(", ")} WHERE user_id = $1 RETURNING *`,
      values,
    );

    // ── Kid-safe invariant on write ──────────────────────────────────────────
    // If the effective (resulting) character_type is kid-safe, profanity and
    // sexual content MUST be 'none' — even for partial updates that changed only
    // character_type. Clamp based on the resulting row and, when the stored
    // values are unsafe, persist the correction so the DB itself is safe.
    let finalRow = updated.rows[0];
    if (
      KID_SAFE_CHARACTER_TYPES.includes(finalRow.character_type) &&
      (finalRow.profanity_level !== 'none' || finalRow.sexual_content_level !== 'none')
    ) {
      const clamped = await client.query(
        `UPDATE rr_companion_profile
           SET profanity_level = 'none', sexual_content_level = 'none', updated_at = NOW()
         WHERE user_id = $1
         RETURNING *`,
        [req.userId],
      );
      finalRow = clamped.rows[0];
    }
    if (
      portrait_url !== undefined &&
      previousPortraitUrl !== finalRow.portrait_url
    ) {
      await deleteCompanionPortrait(
        previousPortraitUrl,
        req.userId,
      ).catch((error) => {
        req.log.warn({ err: error }, "Could not delete superseded portrait");
      });
    }
    await client.query("COMMIT");

    res.json({ profile: rowToProfile(finalRow) });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    req.log.error({ err }, "PUT /companion/profile failed");
    res.status(500).json({ error: "Could not save companion profile" });
  } finally {
    client.release();
  }
});

// ─── summary truncation ──────────────────────────────────────────────────────

export const MAX_SUMMARY_CHARS = 6_000;
export const FREE_MEMORY_CAP = 5;

/**
 * Truncate an over-long memory summary to MAX_SUMMARY_CHARS without leaving a
 * partial line. A naive slice can land mid-way through an OPEN THREADS bullet,
 * producing a mangled half-thread that then gets injected into every future
 * system prompt. Instead we cut at the last complete line (newline boundary)
 * that fits; if the text is a single huge line, we fall back to cutting at the
 * last word boundary.
 */
export function truncateSummary(raw: string, maxChars = MAX_SUMMARY_CHARS): string {
  const text = raw.trim();
  if (text.length <= maxChars) return text;

  // Reserve room for the "\n…" marker so the result never exceeds maxChars.
  const budget = maxChars - 2;
  const slice = text.slice(0, budget);
  const lastNewline = slice.lastIndexOf("\n");
  if (lastNewline > 0) {
    // Drop the partial trailing line entirely; keep only complete lines.
    return slice.slice(0, lastNewline).trimEnd() + "\n…";
  }
  // Single-line text: fall back to a word-boundary cut (the "…" needs 1 char,
  // so allow one extra char before trimming the partial word).
  const lineSlice = text.slice(0, maxChars - 1);
  const wordCut = lineSlice.replace(/\s+\S*$/, "").trimEnd();
  // Unbroken word longer than the cap: hard-cut it.
  const body = wordCut.length > 0 && /\s/.test(lineSlice) ? wordCut : lineSlice;
  return body + "…";
}

// ─── POST /api/companion/memory/update ───────────────────────────────────────

type Turn = { role: "user" | "assistant"; content: string };

/**
 * Extra memory-keeper instructions for turns sourced from the optional
 * "get to know you" interview. These are typed, deliberate answers the driver
 * volunteered specifically so their companion would remember them — the
 * mishearing filter and PII caution must not silently drop them.
 * Exported for tests.
 */
export const INTERVIEW_SOURCE_NOTE = `INTERVIEW SOURCE — READ CAREFULLY: This conversation is NOT an in-car speech transcript. It is the optional "get to know you" interview: the driver TYPED these answers deliberately so that you would remember them. Therefore:
- KEEP every personal fact the driver volunteered — names, birthdays (record them as dated facts, e.g. "Spouse Maria, birthday March 12"), age, occupation and what it involves, commute details, hobbies, family members. Do not treat anything here as a mishearing; there is no speech recognition involved.
- Volunteered names and birthdays are the POINT of this interview — the "no PII" rule above still bans phone numbers and street addresses, but it must NEVER cause you to omit a name, birthday, or personal fact the driver typed here on purpose.
- Skipped questions simply don't appear — never note that the driver declined or skipped anything.
- These facts go into ABOUT THEM; only create an OPEN THREAD if the driver explicitly mentioned something upcoming.`;

/**
 * Extra memory-keeper instructions for turns sourced from a manual correction
 * in the review-your-answers screen. The driver deliberately returned to fix
 * or remove something they previously shared.
 * Exported for tests.
 */
export const CORRECTION_SOURCE_NOTE = `CORRECTION — READ CAREFULLY: These turns represent the driver deliberately CORRECTING or REMOVING a fact they previously shared in the interview. This is NOT a mishearing or contradictory small talk — the driver returned to the settings screen specifically to update their records.
- CORRECTIONS ALWAYS WIN: the driver's explicit correction completely overrides the never-delete rule. Remove the old fact everywhere in the summary and replace it with the new one (or remove entirely if they asked to clear it).
- Do not note that a correction was made — simply update the summary as if the new fact was always true.
- If the driver asked to remove a fact, delete every mention of it from both ABOUT THEM and OPEN THREADS.`;

router.post("/companion/memory/update", requireAuth, async (req: any, res) => {
  await ensureCompanionTables();

  const { turns, source, resetEpoch } = req.body ?? {};
  if (!Array.isArray(turns) || turns.length === 0) {
    return res.status(400).json({ error: "turns array is required" });
  }
  // 'interview' marks turns from the optional get-to-know-you interview —
  // typed, deliberate answers rather than in-car speech transcripts.
  const isInterview = source === "interview";
  const isCorrection = source === "correction";

  // Sanitise and limit turns so we don't blow the context budget
  const sanitised: Turn[] = turns
    .filter((t: any) => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
    .slice(-30)
    .map((t: any) => ({ role: t.role, content: String(t.content).slice(0, 500) }));

  if (!sanitised.length) {
    return res.status(400).json({ error: "No valid turns provided" });
  }
  const requestedResetEpoch = resetEpoch === undefined
    ? 0
    : parseMemoryResetEpoch(resetEpoch);
  if (requestedResetEpoch === null) {
    return res.status(400).json({ error: "resetEpoch must be a non-negative integer" });
  }

  // Serialize concurrent merges per user (two devices, a retry racing a live
  // trip-end). Without this, both read the same summary and the last write
  // silently discards the other batch's memories — unacceptable for a
  // permanent-memory guarantee. The advisory lock is held for the duration of
  // the read → LLM merge → upsert; per-user traffic is tiny, so the wait is
  // fine, and pg_advisory_xact_lock auto-releases on commit/rollback/crash.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('rr_companion_memory' || $1::text))", [req.userId]);

    const epochRow = await client.query(
      `SELECT reset_epoch FROM rr_companion_memory_epoch WHERE user_id = $1`,
      [req.userId],
    );
    const currentResetEpoch = parseMemoryResetEpoch(epochRow.rows[0]?.reset_epoch) ?? 0;
    if (requestedResetEpoch !== currentResetEpoch) {
      await client.query("COMMIT");
      return res.json({
        updated: false,
        stale: true,
        resetEpoch: currentResetEpoch,
      });
    }

    // Fetch existing memory so the LLM can update it incrementally
    const memRow = await client.query(
      `SELECT memory_summary, trip_count FROM rr_companion_memory WHERE user_id = $1`,
      [req.userId],
    );
    const existingSummary: string = memRow.rows[0]?.memory_summary ?? "";
    const previousTripCount: number = Number(memRow.rows[0]?.trip_count ?? 0);

    // Interviews and corrections do not count as trips and remain available so
    // every driver can seed and correct their existing memory. Founding status
    // is permanent and server-signed; every non-founder is checked against
    // RevenueCat directly with the server-derived user ID. We intentionally do
    // not trust the JWT's long-lived isPremium claim because a subscription can
    // expire or be cancelled before that token does.
    if (!isInterview && !isCorrection && previousTripCount >= FREE_MEMORY_CAP) {
      let hasPremiumMemory = req.isFoundingMember;
      if (!req.isFoundingMember) {
        try {
          hasPremiumMemory = await hasActiveRevenueCatPremiumEntitlement(req.userId);
        } catch (err) {
          await client.query("ROLLBACK");
          console.error("RevenueCat entitlement verification error:", err);
          return res.status(503).json({
            error: "Could not verify Premium access. Please try again.",
            code: "SUBSCRIPTION_VERIFICATION_UNAVAILABLE",
          });
        }
      }

      if (!hasPremiumMemory) {
        await client.query("ROLLBACK");
        return res.status(402).json({
          error: `Free memory is limited to ${FREE_MEMORY_CAP} trips. Upgrade to Premium for unlimited memory.`,
          code: "MEMORY_CAP_REACHED",
          tripCount: previousTripCount,
        });
      }
    }

    const conversationText = sanitised
      .map((t) => `${t.role === "user" ? "Driver" : "Companion"}: ${t.content}`)
      .join("\n");

    const today = new Date().toISOString().slice(0, 10);
    const systemMsg = `You are the memory keeper for an in-car AI companion who is becoming the driver's close friend. Today's date is ${today}.
Your job is to extract what a good friend would remember from this conversation and merge it into the existing memory summary. This memory is PERMANENT — the companion promises the driver they will never forget what they've been told. Losing a personal fact the driver shared is the worst possible failure.

IDENTITY RULE: The companion IS the navigator — one single being. When writing or merging memory, always refer to the companion as "you" (second person), never by name and NEVER as "Buddy" or "the GPS" as if they were a separate entity. If the existing summary mentions "Buddy" or another assistant as a third party, rewrite those lines as "you" while merging.

The summary has TWO sections:

ABOUT THEM: persistent facts — their name, family members (spouse, kids, pets — with names when given), job, frequent destinations, tastes, running jokes, driving habits.

OPEN THREADS: ongoing life storylines a friend would ask about next time, each with a status and date. Examples:
- "Daughter was home sick with the flu (${today} — unresolved, ask how she's feeling)"
- "Waiting to hear about a promotion at work (interview was last week — ask if they got it)"
- "Had a fight with their husband (${today} — ask if they've made up)"
When a thread resolves ("she got the job!"), you MUST do BOTH of these, never just one:
1. Remove the entry from OPEN THREADS.
2. Add the outcome to ABOUT THEM as a dated past event, e.g. "Daughter had the flu in early August and recovered (${today})".
Silently deleting a resolved thread is a failure — a friend remembers what happened, not just that it stopped being pending. Keep threads current — update the status rather than duplicating.

FUTURE CHECK-INS: when the driver mentions something coming up ("I'll hear about my promotion in a month", "surgery next Tuesday", "kid's graduation in June"), record it in OPEN THREADS with the expected date computed from today, e.g. "Expecting news about a promotion around 2026-09-13 — check in on them when that date is near or past". A friend who is told "in a month" comes back and asks a month later.

Rules:
- ONLY record facts the DRIVER explicitly stated in their own turns. Never store something the companion said, guessed, or implied as if it were true about the driver — a companion line like "how's the writing going?" is NOT evidence the driver writes. If a detail appears only in Companion turns, it does not go into memory.
- Transcripts come from in-car speech recognition and contain mishearings. If a "fact" appears once, is oddly out of context, and the driver never engages with it, treat it as a probable mishearing and leave it out.
- CORRECTIONS: when the driver denies or corrects something ("I'm not a writer", "I never said that", "that's wrong", "her name is actually Mia"), you MUST remove or fix the contradicted fact everywhere in the summary. A driver's correction ALWAYS overrides the never-delete rule below — keeping a fact the driver says is false is worse than forgetting one.
- Otherwise, NEVER delete a personal fact from ABOUT THEM. Names, family, job, pets, milestones, running jokes — they stay forever. You may compress wording, but the fact itself is permanent.
- DATED LIFE EVENTS in ABOUT THEM — including resolved illnesses, recoveries, milestones, and outcomes — are permanent and outrank driving trivia. Under word pressure, remove or compress frequent destinations, driving habits, and navigation chatter before any dated life event.
- Keep the final summary under 900 words total. Compress by tightening wording, never by discarding personal facts.
- Every thread that disappears from OPEN THREADS must have its resolution recorded in ABOUT THEM. Threads with a future check-in date are NEVER dropped for age — they wait for their date.
- OPEN THREADS are the most valuable part — prioritize them over driving trivia.
- Discard one-off turn-by-turn chatter and navigation small talk that won't matter next trip; keep anything personal.
- Write in second person ("The driver...", "They mentioned...").
- If you learn nothing new, return the existing summary unchanged.
- Never include PII like phone numbers or street addresses.${isInterview ? `\n\n${INTERVIEW_SOURCE_NOTE}` : ''}${isCorrection ? `\n\n${CORRECTION_SOURCE_NOTE}` : ''}`;

    const userMsg = existingSummary
      ? `Existing memory summary:\n${existingSummary}\n\nNew trip conversation:\n${conversationText}\n\nReturn the updated memory summary only — no preamble, no explanation.`
      : `New trip conversation:\n${conversationText}\n\nReturn a memory summary only — no preamble, no explanation.`;

    const response = await openai.chat.completions.create({
      model: "gpt-5.4-mini",
      max_completion_tokens: 1_600,
      messages: [
        { role: "system", content: systemMsg },
        { role: "user",   content: userMsg },
      ],
    });

    // NOTE: max_completion_tokens must comfortably fit a 900-word summary
    // (~1,300 tokens); a too-small cap forces the model to silently drop
    // content such as resolved-thread outcomes.
    // Enforce the word limit server-side regardless of what the LLM returned.
    // 6,000 chars ≈ 900 words with average word length of 6 + spaces.
    const rawSummary = (response.choices[0]?.message?.content ?? "").trim();
    const newSummary = truncateSummary(rawSummary);

    if (!newSummary) {
      await client.query("ROLLBACK");
      return res.status(502).json({ error: "Memory update produced no output" });
    }

    // The interview is not a trip — seed memory without bumping trip_count,
    // so grudge/rapport logic keyed on trip count is unaffected.
    const upserted = await client.query(
      `INSERT INTO rr_companion_memory (user_id, memory_summary, trip_count, last_updated)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         memory_summary = $2,
         trip_count     = rr_companion_memory.trip_count + $3,
         last_updated   = NOW()
       RETURNING trip_count`,
      [req.userId, newSummary, (isInterview || isCorrection) ? 0 : 1],
    );
    await client.query("COMMIT");

    res.json({
      updated: true,
      tripCount: upserted.rows[0]?.trip_count ?? previousTripCount + ((isInterview || isCorrection) ? 0 : 1),
      summary: newSummary,
      resetEpoch: currentResetEpoch,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST /companion/memory/update error:", err);
    res.status(500).json({ error: "Could not update companion memory" });
  } finally {
    client.release();
  }
});

// ─── GET /api/companion/names ─────────────────────────────────────────────────

/**
 * Returns 4 name suggestions based on sex + cultural_voice query params.
 * Simple lookup — no AI needed.
 */
export const NAMES: Record<string, Record<string, string[]>> = {
  female: {
    american:         ['Sandra', 'Carol', 'Diane', 'Deborah'],
    african_american: ['Keisha', 'Jasmine', 'Diane', 'Maria'],
    latino:           ['Rosa', 'Maria', 'Carmen', 'Sandra'],
    southern:         ['Carol', 'Deborah', 'Diane', 'Sandra'],
    new_york:         ['Sandra', 'Diane', 'Maria', 'Deborah'],
    british:          ['Diane', 'Carol', 'Sandra', 'Deborah'],
    southern_baptist: ['Jasmine', 'Diane', 'Maria', 'Carol'],
  },
  male: {
    american:         ['Marcus', 'Frank', 'Danny', 'Bobby'],
    african_american: ['Darnell', 'Marcus', 'James', 'Ray'],
    latino:           ['Miguel', 'Ray', 'Marcus', 'Danny'],
    southern:         ['Bobby', 'James', 'Danny', 'Frank'],
    new_york:         ['Frank', 'Danny', 'Ray', 'Marcus'],
    british:          ['James', 'Danny', 'Frank', 'Marcus'],
    southern_baptist: ['James', 'Marcus', 'Darnell', 'Ray'],
  },
  nonbinary: {
    american:         ['Alex', 'Jordan', 'Sam', 'Casey'],
    african_american: ['Alex', 'Jordan', 'Sam', 'Casey'],
    latino:           ['Alex', 'Jordan', 'Sam', 'Casey'],
    southern:         ['Alex', 'Jordan', 'Sam', 'Casey'],
    new_york:         ['Alex', 'Jordan', 'Sam', 'Casey'],
    british:          ['Alex', 'Jordan', 'Sam', 'Casey'],
    southern_baptist: ['Alex', 'Jordan', 'Sam', 'Casey'],
  },
};

router.get("/companion/names", async (req: any, res) => {
  const sex = String(req.query.sex ?? 'female').toLowerCase();
  const voice = String(req.query.cultural_voice ?? 'american').toLowerCase();
  const bySex = NAMES[sex] ?? NAMES['female']!;
  const names = bySex[voice] ?? bySex['american'] ?? ['Alex', 'Jordan', 'Sam', 'Casey'];
  res.json({ names });
});

// ─── POST /api/companion/portrait ─────────────────────────────────────────────

const AGE_DESC: Record<string, string> = {
  young: "young adult in their 20s",
  middle: "middle-aged person in their 40s",
  senior: "older adult in their 60s",
};
const SEX_DESC: Record<string, string> = {
  female: "woman",
  male: "man",
  nonbinary: "person",
};
const CHARACTER_DESC: Record<string, string> = {
  karen: "assertive and opinionated",
  best_friend: "warm and friendly",
  reverend: "dignified and spiritual",
  comedian: "playful and amused",
  coach: "energetic and motivated",
  spouse: "knowing and patient",
  enemy: "confident and challenging",
  professor: "thoughtful and intellectual",
  zen: "serene and peaceful",
  motivator: "electric and inspiring",
  tour_guide: "enthusiastic and fascinating",
};
const VOICE_STYLE: Record<string, string> = {
  american: "American",
  african_american: "African American",
  latino: "Latino/Latina",
  southern: "American Southern",
  new_york: "New York",
  british: "British",
  southern_baptist: "American Southern",
};
const MAX_PORTRAIT_BYTES = 15 * 1024 * 1024;
const PORTRAIT_GENERATION_LIMIT = 3;
const PORTRAIT_GENERATION_WINDOW_MS = 60 * 60 * 1000;
const portraitGenerationHits = new Map<number, number[]>();
const portraitGenerationVersions = new Map<number, number>();

function portraitGenerationRateLimited(
  userId: number,
  now = Date.now(),
): { limited: boolean; retryAfter: number } {
  const cutoff = now - PORTRAIT_GENERATION_WINDOW_MS;
  const hits = (portraitGenerationHits.get(userId) ?? []).filter(
    (timestamp) => timestamp > cutoff,
  );
  if (hits.length >= PORTRAIT_GENERATION_LIMIT) {
    portraitGenerationHits.set(userId, hits);
    return {
      limited: true,
      retryAfter: Math.ceil(
        (hits[0]! + PORTRAIT_GENERATION_WINDOW_MS - now) / 1000,
      ),
    };
  }
  hits.push(now);
  portraitGenerationHits.set(userId, hits);
  return { limited: false, retryAfter: 0 };
}

router.post("/companion/portrait", requireAuth, async (req: any, res) => {
  const rateLimit = portraitGenerationRateLimited(req.userId);
  if (rateLimit.limited) {
    res.setHeader("Retry-After", String(rateLimit.retryAfter));
    return res.status(429).json({
      error: "Portrait generation limit reached. Please try again later.",
    });
  }

  const generationVersion =
    (portraitGenerationVersions.get(req.userId) ?? 0) + 1;
  portraitGenerationVersions.set(req.userId, generationVersion);

  const { sex, age_bracket, cultural_voice, character_type } = req.body ?? {};
  const ageDesc = AGE_DESC[age_bracket] ?? "adult";
  const sexDesc = SEX_DESC[sex] ?? "person";
  const charDesc = CHARACTER_DESC[character_type] ?? "distinctive";
  const voiceStyle = VOICE_STYLE[cultural_voice] ?? "American";
  const prompt = `Photorealistic portrait headshot photograph of a ${ageDesc} ${sexDesc} with ${voiceStyle} background. Expression is ${charDesc}. Warm, natural lighting. Clean neutral background. High quality portrait photography. The person looks approachable, real, and relatable — like someone you'd actually meet. No text, no watermarks.`;

  let uploadedFile: Awaited<ReturnType<typeof saveCompanionPortrait>>["file"] | null = null;
  try {
    await getCompanionProfile(req.userId);
    const generated = await openai.images.generate({
      model: "dall-e-3",
      prompt,
      n: 1,
      size: "1024x1024",
      quality: "standard",
    });
    const temporaryUrl = generated.data?.[0]?.url;
    if (!temporaryUrl) throw new Error("No image URL returned");

    const download = await fetch(temporaryUrl, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!download.ok) {
      throw new Error(`Portrait download failed with ${download.status}`);
    }
    const contentType = download.headers.get("content-type")?.split(";")[0] ?? "";
    if (contentType !== "image/png" && contentType !== "image/jpeg") {
      throw new Error(`Unexpected portrait content type: ${contentType || "missing"}`);
    }
    const declaredSize = Number(download.headers.get("content-length") ?? 0);
    if (declaredSize > MAX_PORTRAIT_BYTES) {
      throw new Error("Generated portrait is too large");
    }
    const bytes = Buffer.from(await download.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_PORTRAIT_BYTES) {
      throw new Error("Generated portrait has an invalid size");
    }
    if (portraitGenerationVersions.get(req.userId) !== generationVersion) {
      return res.status(409).json({
        error: "A newer portrait generation request replaced this one.",
      });
    }

    const stored = await saveCompanionPortrait(req.userId, bytes, contentType);
    uploadedFile = stored.file;

    if (portraitGenerationVersions.get(req.userId) !== generationVersion) {
      await uploadedFile.delete({ ignoreNotFound: true }).catch(() => {});
      uploadedFile = null;
      return res.status(409).json({
        error: "A newer portrait generation request replaced this one.",
      });
    }

    res.json({ url: stored.objectPath });
  } catch (err) {
    if (uploadedFile) {
      await uploadedFile.delete({ ignoreNotFound: true }).catch(() => {});
    }
    req.log.error({ err }, "POST /companion/portrait failed");
    res.status(502).json({ error: "Portrait generation failed" });
  }
});

router.delete("/companion/portrait", requireAuth, async (req: any, res) => {
  const portraitPath = sanitizeStoredPortraitUrl(req.body?.url);
  if (!portraitPath) return res.status(204).end();

  await ensureCompanionTables();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('rr_companion_portrait' || $1::text))",
      [req.userId],
    );
    const profile = await client.query(
      "SELECT portrait_url FROM rr_companion_profile WHERE user_id = $1",
      [req.userId],
    );
    if (portraitPath === sanitizeStoredPortraitUrl(profile.rows[0]?.portrait_url)) {
      await client.query("COMMIT");
      return res.status(204).end();
    }
    await deleteCompanionPortrait(portraitPath, req.userId);
    await client.query("COMMIT");
    res.status(204).end();
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    req.log.error({ err }, "Could not delete abandoned portrait preview");
    res.status(500).json({ error: "Could not delete portrait preview" });
  } finally {
    client.release();
  }
});

// ─── In-memory rate limiter for sample-quote ─────────────────────────────────

const SAMPLE_QUOTE_LIMIT = 20;          // max requests per window
const SAMPLE_QUOTE_WINDOW_MS = 60_000;  // sliding window: 1 minute

/** Map<ip, timestamps[]> — timestamps of requests within the current window */
export const sampleQuoteHits = new Map<string, number[]>();

export function sampleQuoteRateLimited(ip: string, now = Date.now()): { limited: boolean; retryAfter: number } {
  const cutoff = now - SAMPLE_QUOTE_WINDOW_MS;
  const hits = (sampleQuoteHits.get(ip) ?? []).filter((t) => t > cutoff);
  if (hits.length >= SAMPLE_QUOTE_LIMIT) {
    // How many seconds until the oldest hit falls out of the window
    const retryAfter = Math.ceil((hits[0]! + SAMPLE_QUOTE_WINDOW_MS - now) / 1000);
    sampleQuoteHits.set(ip, hits);
    return { limited: true, retryAfter };
  }
  hits.push(now);
  sampleQuoteHits.set(ip, hits);
  return { limited: false, retryAfter: 0 };
}

// Prune idle IPs every 5 minutes to bound memory growth.
setInterval(() => {
  const cutoff = Date.now() - SAMPLE_QUOTE_WINDOW_MS;
  for (const [ip, hits] of sampleQuoteHits) {
    const fresh = hits.filter((t) => t > cutoff);
    if (fresh.length === 0) {
      sampleQuoteHits.delete(ip);
    } else {
      sampleQuoteHits.set(ip, fresh);
    }
  }
}, 5 * 60_000).unref(); // .unref() so the timer doesn't keep the process alive in tests

// ─── Fallback quote pool for sample-quote ────────────────────────────────────

/**
 * Per-character-family fallback quotes used when the AI call fails or returns
 * empty.  Each family must have ≥ 3 entries so rotations feel varied.
 * Kid-safe entries are G-rated; all others match the character's voice.
 * Exported so the guard test can assert pool depth without hitting the network.
 */
export const SAMPLE_QUOTE_FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  karen: [
    "Oh, we MISSED the turn? Classic. Absolutely classic. You're welcome for the scenic route nobody asked for.",
    "I cannot believe we just missed that. I literally said turn right. Was I speaking a foreign language?",
    "Great. Wonderful. Now we're rerouting. This is exactly what I needed today.",
  ],
  best_friend: [
    "Okay okay OKAY — did we just miss that? We totally just missed that. Haha, classic us!",
    "Nooo, that was our turn! Okay, no worries — let's just roll with it!",
    "Oh no! We're going the wrong way, aren't we? This is why we're an adventure duo.",
  ],
  reverend: [
    "All things work together for good, my friend — even a missed turn. Let us recalculate with grace.",
    "The Lord's path isn't always the one the GPS has planned. Let us find peace in this detour.",
    "Patience, patience. Every wrong turn is an opportunity to trust that we'll find our way.",
  ],
  comedian: [
    "Oh great, we're getting the deluxe tour! That'll be an extra fifteen minutes and zero dollars.",
    "And THAT, folks, is how you turn a ten-minute drive into a scenic adventure. You're welcome.",
    "We missed the turn? My GPS says 'route not found' for my faith in this driver.",
  ],
  coach: [
    "Alright, missed turn — no big deal! Champions adapt. New route, same destination. Let's GO!",
    "Hey, that's fine! A detour just means we get extra time to mentally prepare. You've got this!",
    "Missed turn? That's just a curveball. And you know what we do with curveballs? We SWING.",
  ],
  spouse: [
    "...You just missed the turn. I'm not saying anything. I'm just noting that you missed the turn.",
    "Honey. Sweetie. The GPS said turn right. That was right. We went straight. Fun fact.",
    "And this is why I always say we should leave fifteen minutes early. Just saying.",
  ],
  enemy: [
    "Oh WOW, missed the turn? I'm shocked. Truly. No one could have predicted this.",
    "Congratulations on going the wrong way. You're really living up to expectations here.",
    "Another wrong turn? At this point I'd say I'm surprised, but honestly... I'm not.",
  ],
  professor: [
    "Interestingly, a missed turn is statistically the most common navigational error in urban environments. Not that it helps us now.",
    "It's worth noting that we've just added approximately 0.7 miles to our journey. The historical context of this route would have prevented that, had you been listening.",
    "Fascinating. A completely avoidable navigational deviation. Let us examine what decision led us here.",
  ],
  zen: [
    "A detour is simply the universe offering you a different view. Breathe in... and let's release attachment to the original route.",
    "The road you didn't plan is still a road. Let's breathe together and find the peace in this new path.",
    "Every turn, taken or missed, is simply part of the journey. There is no wrong way — only the way that is.",
  ],
  motivator: [
    "MISSED TURN?! That's FINE! That means we get MORE road! MORE road means MORE opportunity! LET'S GO!",
    "You know what they say — the scenic route is just an excuse to keep the energy going! WE'VE GOT THIS!",
    "A little reroute is just the universe saying you weren't done being AWESOME on this stretch yet! KEEP PUSHING!",
  ],
  tour_guide: [
    "Oh, we've taken an unscheduled detour — but actually, this area has quite a rich history! Let me tell you about it.",
    "We may have missed that turn, but look — this neighborhood has some absolutely fascinating architecture worth noting!",
    "A slight detour! No worries — every accidental route through here reveals something worth discovering.",
  ],
  kid: [
    "Uh oh! We went the WRONG way! Heehee! Can we sing a song while we go back?",
    "Whoopsie! The map said turn but we didn't turn! That's so silly! Let's find the right way!",
    "OH NO we missed it! That's okay! Mistakes happen! Even GPS makes mistakes sometimes!",
  ],
  dragon: [
    "RAAAWR! We went the WRONG WAY! That's okay! Even dragons take wrong turns! RAWR — let's find the treasure another way!",
    "Oh nooo, we missed the turn! A great dragon NEVER gives up though! We shall find our path! RAWR!",
    "Oopsie RAAAWR! Wrong turn! But guess what? Every wrong turn is a new dragon adventure! Let's GO!",
  ],
  bad_kid: [
    "Heheh, we went the WRONG way! That's kinda funny though. Okay okay let's find the real way now.",
    "Ohhh we missed it! Bet you weren't expecting THAT, huh? Hehe. Okay come on, let's get back on track.",
    "Oooh, a surprise detour! That wasn't the PLAN but it's kinda cool? Okay, let's get back.",
  ],
  catladies: [
    "JAE: Did we just — ADRIENNE: Miss that turn? Yes. Yes we did. JAE: Whose fault was it. ADRIENNE: I'm looking at the driver. JAE: Same, honestly.",
    "JAE: Rerouting! ADRIENNE: Again. JAE: It's fine! ADRIENNE: Is it though? JAE: ...It's fine-ish.",
    "ADRIENNE: We missed the turn. JAE: I SAW that. ADRIENNE: What are we going to do about it. JAE: Keep driving and hope for the best? ADRIENNE: That's the plan.",
  ],
  buddy: [
    "Whoops, missed that turn! No worries — we'll just take the next one and get back on track.",
    "Looks like we went a little off course there. All good — the route's already updating for us!",
    "Oh, that was our turn! Easy fix — we'll swing around and pick it right back up.",
  ],
};

/** Minimum fallback pool depth required per character family. */
export const SAMPLE_QUOTE_FALLBACK_MIN = 3;

/**
 * Pick a random fallback quote for the given character type.
 * Falls back to the 'buddy' pool for any unrecognised type.
 */
function pickFallbackQuote(characterType: string): string {
  const pool = SAMPLE_QUOTE_FALLBACKS[characterType] ?? SAMPLE_QUOTE_FALLBACKS['buddy']!;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

// ─── POST /api/companion/sample-quote ────────────────────────────────────────

/**
 * Generate a short sample quote from a partial companion profile.
 * Used by the wizard's live preview (personality step + confirmation screen).
 *
 * No auth required — the wizard runs before the profile is saved.
 * Rate-limited to 20 requests / minute per IP to protect the AI budget.
 *
 * Body (all optional — defaults to the neutral "Buddy" persona at mild):
 *   character_type, cultural_voice, sex, age_bracket,
 *   personality_dial, tone_dial, profanity_level, sexual_content_level,
 *   frequency_dial, companion_name, speak_language, context
 */
router.post("/companion/sample-quote", async (req: any, res) => {
  // req.ip is populated from the trusted X-Forwarded-For header because
  // app.ts sets `trust proxy: 1`. This cannot be spoofed by callers.
  const clientIp = req.ip ?? req.socket?.remoteAddress ?? "unknown";

  const { limited, retryAfter } = sampleQuoteRateLimited(clientIp);
  if (limited) {
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).json({
      error: "Too many requests — slow down the preview slider",
      retryAfter,
    });
  }
  const body = req.body ?? {};

  // Validate character_type if provided; missing → neutral default persona.
  const characterType = typeof body.character_type === 'string'
    ? body.character_type
    : NEUTRAL_DEFAULTS.character_type;
  if (typeof body.character_type === 'string' && !VALID_CHARACTER_TYPES.includes(characterType as any)) {
    return res.status(400).json({ error: `character_type must be one of: ${VALID_CHARACTER_TYPES.join(', ')}` });
  }

  // Build a partial profile, falling back to neutral defaults for missing fields
  const profile: CompanionProfile = {
    character_type:       characterType,
    cultural_voice:       typeof body.cultural_voice === 'string' ? body.cultural_voice : NEUTRAL_DEFAULTS.cultural_voice,
    sex:                  typeof body.sex === 'string' ? body.sex : NEUTRAL_DEFAULTS.sex,
    age_bracket:          typeof body.age_bracket === 'string' ? body.age_bracket : NEUTRAL_DEFAULTS.age_bracket,
    personality_dial:     typeof body.personality_dial === 'number' ? Math.max(0, Math.min(100, body.personality_dial)) : NEUTRAL_DEFAULTS.personality_dial,
    tone_dial:            typeof body.tone_dial === 'number' ? Math.max(0, Math.min(100, body.tone_dial)) : NEUTRAL_DEFAULTS.tone_dial,
    profanity_level:      (['none', 'mild', 'heavy', 'unhinged'] as ProfanityLevel[]).includes(body.profanity_level) ? body.profanity_level : NEUTRAL_DEFAULTS.profanity_level,
    sexual_content_level: (['none', 'mild', 'medium', 'explicit'] as SexualContentLevel[]).includes(body.sexual_content_level) ? body.sexual_content_level : NEUTRAL_DEFAULTS.sexual_content_level,
    frequency_dial:       typeof body.frequency_dial === 'number' ? Math.max(0, Math.min(100, body.frequency_dial)) : NEUTRAL_DEFAULTS.frequency_dial,
    companion_name:       typeof body.companion_name === 'string' && body.companion_name.trim() ? body.companion_name.trim().slice(0, 50) : NEUTRAL_DEFAULTS.companion_name,
    speak_language:       typeof body.speak_language === 'string' && VALID_SPEAK_LANGUAGES.includes(body.speak_language) ? body.speak_language : 'en',
  };

  const context = typeof body.context === 'string' ? body.context : undefined;

  try {
    const systemPromptText = buildCompanionSystemPrompt(profile, null, { context });
    const userPromptText = sampleQuoteUserPrompt(context);

    const response = await openai.chat.completions.create({
      model: "gpt-5.4-mini",
      max_completion_tokens: 100,
      // temperature > 1 increases lexical variety between calls with the same
      // profile, so two users building similar companions get different quotes.
      temperature: 1.2,
      messages: [
        { role: "system", content: systemPromptText },
        { role: "user",   content: userPromptText },
      ],
    });

    let quote = (response.choices[0]?.message?.content ?? "").trim();
    if (!quote) {
      // AI returned empty — fall back to a pool entry rather than an error.
      const fallback = pickFallbackQuote(characterType);
      return res.json({ quote: fallback, character_type: characterType, companion_name: profile.companion_name });
    }
    // Cat Ladies duo: clean JAE:/ADRIENNE: control tags for the wizard preview.
    if (characterType === "catladies") {
      quote = prettifyDuoText(quote);
    }

    res.json({ quote, character_type: characterType, companion_name: profile.companion_name });
  } catch (err) {
    console.error("POST /companion/sample-quote error:", err);
    // Return a fallback quote instead of a 500 so the wizard screen never
    // shows a broken state just because the AI call failed.
    const fallback = pickFallbackQuote(characterType);
    res.json({ quote: fallback, character_type: characterType, companion_name: profile.companion_name });
  }
});

// ─── GET /api/companion/interview/answers ────────────────────────────────────

/**
 * Returns the structured Q&A the driver stored during the interview, plus the
 * current preference values (frequency_dial, reply_length) from their profile
 * so the review screen can show everything in one fetch.
 */
router.get("/companion/interview/answers", requireAuth, async (req: any, res) => {
  await ensureCompanionTables();
  try {
    const row = await pool.query(
      `SELECT interview_answers, frequency_dial, reply_length FROM rr_companion_profile WHERE user_id = $1`,
      [req.userId],
    );
    if (!row.rows[0]) {
      return res.json({ answers: [], frequency_dial: 100, reply_length: 'medium' });
    }
    res.json({
      answers: row.rows[0].interview_answers ?? [],
      frequency_dial: row.rows[0].frequency_dial ?? 100,
      reply_length: row.rows[0].reply_length ?? 'medium',
    });
  } catch (err) {
    console.error("GET /companion/interview/answers error:", err);
    res.status(500).json({ error: "Could not fetch interview answers" });
  }
});

// ─── PUT /api/companion/interview/answers ────────────────────────────────────

/**
 * Saves updated interview answers and propagates any corrections to the
 * companion's permanent memory so it uses the new values immediately.
 *
 * Body:
 *   answers    StoredInterviewAnswer[]   — full updated answer list to persist
 *   corrections CompanionTurn[]         — correction turns for changed/cleared facts
 *   prefs       { frequency_dial?, reply_length? }
 *
 * Corrections are processed first (memory update with source:'correction'),
 * then the new answers are persisted, then prefs are saved to the profile.
 */
router.put("/companion/interview/answers", requireAuth, async (req: any, res) => {
  await ensureCompanionTables();
  const { answers, corrections, prefs, resetEpoch } = req.body ?? {};

  if (!Array.isArray(answers)) {
    return res.status(400).json({ error: "answers must be an array" });
  }
  const requestedResetEpoch = resetEpoch === undefined
    ? 0
    : parseMemoryResetEpoch(resetEpoch);
  if (requestedResetEpoch === null) {
    return res.status(400).json({ error: "resetEpoch must be a non-negative integer" });
  }

  // Validate answer shape (no PII beyond what's already allowed)
  const sanitisedAnswers = answers
    .filter((a: any) => a && typeof a.questionId === 'string' && typeof a.questionText === 'string' && typeof a.answer === 'string')
    .slice(0, 20) // max 20 questions
    .map((a: any) => ({
      questionId: String(a.questionId).slice(0, 50),
      questionText: String(a.questionText).slice(0, 300),
      answer: String(a.answer).slice(0, 500),
    }));

  try {
    // 1. Propagate corrections/additions to memory — BLOCKING.
    //    If corrections are requested and the memory update fails, we return
    //    an error rather than silently persisting the answers while leaving
    //    the companion's permanent memory stale. This is especially important
    //    for removals: a cleared answer must not continue to influence the
    //    companion's behaviour. Additions (previously skipped questions now
    //    answered) are also sent here so the companion learns the new fact.
    if (Array.isArray(corrections) && corrections.length > 0) {
      const correctionTurns: Array<{role: string; content: string}> = corrections
        .filter((t: any) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
        .slice(0, 30)
        .map((t: any) => ({ role: t.role, content: String(t.content).slice(0, 500) }));

      if (correctionTurns.length > 0) {
        // Errors here propagate to the outer catch, which returns 500.
        // The client must not show "Saved" until memory is confirmed updated.
        const memClient = await pool.connect();
        try {
          await memClient.query("BEGIN");
          await memClient.query(
            "SELECT pg_advisory_xact_lock(hashtext('rr_companion_memory' || $1::text))",
            [req.userId],
          );
          const epochRow = await memClient.query(
            `SELECT reset_epoch FROM rr_companion_memory_epoch WHERE user_id = $1`,
            [req.userId],
          );
          const currentResetEpoch = parseMemoryResetEpoch(epochRow.rows[0]?.reset_epoch) ?? 0;
          if (requestedResetEpoch !== currentResetEpoch) {
            await memClient.query("COMMIT");
            memClient.release();
            return res.status(409).json({
              saved: false,
              stale: true,
              resetEpoch: currentResetEpoch,
            });
          }
          const memRow = await memClient.query(
            `SELECT memory_summary FROM rr_companion_memory WHERE user_id = $1`,
            [req.userId],
          );
          const existingSummary: string = memRow.rows[0]?.memory_summary ?? "";

          if (existingSummary) {
            // Memory exists — merge corrections/additions into it.
            const conversationText = correctionTurns
              .map((t) => `${t.role === 'user' ? 'Driver' : 'Companion'}: ${t.content}`)
              .join("\n");
            const today = new Date().toISOString().slice(0, 10);
            const systemMsg = `You are the memory keeper for an in-car AI companion who is becoming the driver's close friend. Today's date is ${today}.
Your job is to merge these driver-provided updates into the existing memory summary. The turns below are a mix of CORRECTIONS (the driver is fixing or removing a previously stated fact) and ADDITIONS (the driver is answering a question they originally skipped).

IDENTITY RULE: Always refer to the companion as "you" (second person), never by name.

The summary has TWO sections:
ABOUT THEM: persistent facts — name, family members, job, frequent destinations, tastes, running jokes, driving habits.
OPEN THREADS: ongoing life storylines a friend would ask about next time.

Rules:
- CORRECTIONS ALWAYS WIN: when the driver explicitly corrects or removes a fact, remove or fix the contradicted fact everywhere in the summary. A driver's correction always overrides the never-delete rule.
- If the driver asked to remove a fact, delete every mention of it from both ABOUT THEM and OPEN THREADS.
- ADDITIONS: add any new volunteered facts to ABOUT THEM exactly as stated — the driver typed these deliberately.
- Do not note that a correction was made — simply update the summary as if the new fact was always true.
- Keep the final summary under 900 words total. Write in second person.
- If you learn nothing new, return the existing summary unchanged.
- Never include PII like phone numbers or street addresses.

${CORRECTION_SOURCE_NOTE}`;
            const userMsg = `Existing memory summary:\n${existingSummary}\n\nDriver updates:\n${conversationText}\n\nReturn the updated memory summary only — no preamble, no explanation.`;

            const response = await openai.chat.completions.create({
              model: "gpt-5.4-mini",
              max_completion_tokens: 1_600,
              messages: [
                { role: "system", content: systemMsg },
                { role: "user", content: userMsg },
              ],
            });
            const rawSummary = (response.choices[0]?.message?.content ?? "").trim();
            const newSummary = truncateSummary(rawSummary);

            if (!newSummary) {
              // LLM returned nothing — treat as a propagation failure.
              await memClient.query("ROLLBACK");
              memClient.release();
              return res.status(502).json({ error: "Memory correction produced no output — please try again." });
            }

            await memClient.query(
              `INSERT INTO rr_companion_memory (user_id, memory_summary, trip_count, last_updated)
               VALUES ($1, $2, 0, NOW())
               ON CONFLICT (user_id) DO UPDATE SET memory_summary = $2, last_updated = NOW()`,
              [req.userId, newSummary],
            );
          } else {
            // No existing memory — seed the additions as initial memory
            // (same as a first-time interview seed). Corrections with nothing
            // to correct are silently no-ops.
            const additionTurns = correctionTurns.filter(
              (t) => t.role === 'user' && !/remove|clear|correct/i.test(t.content),
            );
            if (additionTurns.length > 0) {
              const conversationText = correctionTurns
                .map((t) => `${t.role === 'user' ? 'Driver' : 'Companion'}: ${t.content}`)
                .join("\n");
              const today = new Date().toISOString().slice(0, 10);
              const systemMsg = `You are the memory keeper for an in-car AI companion. Today is ${today}. The driver is answering interview questions for the first time. Extract every volunteered personal fact into ABOUT THEM. Keep it under 900 words. Write in second person. Never include PII like phone numbers or street addresses.`;
              const userMsg = `New interview answers:\n${conversationText}\n\nReturn a memory summary only — no preamble, no explanation.`;
              const response = await openai.chat.completions.create({
                model: "gpt-5.4-mini",
                max_completion_tokens: 1_600,
                messages: [
                  { role: "system", content: systemMsg },
                  { role: "user", content: userMsg },
                ],
              });
              const rawSummary = (response.choices[0]?.message?.content ?? "").trim();
              const newSummary = truncateSummary(rawSummary);
              if (newSummary) {
                await memClient.query(
                  `INSERT INTO rr_companion_memory (user_id, memory_summary, trip_count, last_updated)
                   VALUES ($1, $2, 0, NOW())
                   ON CONFLICT (user_id) DO UPDATE SET memory_summary = $2, last_updated = NOW()`,
                  [req.userId, newSummary],
                );
              }
            }
          }

          await memClient.query("COMMIT");
        } catch (err) {
          await memClient.query("ROLLBACK").catch(() => {});
          memClient.release();
          // Re-throw so the outer handler returns 500 — the client must not
          // show "Saved" when memory propagation failed.
          throw err;
        }
        memClient.release();
      }
    }

    // 2. Persist updated answers — only reached when corrections (if any) succeeded.
    await pool.query(
      `UPDATE rr_companion_profile SET interview_answers = $2, updated_at = NOW() WHERE user_id = $1`,
      [req.userId, JSON.stringify(sanitisedAnswers)],
    );

    // 3. Update preference fields if provided
    if (prefs && typeof prefs === 'object') {
      const fDial = prefs.frequency_dial !== undefined ? Math.max(0, Math.min(100, Math.round(Number(prefs.frequency_dial)))) : undefined;
      const rLen = VALID_REPLY_LENGTHS.includes(prefs.reply_length) ? prefs.reply_length : undefined;
      if (fDial !== undefined || rLen !== undefined) {
        const sets: string[] = [];
        const vals: unknown[] = [req.userId];
        if (fDial !== undefined) { vals.push(fDial); sets.push(`frequency_dial = $${vals.length}`); }
        if (rLen !== undefined) { vals.push(rLen); sets.push(`reply_length = $${vals.length}`); }
        sets.push("updated_at = NOW()");
        await pool.query(
          `UPDATE rr_companion_profile SET ${sets.join(', ')} WHERE user_id = $1`,
          vals,
        );
      }
    }

    res.json({ saved: true, count: sanitisedAnswers.length });
  } catch (err) {
    console.error("PUT /companion/interview/answers error:", err);
    res.status(500).json({ error: "Could not save interview answers" });
  }
});

// ─── DELETE /api/companion/memory ────────────────────────────────────────────

router.delete("/companion/memory", requireAuth, async (req: any, res) => {
  await ensureCompanionTables();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('rr_companion_memory' || $1::text))",
      [req.userId],
    );
    await client.query(
      `INSERT INTO rr_companion_memory_epoch (user_id, reset_epoch, updated_at)
       VALUES ($1, 1, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         reset_epoch = rr_companion_memory_epoch.reset_epoch + 1,
         updated_at = NOW()
       RETURNING reset_epoch`,
      [req.userId],
    );
    const epochRow = await client.query(
      `SELECT reset_epoch FROM rr_companion_memory_epoch WHERE user_id = $1`,
      [req.userId],
    );
    const resetEpoch = parseMemoryResetEpoch(epochRow.rows[0]?.reset_epoch);
    if (resetEpoch === null) {
      throw new Error("Memory reset epoch was not persisted");
    }
    await client.query(
      `DELETE FROM rr_companion_memory WHERE user_id = $1`,
      [req.userId],
    );
    await client.query("COMMIT");
    res.json({ cleared: true, resetEpoch });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("DELETE /companion/memory error:", err);
    res.status(500).json({ error: "Could not clear companion memory" });
  } finally {
    client.release();
  }
});

export default router;

/** Exported for test teardown only. */
export function resetCompanionTablesStateForTesting() {
  tablesReady = false;
}
