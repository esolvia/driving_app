---
name: Clerk Expo DEV LOGIN
description: Working DEV LOGIN strategy for Clerk Expo v4 — ticket, not password or email_code.
---

## Rule
The DEV LOGIN button in sign-in.tsx must use the **ticket** strategy. Other strategies fail:
- `email_code` + `attemptFirstFactor` → `attemptFirstFactor is not a function` (non-standard SDK)
- `password` → triggers `needs_client_trust` on new devices, magic code `424242` does NOT resolve it
- `email_code` + `signIn.mfa.verifyEmailCode('424242')` → also doesn't resolve `needs_client_trust`

**Working flow:**
1. `POST /api/dev/test-session` → returns `{ ticket, clerkId, email }`
2. `await signIn!.create({ strategy: 'ticket', ticket: data.ticket })`
3. Check `signIn!.status` (the REACTIVE object mutated in place) — **not** the return value
4. If `'complete'`: `await signIn!.finalize({ navigate: () => router.replace('/') })`

**Why:** The Clerk Expo v4 SDK mutates `signIn` in place. The return value of `create()` has `status: undefined` but `signIn.status` (the hook's reactive object) is updated correctly.

**Server side (`/api/dev/test-session`):** Uses `client.signInTokens.createSignInToken({ userId, expiresInSeconds: 600 })` — the `.token` property is the ticket value.
