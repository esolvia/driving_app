---
name: EAS builds need EXPO_PUBLIC_DOMAIN baked in
description: Why installed mobile builds got "Network request failed" and how the API domain reaches EAS builds
---

Every installed Android/iOS build failed all network calls because `process.env.EXPO_PUBLIC_DOMAIN` was undefined on Expo's build machines → `API_BASE = https://undefined/api`.

**Why:** EXPO_PUBLIC_* vars are inlined at bundle time. The workspace env/.env is NOT available to EAS build machines; nothing was set in EAS env or eas.json, so all store/preview builds shipped with `undefined`.

**How to apply:** `eas.json` build profiles (`preview` and `production`) now carry `env.EXPO_PUBLIC_DOMAIN = "drive-directions.replit.app"` (the published server). Keep it in sync if the production domain changes. Dev (Expo Go / workspace) keeps using the dev domain. The published API answers at `https://drive-directions.replit.app/api/...`.
