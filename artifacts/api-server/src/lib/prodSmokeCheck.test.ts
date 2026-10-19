import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertOnCall } from "./prodSmokeCheck.js";

const TWILIO_ENV_KEYS = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_PHONE_NUMBER",
  "ONCALL_ALERT_PHONE",
] as const;

const savedEnv = Object.fromEntries(
  TWILIO_ENV_KEYS.map((key) => [key, process.env[key]]),
) as Record<(typeof TWILIO_ENV_KEYS)[number], string | undefined>;

let fetchMock: ReturnType<typeof vi.fn>;

function setCompleteTwilioConfig(): void {
  process.env.TWILIO_ACCOUNT_SID = "AC_test";
  process.env.TWILIO_AUTH_TOKEN = "secret";
  process.env.TWILIO_PHONE_NUMBER = "+15550000001";
  process.env.ONCALL_ALERT_PHONE = "+15550000002";
}

beforeEach(() => {
  for (const key of TWILIO_ENV_KEYS) delete process.env[key];
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of TWILIO_ENV_KEYS) {
    const saved = savedEnv[key];
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
});

describe("alertOnCall", () => {
  it("swallows missing Twilio credentials without attempting a request", async () => {
    process.env.ONCALL_ALERT_PHONE = "+15550000002";

    await expect(alertOnCall(["sign-up endpoint returned 500"])).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("swallows a missing on-call phone number without attempting a request", async () => {
    setCompleteTwilioConfig();
    delete process.env.ONCALL_ALERT_PHONE;

    await expect(alertOnCall(["onboard route was not found"])).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("swallows a non-OK Twilio response", async () => {
    setCompleteTwilioConfig();
    fetchMock.mockResolvedValue(new Response("bad request", { status: 400 }));

    await expect(alertOnCall(["sign-up endpoint returned 500"])).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("swallows a thrown network error or timeout", async () => {
    setCompleteTwilioConfig();
    fetchMock.mockRejectedValue(new Error("request timed out"));

    await expect(alertOnCall(["onboard endpoint timed out"])).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("includes the first three failures and summarizes the remaining failures", async () => {
    setCompleteTwilioConfig();
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    const failures = [
      "signup: expected 200, got 500",
      "onboard: route not found",
      "session: request timed out",
      "profile: response was not JSON",
      "places: request failed",
    ];

    await expect(alertOnCall(failures)).resolves.toBeUndefined();

    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = new URLSearchParams(options.body as string).get("Body");
    expect(body).toContain(failures[0]);
    expect(body).toContain(failures[1]);
    expect(body).toContain(failures[2]);
    expect(body).not.toContain(failures[3]);
    expect(body).not.toContain(failures[4]);
    expect(body).toContain("(+2 more — see deployment logs)");
  });
});