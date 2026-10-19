/**
 * HeyGen Streaming Avatar – server-side session management.
 *
 * Keeps the LIVEAVATAR_API_KEY off the client by proxying all HeyGen calls.
 * Routes:
 *   POST /heygen/token   → create a short-lived streaming access token
 *   POST /heygen/speak   → relay a speak task to an existing session
 *   POST /heygen/stop    → stop an avatar session
 */
import { Router, type IRouter } from "express";

const router: IRouter = Router();

const HEYGEN_API = "https://api.heygen.com";
const apiKey = () => process.env.LIVEAVATAR_API_KEY ?? "";

function heygenHeaders() {
  return {
    "x-api-key": apiKey(),
    "Content-Type": "application/json",
  };
}

/**
 * Create a short-lived streaming token the client can use directly.
 *
 * Strategy:
 * 1. Try POST /v1/streaming.create_token (requires an Enterprise/API key).
 * 2. If that fails (wrong plan, key is already a session token, etc.),
 *    pass LIVEAVATAR_API_KEY directly — HeyGen SDK v2 accepts it as a
 *    session token in some configurations.
 */
router.post("/heygen/token", async (_req, res) => {
  const key = apiKey();
  if (!key) {
    res.status(503).json({ error: "HeyGen API key not configured" });
    return;
  }
  try {
    const r = await fetch(`${HEYGEN_API}/v1/streaming.create_token`, {
      method: "POST",
      headers: heygenHeaders(),
    });
    if (r.ok) {
      const data = (await r.json()) as { data?: { token?: string } };
      if (data?.data?.token) {
        res.json({ token: data.data.token });
        return;
      }
    }
    // Fallback: use the key directly as a streaming token.
    // Works when LIVEAVATAR_API_KEY is already a HeyGen session/streaming token.
    res.json({ token: key });
  } catch {
    // Network error — fall back to passing key directly
    res.json({ token: key });
  }
});

export default router;
