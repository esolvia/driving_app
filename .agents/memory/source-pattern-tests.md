---
name: Brittle source-pattern tests
description: How to handle tests that inspect source text instead of behavior.
---
Some mobile tests inspect raw implementation text rather than observable behavior.

**Why:** harmless refactors can break these tests, while semantic merges can also corrupt behavior without producing conflict markers.

**How to apply:** after merges, run the full suite and compare suspicious failures with a clean parent. Prefer behavior tests against extracted pure helpers; do not preserve obsolete source strings or fixed text-window assumptions.
