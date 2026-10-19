/**
 * First-use companion profile coverage.
 *
 * A missing profile must create and return the current neutral defaults. The
 * stateful pg fake keeps the INSERT path honest: it records the SQL-bound
 * values, retains the row, and lets the second request prove no duplicate
 * insert was attempted.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import http from "node:http";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";

const profileRows = new Map<number, Record<string, unknown>>();
let profileInsertCount = 0;

vi.mock("pg", () => {
  class FakePool {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, " ").trim();

      if (/^(CREATE|ALTER)/i.test(text)) return { rows: [] };

      if (/SELECT \* FROM rr_companion_profile/i.test(text)) {
        const row = profileRows.get(Number(params[0]));
        return { rows: row ? [{ ...row }] : [] };
      }

      if (/INSERT INTO rr_companion_profile/i.test(text)) {
        const userId = Number(params[0]);
        if (!profileRows.has(userId)) {
          profileInsertCount += 1;
          profileRows.set(userId, {
            user_id: userId,
            character_type: params[1],
            cultural_voice: params[2],
            sex: params[3],
            age_bracket: params[4],
            personality_dial: params[5],
            tone_dial: params[6],
            profanity_level: params[7],
            sexual_content_level: params[8],
            frequency_dial: params[9],
            companion_name: params[10],
            portrait_url: null,
            ethnicity: "white",
            speak_language: "en",
            wizard_completed: false,
            reply_length: "medium",
          });
        }
        return { rows: [{ ...profileRows.get(userId)! }] };
      }

      if (/UPDATE rr_companion_profile SET/i.test(text)) {
        const userId = Number(params[0]);
        const row = profileRows.get(userId);
        if (!row) return { rows: [] };
        const setClause = text.match(/SET (.*) WHERE/i)?.[1] ?? "";
        for (const assignment of setClause.split(",").map((part) => part.trim())) {
          const parameterized = assignment.match(/^(\w+) = \$(\d+)$/);
          if (parameterized) {
            row[parameterized[1]!] = params[Number(parameterized[2]) - 1];
          }
          if (/^companion_selected_at = COALESCE/i.test(assignment)) {
            row.companion_selected_at ??= "2026-01-01T00:00:00.000Z";
          }
        }
        return { rows: [{ ...row }] };
      }

      if (/rr_companion_memory/i.test(text)) return { rows: [] };
      return { rows: [] };
    }
    async connect() {
      return {
        query: this.query.bind(this),
        release() {},
      };
    }
  }

  return { Pool: FakePool };
});

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: vi.fn() } },
    images: { generate: vi.fn() },
  },
}));

const JWT_TEST_SECRET = vi.hoisted(() => {
  const secret = process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long";
  process.env.SESSION_SECRET = secret;
  return secret;
});

import companionRouter from "./companion.js";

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

function authHeaders(userId: number, json = false) {
  return {
    ...(json ? { "content-type": "application/json" } : {}),
    authorization: `Bearer ${jwt.sign({ userId }, JWT_TEST_SECRET, { expiresIn: "5m" })}`,
  };
}

async function getProfile(userId: number) {
  const response = await fetch(`${base}/companion/profile`, {
    headers: authHeaders(userId),
  });
  return { status: response.status, body: await response.json() as any };
}

async function putProfile(userId: number, body: Record<string, unknown>) {
  const response = await fetch(`${base}/companion/profile`, {
    method: "PUT",
    headers: authHeaders(userId, true),
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as any };
}

describe("companion profile first use", () => {
  it("creates and returns neutral defaults, then returns that same row without another insert", async () => {
    const userId = 8_581;
    const before = profileInsertCount;

    const first = await getProfile(userId);
    expect(first.status).toBe(200);
    expect(first.body.profile).toMatchObject({
      user_id: userId,
      character_type: "buddy",
      cultural_voice: "american",
      sex: "female",
      age_bracket: "middle",
      personality_dial: 50,
      tone_dial: 50,
      profanity_level: "mild",
      sexual_content_level: "none",
      frequency_dial: 60,
      companion_name: "Buddy",
    });
    expect(profileRows.get(userId)).toMatchObject(first.body.profile);
    expect(profileInsertCount).toBe(before + 1);

    const second = await getProfile(userId);
    expect(second.status).toBe(200);
    expect(second.body.profile).toEqual(first.body.profile);
    expect(profileInsertCount).toBe(before + 1);
  });

  it("keeps numeric dials within 0–100 and rejects invalid profanity levels", async () => {
    const userId = 8_581;

    const saved = await putProfile(8_582, { profanity_level: "none" });
    expect(saved.status).toBe(200);
    expect(saved.body.profile).toMatchObject({
      personality_dial: 50,
      tone_dial: 50,
      frequency_dial: 60,
    });

    const invalid = await putProfile(userId, { profanity_level: "extreme" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toMatch(/profanity_level/);
  });

  it("accepts none as a valid profanity level", async () => {
    const saved = await putProfile(8_582, { profanity_level: "none" });

    expect(saved.status).toBe(200);
    expect(saved.body.profile.profanity_level).toBe("none");
  });

  it("migrates only the exact pre-wizard Karen placeholder to neutral Buddy", async () => {
    const userId = 8_583;
    profileRows.set(userId, {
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
      wizard_completed: false,
      companion_selected_at: null,
    });

    const result = await getProfile(userId);

    expect(result.status).toBe(200);
    expect(result.body.profile).toMatchObject({
      character_type: "buddy",
      companion_name: "Buddy",
      personality_dial: 50,
      tone_dial: 50,
      profanity_level: "mild",
      frequency_dial: 60,
      wizard_completed: false,
    });
  });

  it("keeps a Karen profile untouched after an explicit wizard completion", async () => {
    const userId = 8_584;
    profileRows.set(userId, {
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
      wizard_completed: true,
      companion_selected_at: "2026-01-01T00:00:00.000Z",
    });

    const result = await getProfile(userId);

    expect(result.status).toBe(200);
    expect(result.body.profile).toMatchObject({
      character_type: "karen",
      companion_name: "Karen",
      wizard_completed: true,
    });
  });

  it("creates neutral Buddy when a partial PUT arrives before the first GET", async () => {
    const userId = 8_585;

    const result = await putProfile(userId, { reply_length: "short" });

    expect(result.status).toBe(200);
    expect(result.body.profile).toMatchObject({
      character_type: "buddy",
      companion_name: "Buddy",
      wizard_completed: false,
      reply_length: "short",
    });
  });

  it("neutralizes an existing legacy Karen placeholder before a partial PUT", async () => {
    const userId = 8_586;
    profileRows.set(userId, {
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
      wizard_completed: false,
      companion_selected_at: null,
    });

    const result = await putProfile(userId, { frequency_dial: 35 });

    expect(result.status).toBe(200);
    expect(result.body.profile).toMatchObject({
      character_type: "buddy",
      companion_name: "Buddy",
      personality_dial: 50,
      tone_dial: 50,
      profanity_level: "mild",
      frequency_dial: 35,
      wizard_completed: false,
    });
  });

  it("preserves the old-looking Karen values when the PUT explicitly chooses Karen", async () => {
    const userId = 8_587;
    profileRows.set(userId, {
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
      wizard_completed: false,
      companion_selected_at: null,
    });

    const result = await putProfile(userId, { character_type: "karen" });

    expect(result.status).toBe(200);
    expect(result.body.profile).toMatchObject({
      character_type: "karen",
      companion_name: "Karen",
      personality_dial: 100,
      tone_dial: 80,
      profanity_level: "unhinged",
      frequency_dial: 100,
    });

    const reloaded = await getProfile(userId);
    expect(reloaded.body.profile.character_type).toBe("karen");
    expect(profileRows.get(userId)?.companion_selected_at).toBeTruthy();
  });
});
