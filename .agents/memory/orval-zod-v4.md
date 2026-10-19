---
name: Orval zod codegen import fix
description: Why lib/api-spec codegen rewrites zod imports to zod/v4
---
Orval v8.23 emits zod-v4 APIs (e.g. `zod.int()` for `type: integer`), but the workspace catalog pins zod 3.25.x whose root export is v3. The `codegen` script in `lib/api-spec/package.json` therefore runs a `sed` replacing `from 'zod'` with `from 'zod/v4'` in `lib/api-zod/src/generated/api.ts` after orval.

**Why:** without it, `pnpm run typecheck:libs` fails with TS2339 `Property 'int' does not exist` whenever the OpenAPI spec contains integer fields.

**How to apply:** keep the sed step when touching the codegen script; if zod is ever upgraded to a real v4 root export, the sed becomes a no-op and can be removed.
