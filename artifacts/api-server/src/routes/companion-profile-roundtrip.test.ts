/**
 * Round-trip test: the CHARACTER INTEGRITY block must survive a companion
 * profile being saved to and reloaded from the rr_companion_profile table.
 *
 * buildCompanionSystemPrompt is unit-tested in isolation, but the profile is
 * serialized through the PUT /api/companion/profile save path (String
 * coercion + .slice truncation + dynamic SET clause) and back out through
 * GET /api/companion/profile (rowToProfile with 'karen' defaults). If
 * character_type is ever coerced, truncated, or defaulted to 'karen' along
 * that path, every non-Karen character silently collapses into road-rage mode.
 *
 * The pg Pool is replaced with a stateful in-memory fake that actually stores
 * rows keyed by user_id, so the exact SQL parameter wiring in companion.ts
 * (column order, $n indices, RETURNING *) is what's under test — not a stub
 * that always returns canned data.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { vi } from "vitest";

// ── stateful pg mock ─────────────────────────────────────────────────────────
// Simulates the rr_companion_profile table: default row on insert, dynamic
// UPDATE ... SET col = $n applied from the parameterized values, SELECT *.
vi.mock("pg", () => {
  const profiles = new Map<number, Record<string, unknown>>();
  // Expose the backing store so tests can seed legacy/unsafe rows that bypass
  // the write-time clamp (simulating rows written before the clamp existed).
  (globalThis as any).__companionProfilesStore = profiles;

  function defaultRow(userId: number): Record<string, unknown> {
    return {
      user_id: userId,
      character_type: "karen",
      cultural_voice: "american",
      sex: "female",
      age_bracket: "middle",
      personality_dial: 100,
      tone_dial: 80,
      profanity_level: "unhinged",
      sexual_content_level: "none",
      frequency_dial: 100,
      companion_name: "Karen",
      portrait_url: null,
      speak_language: "en",
      wizard_completed: false,
    };
  }

  class FakePool {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, " ").trim();

      // DDL / migrations — no-op
      if (/^(CREATE|ALTER)/i.test(text) || text.startsWith("--")) {
        return { rows: [] };
      }

      // INSERT INTO rr_companion_profile (user_id) VALUES ($1) ...
      if (/INSERT INTO rr_companion_profile/i.test(text)) {
        const userId = Number(params[0]);
        if (!profiles.has(userId)) profiles.set(userId, defaultRow(userId));
        const returning = /RETURNING \*/i.test(text);
        return { rows: returning ? [{ ...profiles.get(userId)! }] : [] };
      }

      // UPDATE rr_companion_profile SET a = $2, b = $3 ... WHERE user_id = $1 RETURNING *
      if (/UPDATE rr_companion_profile SET/i.test(text)) {
        const userId = Number(params[0]);
        const row = profiles.get(userId) ?? defaultRow(userId);
        const setClause = text.match(/SET (.*) WHERE/i)?.[1] ?? "";
        for (const assignment of setClause.split(",").map((s) => s.trim())) {
          const m = assignment.match(/^(\w+) = \$(\d+)$/);
          if (m) {
            row[m[1]!] = params[Number(m[2]) - 1];
            continue;
          }
          // Literal string assignment, e.g. profanity_level = 'none'
          const lit = assignment.match(/^(\w+) = '([^']*)'$/);
          if (lit) {
            row[lit[1]!] = lit[2];
          }
          if (/^companion_selected_at = COALESCE/i.test(assignment)) {
            row.companion_selected_at ??= "2026-01-01T00:00:00.000Z";
          }
          // "updated_at = NOW()" and similar are ignored
        }
        profiles.set(userId, row);
        return { rows: [{ ...row }] };
      }

      // SELECT * FROM rr_companion_profile WHERE user_id = $1
      if (/SELECT \* FROM rr_companion_profile/i.test(text)) {
        const userId = Number(params[0]);
        const row = profiles.get(userId);
        return { rows: row ? [{ ...row }] : [] };
      }

      // Memory table queries — empty
      if (/rr_companion_memory/i.test(text)) {
        return { rows: [] };
      }

      return { rows: [] };
    }
    async connect() {
      return {
        query: this.query.bind(this),
        release() {},
      };
    }
    async end() {}
  }
  return { Pool: FakePool };
});

