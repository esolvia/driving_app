/**
 * DEV-ONLY routes — never loaded in production.
 * Provides a one-click test session for E2E testing that bypasses Cloudflare
 * CAPTCHA and Clerk's bot-protection on the sign-up form.
 */
import { Router } from 'express';
import { createClerkClient } from '@clerk/express';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const router = Router();

const TEST_EMAIL = 'e2e.testdriver@mailtest.dev';
const TEST_FIRST = 'E2E';
const TEST_LAST  = 'TestDriver';
const TEST_PHONE = '+15550000001';

router.post('/test-session', async (_req, res) => {
  try {
    const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });

    // ── 1. Find or create the permanent E2E test user ─────────────────────────
    let clerkUser: Awaited<ReturnType<typeof client.users.createUser>> | undefined;
    const existing = await client.users.getUserList({ emailAddress: [TEST_EMAIL] });
    if (existing.data.length > 0) {
      clerkUser = existing.data[0] as any;
    } else {
      clerkUser = await client.users.createUser({
        emailAddress: [TEST_EMAIL],
        firstName: TEST_FIRST,
        lastName:  TEST_LAST,
        password:  '[REDACTED]',
        skipPasswordChecks: true,
      }) as any;
    }

    const clerkId = clerkUser!.id;

    // ── 2. Ensure the DB profile exists with phone_verified = true ────────────
    await pool.query(`
      INSERT INTO rr_users (clerk_id, name, email, phone, phone_verified, username)
      VALUES ($1, $2, $3, $4, TRUE, $5)
      ON CONFLICT (clerk_id) DO UPDATE
        SET phone_verified = TRUE,
            name  = EXCLUDED.name,
            email = EXCLUDED.email
    `, [
      clerkId,
      `${TEST_FIRST} ${TEST_LAST}`,
      TEST_EMAIL,
      TEST_PHONE,
      'e2e_testdriver',
    ]);

    // ── 3. Create a short-lived sign-in token (valid for 10 min) ─────────────
    const tokenObj = await client.signInTokens.createSignInToken({
      userId: clerkId,
      expiresInSeconds: 600,
    });

    res.json({ ticket: tokenObj.token, clerkId, email: TEST_EMAIL });
  } catch (err: any) {
    console.error('[DEV] test-session error:', err);
    res.status(500).json({ error: err?.message ?? 'Failed to create test session' });
  }
});

export default router;
