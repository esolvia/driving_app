---
name: Phone auth + enemies list
description: Architecture decisions for Road Rage auth (phone-only OTP via Twilio/JWT) and enemies/insults system
---

# Phone Auth + Enemies/Insults — Decisions

## Auth architecture
- **Clerk has been fully removed.** Auth is now phone-only: Twilio Verify OTP → custom JWT (SESSION_SECRET).
- Sign-up: name + phone → `POST /api/auth/send-otp` → `POST /api/auth/verify-otp` (with `name`) → JWT stored in SecureStore.
- Sign-in: phone → `POST /api/auth/send-otp` → `POST /api/auth/verify-otp` (no `name`) → JWT stored in SecureStore.
- JWT payload: `{ userId: number, phone: string }`, 90-day expiry.
- Mobile auth context: `context/AuthContext.tsx` — provides `isLoaded`, `isSignedIn`, `user`, `getToken`, `signOut`, `signIn`. Hook: `useRageAuth()`.
- In dev (no Twilio env vars): OTP is printed to API server console.
- Twilio Verify configured via: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SID.

**Why:** Replit-managed Clerk did not support phone sign-in. Phone-only auth is lower friction on mobile (no email/password to remember) and Twilio was already wired up.

**How to apply:** Never import from `@clerk/expo` or `@clerk/express` in this codebase — they are gone. Use `useRageAuth()` in mobile, JWT middleware in server.

## Server auth middleware
- `requireAuth` in `routes/users.ts`: validates `Authorization: Bearer <jwt>`, sets `req.userId` (integer DB id).
- `routes/auth.ts`: public routes for send-otp + verify-otp (no auth required).
- DB migration: `rr_users_phone_key` UNIQUE constraint on `phone` added at first request.

## DB tables
- `rr_users` — id (PK), name, phone (UNIQUE), phone_verified, username (clerk_id column still exists but unused)
- `rr_enemies` — user_id, enemy_id, status (pending/accepted)
- `rr_insults` — sender_id, recipient_id, message, delivered
- `rr_phone_otp` — phone, code, expires_at, used

## Route structure
- `(auth)/_layout.tsx` — redirects to `/` if already signed in; contains sign-up, sign-in screens
- `index.tsx` — auth router: checks `isSignedIn`, then `consented` for gate vs map (no phone check — all auth users have verified phone)
- `phone.tsx` — redirects to `/gate` (no longer a real screen)

## API auth pattern
- All new routes use `requireAuth` middleware: validates JWT, sets `req.userId` (integer)
- Mobile uses `lib/authApi.ts` (apiGet/apiPost/apiPut/apiDelete) with Bearer token from `getToken()`
- Existing rage/maps/hazard routes remain unauthenticated

## Enemies/insults business rules
- 3 insults per enemy per day (enforced server-side in POST /api/enemies/:id/insult)
- Karen generates insults via GPT-4o-mini using `@workspace/integrations-openai-ai-server`
- Pending insults delivered on gate screen open (Karen reads them aloud then marks delivered)
- 💀 skull emoji in gate.tsx status strip navigates to /enemies

## API import rule (reminder)
- api-server: NEVER import openai directly. Use `import { openai } from "@workspace/integrations-openai-ai-server"`
- api-server: NEVER import zod directly. Use `@workspace/api-zod` or manual validation
