import { describe, expect, it } from "vitest";
import {
  isTemporaryDallEUrl,
  sanitizeStoredPortraitUrl,
} from "./portraitUrls";

describe("saved companion portrait URLs", () => {
  it("hides expiring DALL-E Azure URLs from older profiles", () => {
    const temporary =
      "https://oaidalleapiprodscus.blob.core.windows.net/private/org/img/generated.png?se=2026-08-20T12%3A00%3A00Z";

    expect(isTemporaryDallEUrl(temporary)).toBe(true);
    expect(sanitizeStoredPortraitUrl(temporary)).toBeNull();
  });

  it("keeps permanent object-storage paths", () => {
    const permanent =
      "/api/storage/objects/companion-portraits/42/123e4567-e89b-12d3-a456-426614174000.png";

    expect(isTemporaryDallEUrl(permanent)).toBe(false);
    expect(sanitizeStoredPortraitUrl(permanent)).toBe(permanent);
  });

  it("canonicalizes an absolute object-storage URL to its stored path", () => {
    const permanent =
      "https://example.com/api/storage/objects/companion-portraits/42/123e4567-e89b-12d3-a456-426614174000.png";

    expect(sanitizeStoredPortraitUrl(permanent)).toBe(
      "/api/storage/objects/companion-portraits/42/123e4567-e89b-12d3-a456-426614174000.png",
    );
  });

  it("rejects arbitrary remote image URLs", () => {
    expect(
      sanitizeStoredPortraitUrl("https://images.example.com/portrait.png"),
    ).toBeNull();
  });
});