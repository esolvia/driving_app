/**
 * Confirms that the API schema rejects grudgeLevel values above 5,
 * catching a crafted POST body that bypasses the internal clamp in systemPrompt.
 *
 * Strategy:
 *  - The GenerateRageQuipBody zod schema enforces grudgeLevel 0–5 via .max(5).
 *    A crafted body with grudgeLevel: 6 (or higher) must fail schema validation
 *    so the route returns 400 before any OpenAI call is made.
 *  - systemPrompt() also internally clamps to [0, 5] as a second safety net;
 *    these tests confirm that net holds even if the schema were somehow bypassed.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import { GenerateRageQuipBody } from "@workspace/api-zod";
import { systemPrompt, GRUDGE_NOTES } from "./persona";

// ── Schema boundary: grudgeLevel above 5 must be rejected ───────────────────

describe("GenerateRageQuipBody schema — grudgeLevel ceiling at 5", () => {
  it("grudgeLevel 5 (maximum) is accepted", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 5,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.grudgeLevel).toBe(5);
    }
  });

  it("grudgeLevel 6 is rejected — crafted body must not reach the route handler", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 6,
    });
    expect(result.success).toBe(false);
  });

  it("grudgeLevel 999 is rejected", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "arrival",
      rageLevel: 3,
      grudgeLevel: 999,
    });
    expect(result.success).toBe(false);
  });

  it("grudgeLevel -1 is rejected (below floor)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: -1,
    });
    expect(result.success).toBe(false);
  });

  it("grudgeLevel 0 (minimum) is accepted", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 0,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.grudgeLevel).toBe(0);
    }
  });

  it("grudgeLevel 4.5 (non-integer) is rejected", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 4.5,
    });
    expect(result.success).toBe(false);
  });
});

// ── Internal safety net: systemPrompt clamps any out-of-range grudgeLevel ───

describe("systemPrompt — internal clamp holds even if schema is bypassed", () => {
  it("grudgeLevel 6 passed directly clamps to 5 — produces FULL MELTDOWN note", () => {
    const prompt = systemPrompt(2, undefined, 6);
    // Clamped to 5 → must include the level-5 grudge note
    expect(prompt).toContain(GRUDGE_NOTES[5]!.slice(0, 30));
    expect(prompt).toContain("FULL MELTDOWN");
  });

  it("grudgeLevel 999 passed directly clamps to 5 — same as grudgeLevel 5", () => {
    const promptCrafted = systemPrompt(2, undefined, 999);
    const promptMax     = systemPrompt(2, undefined, 5);
    expect(promptCrafted).toBe(promptMax);
  });

  it("grudgeLevel 6 and grudgeLevel 5 produce the same system prompt", () => {
    const prompt6 = systemPrompt(2, undefined, 6);
    const prompt5 = systemPrompt(2, undefined, 5);
    expect(prompt6).toBe(prompt5);
  });
});
