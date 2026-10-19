---
name: Vitest env vars vs hoisted imports
description: Setting process.env at test-file top level is too late for modules that read env at import time
---
Rule: vitest hoists static imports above top-level statements, so `process.env.X = ...` at file top level runs AFTER imported modules capture env at import time.

**Why:** tests can pass only because the workspace happens to have the secret set; a clean env fails.

**How to apply:** set env inside `vi.hoisted(() => { ... })` or dynamic-import the module after setting env.
