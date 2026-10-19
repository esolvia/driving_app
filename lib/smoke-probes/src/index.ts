/**
 * Single source of truth for the production sign-up/onboard smoke probes.
 *
 * Consumed by BOTH:
 * - artifacts/api-server/src/lib/prodSmokeCheck.ts (automatic post-publish check)
 * - artifacts/road-rage-mobile/tests/smoke/prodNetworking.smoke.ts (opt-in script)
 *
 * Add or rename a probed endpoint HERE so neither copy can drift.
 * Pure constants only — no runtime dependencies (this file is bundled by
 * esbuild into the api-server and loaded by tsx for the mobile smoke script).
 */

export const SMOKE_PROD_DOMAIN = "drive-directions.replit.app";
export const SMOKE_REQUEST_TIMEOUT_MS = 15_000;

export interface SmokeProbeSpec {
  /** Human-readable probe name used in test titles / failure logs. */
  name: string;
  /** Request path on the production domain, e.g. "/api/auth/register". */
  path: string;
  method: "GET" | "POST";
  /** JSON string body for POST probes. */
  body?: string;
  /**
   * What "healthy" means:
   * - "json200": expects HTTP 200 with a JSON object body.
   * - "routeMounted": empty-body POST; any 4xx validation error is fine,
   *   404/5xx means the route is gone or broken.
   */
  expect: "json200" | "routeMounted";
}

export const SMOKE_PROBES: SmokeProbeSpec[] = [
  {
    name: "GET /api/stats/founding (onboard + sign-up screens)",
    path: "/api/stats/founding",
    method: "GET",
    expect: "json200",
  },
  ...(
    [
      ["/api/auth/send-otp", "sign-up screen"],
      ["/api/auth/register", "onboard screen"],
      ["/api/auth/verify-otp", "sign-up screen"],
    ] as const
  ).map(
    ([path, screen]): SmokeProbeSpec => ({
      name: `POST ${path} (${screen})`,
      path,
      method: "POST",
      body: "{}",
      expect: "routeMounted",
    }),
  ),
];