// OpenAI mock so the router module loads offline.
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: vi.fn() } },
    images: { generate: vi.fn() },
  },
}));

// vi.hoisted runs before the hoisted static imports below — without it,
// companion.ts would read process.env.SESSION_SECRET at import time (module
// imports are hoisted above this file's top-level statements) and get
// undefined on a clean checkout, making every request fail with 401.
const JWT_TEST_SECRET = vi.hoisted(() => {
  const secret = process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long";
  process.env.SESSION_SECRET = secret;
  return secret;
});

// ── import after mocks ───────────────────────────────────────────────────────
import companionRouter from "./companion.js";
import {
  buildCompanionSystemPrompt,
  LEVELS,
  type CompanionProfile,
} from "./openai/persona.js";
import jwt from "jsonwebtoken";

// ── server setup ─────────────────────────────────────────────────────────────
let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", companionRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function tokenFor(userId: number): string {
  return jwt.sign({ userId }, JWT_TEST_SECRET, { expiresIn: "5m" });
}

async function putProfile(userId: number, body: Record<string, unknown>) {
  const r = await fetch(`${base}/companion/profile`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokenFor(userId)}`,
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as any };
}

async function getProfile(userId: number) {
  const r = await fetch(`${base}/companion/profile`, {
    headers: { authorization: `Bearer ${tokenFor(userId)}` },
  });
  return { status: r.status, body: (await r.json()) as any };
}

// ── tests ────────────────────────────────────────────────────────────────────

describe("companion profile round-trip preserves character_type", () => {
  it("round-trips the complete wizard payload without dropping any setting", async () => {
    const wizardPayload = {
      character_type: "karen",
      cultural_voice: "british",
      sex: "nonbinary",
      age_bracket: "senior",
      personality_dial: 0,
      tone_dial: 100,
      profanity_level: "medium",
      sexual_content_level: "medium",
      frequency_dial: 0,
      companion_name: "Morgan",
      speak_language: "en",
      ethnicity: "white",
      portrait_url: null,
      wizard_completed: true,
    };

    const put = await putProfile(100, wizardPayload);
    expect(put.status).toBe(200);

    const got = await getProfile(100);
    expect(got.status).toBe(200);
    expect(got.body.profile).toMatchObject(wizardPayload);

    const reloaded = got.body.profile as CompanionProfile;
    const prompt = buildCompanionSystemPrompt(reloaded);
    expect(prompt).toContain("Vulgarity level: MEDIUM.");
    expect(prompt).toContain(LEVELS[1.5]);
    expect(prompt).not.toContain("Vulgarity level: MILD.");
    expect(prompt).not.toContain("Vulgarity level: HEAVY.");
  });

  it("saves a zen profile via PUT and reads back character_type exactly", async () => {
    const put = await putProfile(101, {
      character_type: "zen",
      companion_name: "Sage",
    });
    expect(put.status).toBe(200);
    expect(put.body.profile.character_type).toBe("zen");

    const got = await getProfile(101);
    expect(got.status).toBe(200);
    expect(got.body.profile.character_type).toBe("zen");
    expect(got.body.profile.companion_name).toBe("Sage");
  });

  it("reloaded zen profile still produces a prompt containing CHARACTER INTEGRITY", async () => {
    await putProfile(102, { character_type: "zen" });
    const got = await getProfile(102);
    const reloaded = got.body.profile as CompanionProfile;

    expect(reloaded.character_type).toBe("zen");
    const prompt = buildCompanionSystemPrompt(reloaded);
    expect(prompt).toContain("CHARACTER INTEGRITY");
  });

  it("round-trips every non-Karen character type without coercion to karen", async () => {
    const nonKaren = [
      "best_friend",
      "reverend",
      "comedian",
      "coach",
      "spouse",
      "enemy",
      "professor",
      "zen",
      "motivator",
    ];
    let userId = 200;
    for (const charType of nonKaren) {
      userId += 1;
      await putProfile(userId, { character_type: charType });
      const got = await getProfile(userId);
      expect(got.body.profile.character_type).toBe(charType);
      const prompt = buildCompanionSystemPrompt(got.body.profile as CompanionProfile);
      expect(prompt, `${charType} lost its CHARACTER INTEGRITY block after DB round-trip`).toContain(
        "CHARACTER INTEGRITY",
      );
    }
  });

  it("karen round-trips as karen and does NOT get the CHARACTER INTEGRITY block", async () => {
    await putProfile(300, { character_type: "karen" });
    const got = await getProfile(300);
    expect(got.body.profile.character_type).toBe("karen");
    const prompt = buildCompanionSystemPrompt(got.body.profile as CompanionProfile);
    expect(prompt).not.toContain("CHARACTER INTEGRITY");
  });

  it("a partial update (name only) does not reset an existing zen character to karen", async () => {
    await putProfile(400, { character_type: "zen" });
    // Second save omits character_type entirely — the dynamic SET clause
    // must not touch the stored value.
    await putProfile(400, { companion_name: "Lotus" });
    const got = await getProfile(400);
    expect(got.body.profile.character_type).toBe("zen");
    expect(got.body.profile.companion_name).toBe("Lotus");
  });
});

describe("kid-safe invariant is enforced on write and read", () => {
  it("a partial update switching to 'kid' clamps stored profanity/sexual levels to none", async () => {
    // Start as an adult character with maximally-unsafe levels stored.
    await putProfile(500, {
      character_type: "enemy",
      profanity_level: "unhinged",
      sexual_content_level: "explicit",
    });
    let got = await getProfile(500);
    expect(got.body.profile.profanity_level).toBe("unhinged");
    expect(got.body.profile.sexual_content_level).toBe("explicit");

    // Partial update: change ONLY the character_type to a kid-safe one. The
    // server must clamp based on the resulting row, forcing both levels to none
    // and persisting the correction to the DB.
    const put = await putProfile(500, { character_type: "kid" });
    expect(put.status).toBe(200);
    expect(put.body.profile.character_type).toBe("kid");
    expect(put.body.profile.profanity_level).toBe("none");
    expect(put.body.profile.sexual_content_level).toBe("none");

    // The stored row itself must now be safe.
    const store = (globalThis as any).__companionProfilesStore as Map<number, Record<string, unknown>>;
    const stored = store.get(500)!;
    expect(stored.profanity_level).toBe("none");
    expect(stored.sexual_content_level).toBe("none");

    got = await getProfile(500);
    expect(got.body.profile.profanity_level).toBe("none");
    expect(got.body.profile.sexual_content_level).toBe("none");
  });

  it("a legacy unsafe kid-safe row reads back as none/none", async () => {
    // Seed a legacy row directly into the store, bypassing the write clamp —
    // this simulates a dragon row written before the invariant existed.
    const store = (globalThis as any).__companionProfilesStore as Map<number, Record<string, unknown>>;
    store.set(501, {
      user_id: 501,
      character_type: "dragon",
      cultural_voice: "american",
      sex: "female",
      age_bracket: "middle",
      personality_dial: 100,
      tone_dial: 80,
      profanity_level: "unhinged",
      sexual_content_level: "explicit",
      frequency_dial: 100,
      companion_name: "Puff",
      portrait_url: null,
      speak_language: "en",
      wizard_completed: true,
    });

    const got = await getProfile(501);
    expect(got.status).toBe(200);
    expect(got.body.profile.character_type).toBe("dragon");
    expect(got.body.profile.profanity_level).toBe("none");
    expect(got.body.profile.sexual_content_level).toBe("none");
  });
});
