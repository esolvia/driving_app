---
name: Root tsconfig references
description: New lib/ workspace packages must be registered in root tsconfig.json references
---
Rule: when a new package is added under `lib/`, add it to the `references` array in root `tsconfig.json`.
**Why:** post-merge setup runs `pnpm exec tsc --build` (root) then api-server typecheck; unreferenced libs never get their `dist/` built, so dependents fail with TS6305 (and knock-on type errors like `any` → `never`).
**How to apply:** after any merge introducing a `lib/<name>` package, verify it appears in root tsconfig references before trusting typecheck results.
