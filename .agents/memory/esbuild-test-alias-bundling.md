---
name: esbuild test alias bundling
description: tsx --test uses esbuild in bundle mode when it encounters @/ path aliases — this causes it to follow imports into react-native, which fails on Flow syntax.
---

## Rule
When tsx processes test files with `--test`, any `@/` path alias in the import chain (even in a transitively-imported lib file) causes esbuild to switch to **bundle mode**, which follows ALL imports — including `react-native` — into node_modules. react-native's `index.js` line 27 uses Flow syntax (`import typeof * as`) that esbuild can't parse, producing `TransformError: Unexpected "typeof"`.

**Why:** tsx uses esbuild both for TS transform AND alias resolution. The moment a `@/...` path appears anywhere in the import chain of a test file, esbuild bundles the whole graph.

**How to apply:**
- Any lib or context file that tests import (directly or transitively) must use **relative imports** instead of `@/` aliases.
- Pure constants that tests need should live in standalone files with **zero** `@/` imports (e.g. `contexts/RageConstants.ts`).
- `import type` with `@/` still triggers bundle mode — it is NOT safe in test-reachable files.
- Alias enforcement must scan both `.ts` and `.tsx` and cover static imports/exports, dynamic `import()`, and CommonJS `require()`; checking only `from` specifiers gives a false guarantee.
- The symptom is `Error: Transform failed … react-native/index.js:27:7: ERROR: Unexpected "typeof"`.

## Files already fixed
- `contexts/RageConstants.ts` — pure constants, no imports at all
- `lib/avatars.ts` — changed `import type { RageVoice } from '@/contexts/RageContext'` → `'../contexts/RageConstants'`
- `lib/quoteCardProps.ts` — changed all `@/` imports to relative paths
- `contexts/RageContext.tsx` — re-exports constants using `export const X = _X` pattern (satisfies source-scan tests that grep for `export const X`)

## Tests that import from RageConstants (not RageContext)
- `tests/badDayCooldown.test.ts`
- `tests/badDayCountdown.test.ts`
- `tests/badDayExpiry.test.ts`
- `tests/ragerQuoteCard.test.ts`
