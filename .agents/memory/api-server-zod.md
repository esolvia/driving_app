---
name: API server zod import
description: esbuild bundling constraint in api-server prevents direct zod imports in route files
---

The api-server uses esbuild for bundling (build.mjs). Zod is NOT in its external list and is not a direct dependency of @workspace/api-server. This means:

- `import { z } from "zod"` — fails at build time
- `import { z } from "zod/v4"` — also fails at build time

**Why:** esbuild can't resolve the zod package when bundling the api-server, because it's only a dependency of @workspace/api-zod (the shared types library), not of the api-server itself.

**How to apply:** For validation in new api-server routes, either:
1. Import validation schemas from `@workspace/api-zod` (preferred — already bundled)
2. Write manual JS validation (type checks, Set membership, etc.) instead of using zod inline
3. Never add `import { z } from "zod"` directly in `artifacts/api-server/src/routes/**`
