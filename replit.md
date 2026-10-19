# Shotgun Navigator

An AI companion navigation app. Pick your passenger — Karen, your Best Friend, a Reverend, a Comedian, a Coach, a Spouse, an Enemy, or a Professor — and let them ride shotgun and narrate your drive. Real routing (Nominatim + OSRM), OpenAI voice (tts-1), and full personality-driven commentary. Premium tier ($4.99/month via RevenueCat); first 5,000 users free for life (founding members), users 5,001–20,000 free for one year (early adopters).

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/road-rage-mobile eas:build:android` — preview Android EAS build
- `pnpm --filter @workspace/road-rage-mobile eas:build:ios` — preview iOS EAS build
- `pnpm --filter @workspace/road-rage-mobile eas:build:preview` — non-interactive preview Android + iOS EAS build
- `pnpm --filter @workspace/road-rage-mobile eas:build:production` — production Android + iOS EAS build
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5 + Fastify (api-server)
- DB: PostgreSQL (pg pool, raw SQL in api-server)
- Mobile: Expo (React Native) + Expo Router, `react-native-purchases` (RevenueCat)
- Auth: Clerk (email/password) + custom phone OTP (Twilio, dev bypass: `000000`)
- Voice: OpenAI TTS (`tts-1`) — ElevenLabs removed
- Build: esbuild (api-server), EAS Build (mobile)

## Where things live

- `artifacts/api-server/src/routes/` — all API routes (auth, rage, companion, maps, users)
- `artifacts/api-server/src/routes/openai/rage/` — per-feature rage routes (speak, rant, quips, voice-messages, utils)
- `artifacts/road-rage-mobile/app/` — Expo Router screens
- `artifacts/road-rage-mobile/lib/` — shared logic (rageApi, nav, insults, etc.)
- `artifacts/road-rage-mobile/components/` — UI components
- `scripts/src/seedRevenueCat.ts` — RevenueCat setup script (monthly, $4.99/mo)

## Architecture decisions

- OpenAI TTS only — ElevenLabs removed entirely; voice labels map via `resolveOpenAIVoice()` in `rage/utils.ts`
- Early adopter tier: `rr_early_adopter_counter` table, atomic increment, users 5,001–20,000 get 1 free year
- OSRM for routing (car only; walking = distance/1.4 m/s server-side), Nominatim for places
- `stopDrive` uses refs (not state) for destination/route/rageLevel to avoid stale closure at trip end
- No `@/` aliases in test-reachable lib files (breaks esbuild tsx test runner)

## Product

Shotgun Navigator puts a personality in your passenger seat. 8 companion archetypes, each with distinct voice and commentary style. Features: real turn-by-turn navigation, speed limit monitoring + shame, lane guidance, hazard warnings, Rage-O-Meter, Trip Report Card, saved places, multi-route selection, ETA share, daily mood, push notifications, and a full enemy/insult system.

## User preferences
- **BUILD HOLD (Aug 13, 2026):** user is testing — do NOT kick EAS builds or TestFlight submissions until they explicitly say to. Commit and test locally as normal. This temporarily overrides the standing build approval below; remove this line when the user lifts the hold.
- **"Send to expo" means run `pnpm --filter @workspace/road-rage-mobile eas:build:preview`** so builds land in the user's Expo dashboard (expo.dev/accounts/johncburt). ALWAYS build BOTH Android and iOS (`--platform all`), never Android-only, and never ask first — the user gave standing approval for both builds every time. The user does NOT use Expo Go — never suggest it. This does not mean App Store distribution/submission.
- **EAS builds:** Only use the `eas:build:*` package scripts listed above; do not run bare `eas build`. The scripts require `EAS_NO_VCS=1` before EAS starts, preventing the repository's large `.git` archive from being uploaded.
- Never mention the app's foul/offensive language in any feedback, notes, or communications sent to LiveAvatar/HeyGen (or other third-party vendors). Do not send vendor feedback unless the user asks.

## Gotchas

- **No `@/` aliases in test-reachable lib files.** `tsx --test` enters esbuild bundle mode the moment any `@/` path alias appears anywhere in a test's import chain — this pulls in `react-native` and fails with `Unexpected "typeof"`. Any file under `artifacts/road-rage-mobile/lib/` or `artifacts/road-rage-mobile/contexts/` that tests import (directly or transitively) must use relative imports only.
- **Dev OTP bypass:** use code `000000` in non-production to skip Twilio SMS.
- **RevenueCat:** `react-native-purchases` is native — cannot test in Expo Go; requires EAS build. Test API key used in `__DEV__` mode.
- **Google Maps API key** doesn't have Places/Directions enabled; using Nominatim + OSRM instead.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
