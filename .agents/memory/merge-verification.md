---
name: Merge verification
description: Why every merge touching a TS package needs a real tsc typecheck, not just the esbuild build
---
**Rule:** after any merge touching a TypeScript package, run `tsc --noEmit` in that package before trusting the result.

**Why:** esbuild only checks syntax — a build can pass while the merged code carries many type errors from scrambled or mis-resolved hunks.

**How to apply:** treat a passing build as necessary but not sufficient; the typecheck is the actual merge gate.

**Rule:** rerun configured checks immediately before completion when other tasks are merging concurrently.

**Why:** completion validation and review evaluate the current merged tree, not only the assigned task's diff; a concurrent merge can invalidate checks that passed minutes earlier.

**How to apply:** if completion reports unrelated new failures, verify the merged code, repair only concrete regressions, and rerun focused plus configured checks before resubmitting.
