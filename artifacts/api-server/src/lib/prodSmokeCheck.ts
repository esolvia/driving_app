import {
  SMOKE_PROBES,
  SMOKE_PROD_DOMAIN,
  SMOKE_REQUEST_TIMEOUT_MS,
  type SmokeProbeSpec,
} from "@workspace/smoke-probes";
import { logger } from "./logger";

/**
 * Post-publish production smoke-check.
 *
 * The probed endpoints come from the shared @workspace/smoke-probes package —
 * the same source of truth used by the opt-in mobile script
 * (artifacts/road-rage-mobile/tests/smoke/prodNetworking.smoke.ts) — so the
 * two can't drift. Probes the live sign-up / onboard endpoints over the
 * public production domain so a broken publish is caught immediately after
 * deploy, not when someone remembers to run the script by hand.
 *
 * Runs automatically a short delay after the production server boots (i.e.
 * after every publish and every autoscale cold start). Failures are
 * non-fatal — they emit a loud `PROD SMOKE-CHECK FAILED` error into the
 * deployment logs as the visible failure signal, and additionally page
 * on-call with a Twilio SMS (set ONCALL_ALERT_PHONE, in E.164 form, to the
 * number that should receive the page). Alert delivery failures are logged
 * and never crash the server.
 *
 * Disabled outside production; can be force-disabled with SMOKE_CHECK_DISABLED=1.
 */

const PROD_BASE = `https://${SMOKE_PROD_DOMAIN}`;

// Give the deploy's traffic cutover a moment so we probe the new build, not
// the previous one still serving during health-check switchover.
const START_DELAY_MS = 30_000;

async function probe(spec: SmokeProbeSpec): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SMOKE_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${PROD_BASE}${spec.path}`, {
      method: spec.method,
      ...(spec.body !== undefined
        ? {
            headers: { "Content-Type": "application/json" },
            body: spec.body,
          }
        : {}),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

/** Returns a failure reason, or null when the probe response is healthy. */
async function checkResponse(
  spec: SmokeProbeSpec,
  res: Response,
): Promise<string | null> {
  switch (spec.expect) {
    case "json200": {
      if (res.status !== 200) return `expected 200, got ${res.status}`;
      const body: unknown = await res.json().catch(() => null);
      if (typeof body !== "object" || body === null) {
        return "response was not a JSON object";
      }
      return null;
    }
    case "routeMounted": {
      // Empty JSON body: any 4xx validation error means the route is mounted;
      // 404/5xx or HTML means the route is gone.
      if (res.status === 404) return `route ${spec.path} not found (404)`;
      if (res.status >= 500) return `route ${spec.path} returned ${res.status}`;
      return null;
    }
    default: {
      const exhausted: never = spec.expect;
      return `unknown probe expectation: ${String(exhausted)}`;
    }
  }
}

/**
 * Page on-call via Twilio SMS with the smoke-check failure reasons.
 *
 * Best-effort by design: any misconfiguration or Twilio error is logged and
 * swallowed — an alerting failure must never crash the production server.
 * Requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER (the
 * from-number) and ONCALL_ALERT_PHONE (the E.164 number to page).
 */
export async function alertOnCall(failures: string[]): Promise<void> {
  try {
    const accountSid = process.env["TWILIO_ACCOUNT_SID"];
    const authToken = process.env["TWILIO_AUTH_TOKEN"];
    const fromNumber = process.env["TWILIO_PHONE_NUMBER"];
    const toNumber = process.env["ONCALL_ALERT_PHONE"];

    if (!accountSid || !authToken || !fromNumber) {
      logger.error(
        "Smoke-check alert NOT sent — Twilio credentials missing (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_PHONE_NUMBER)",
      );
      return;
    }
    if (!toNumber) {
      logger.error(
        "Smoke-check alert NOT sent — ONCALL_ALERT_PHONE is not set; set it to the E.164 number that should be paged",
      );
      return;
    }

    // Keep the SMS short: list the first few reasons, count the rest.
    const MAX_REASONS = 3;
    const shown = failures.slice(0, MAX_REASONS);
    const extra = failures.length - shown.length;
    const body =
      `🚨 PROD SMOKE-CHECK FAILED on ${SMOKE_PROD_DOMAIN} — sign-up/onboard flow may be broken.\n` +
      shown.map((f) => `• ${f}`).join("\n") +
      (extra > 0 ? `\n(+${extra} more — see deployment logs)` : "");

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
          To: toNumber,
          From: fromNumber,
          Body: body,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      logger.error(
        { status: resp.status, detail: detail.slice(0, 300) },
        "Smoke-check alert SMS failed — Twilio returned an error",
      );
      return;
    }

    logger.info({ to: toNumber }, "Smoke-check failure alert SMS sent to on-call");
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : err },
      "Smoke-check alert SMS failed — send threw",
    );
  }
}

export async function runProdSmokeCheck(): Promise<boolean> {
  const failures: string[] = [];

  for (const spec of SMOKE_PROBES) {
    try {
      const res = await probe(spec);
      const failure = await checkResponse(spec, res);
      if (failure) failures.push(`${spec.name}: ${failure}`);
    } catch (err) {
      failures.push(`${spec.name}: ${(err as Error).message}`);
    }
  }

  if (failures.length > 0) {
    logger.error(
      { failures, domain: SMOKE_PROD_DOMAIN },
      `❌ PROD SMOKE-CHECK FAILED — sign-up/onboard flow may be broken on ${SMOKE_PROD_DOMAIN}`,
    );
    await alertOnCall(failures);
    return false;
  }

  logger.info(
    { domain: SMOKE_PROD_DOMAIN, probes: SMOKE_PROBES.length },
    "✅ Prod smoke-check passed — sign-up/onboard endpoints reachable",
  );
  return true;
}

/** Schedule the smoke-check after server start. Production-only, non-fatal. */
export function scheduleProdSmokeCheck(): void {
  if (process.env["NODE_ENV"] !== "production") return;
  if (process.env["SMOKE_CHECK_DISABLED"] === "1") {
    logger.warn("Prod smoke-check disabled via SMOKE_CHECK_DISABLED=1");
    return;
  }

  const timer = setTimeout(() => {
    runProdSmokeCheck().catch((err) => {
      logger.error({ err }, "❌ PROD SMOKE-CHECK FAILED — probe runner threw");
    });
  }, START_DELAY_MS);
  // Don't keep the process alive just for the smoke-check.
  timer.unref();
}
