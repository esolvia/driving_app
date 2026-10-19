---
name: Cross-artifact shared consts
description: How to share runtime constants between mobile and api-server without breaking TypeScript boundaries
---

Rule: when the api-server and mobile app must enforce the same runtime contract (constants, type unions, or boundary validation), put it in a small dependency-free `lib/` workspace package and have both sides import it. Never relative-import across artifact directories and never regex-parse the other artifact's source text.

**Why:** a relative import from api-server into `artifacts/road-rage-mobile/` fails the api-server typecheck (TS6059 rootDir violation), and regex parsing can quietly mis-read a reformatted union. A shared package (pattern: exports TS source directly via `"exports": {".": "./src/index.ts"}`, plus a composite tsconfig that must be built with `tsc -b` before dependents typecheck) works for Metro, Vitest, esbuild, and tsc alike.

**How to apply:** copy the `lib/cultural-voices` package layout; keep it free of React/Expo imports; add it to both artifact dependencies/references and the root TS references, then refresh pnpm workspace links before running consumers.
