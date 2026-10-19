---
name: Semantic merge corruption in maps routes
description: The semantic merge driver can scramble route handlers and tests; verify merged files with typecheck and focused tests.
---

The semantic (S+F) merge driver has produced corrupted code that was *committed to main*: route handler bodies swapped between endpoints (speed-limit route containing photo-proxy code, OSRM fallback fetching a photo-media URL, /maps/places parsing the directions schema), and exports dropped while tests importing them were merged in.

**Why:** During a rebase for a tests-only task, both the conflict "ours" stage and main's committed google.ts were syntactically broken — the corruption predated the conflict.

**How to apply:** After any merge/rebase touching artifacts/api-server/src/routes/maps, run `pnpm vitest run` + typecheck before trusting the file. If a conflicted file looks scrambled (fetch URLs or schemas from a different endpoint), don't trust either marker side wholesale — reconstruct each handler's correct logic from a known-good revision.

The driver can also whole-file reformat a test (statement-per-line semicolons) and split strings/comments containing ";" into bare statements — syntax errors. Don't trust either side of a scrambled file wholesale; rebuild from a known-good revision and re-verify with typecheck + tests.

Known corruption signatures: duplicated test titles with swapped bodies, unrelated event pools copied across test sections, statement-per-line reformats, and `;` inside string literals/comments split into syntax errors. Historical commits can also be corrupted; restore a known-good parent, reapply only the intended addition, then run typecheck and the full test suite.

Completion validation can observe a newer concurrently merged tree than an immediately preceding clean local run.

**Why:** A tests-only completion was rejected after a concurrent merge committed duplicated declarations, reordered source slices, and cross-copied assertions into a previously passing mobile test.

**How to apply:** When completion validation newly fails in an unrelated merged test, compare that file with its clean task-branch revision, reconstruct the intended combined assertions, then rerun typecheck and the full suite before retrying completion.
