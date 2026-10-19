---
name: OpenAPI spec drift vs generated api-zod
description: The generated api-zod file had hand-edits never backported to openapi.yaml — codegen deletes them
---
The checked-in `lib/api-zod/src/generated/api.ts` contained hand-edits (rant endpoint, quip badDayMode/grudgeLevel/moodTone, content maxLength 2000, `SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS`) that were never in `lib/api-spec/openapi.yaml`.

**Why:** running `pnpm run codegen` silently deletes anything not in the yaml, breaking api-server imports.

**How to apply:** before regenerating, `git diff` the generated file afterward and check for unexpected deletions — anything removed must be added to openapi.yaml (schema fields/paths) or aliased in `lib/api-zod/src/index.ts` (e.g. `SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS` aliases the generated `sendRageMessageBodyContentMax`). Never hand-edit the generated file.
