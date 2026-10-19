---
name: Brittle source-pattern tests
description: How to handle mobile regression tests that assert exact source text instead of behavior
---

Some mobile regression tests inspect exact source snippets and can fail after a behavior-preserving refactor.

**Why:** These guards protect wiring that is difficult to execute under plain Node, but they can become stale when state moves behind an equivalent helper or abstraction.

**How to apply:** After refactoring guarded mobile code, run the full mobile suite. Update source assertions to follow the new production path, and add a behavioral test against the real module with Node module mocks when practical.