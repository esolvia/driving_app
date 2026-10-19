---
name: ORM boundary parity
description: Prevent in-memory test stores from masking database comparison semantics at exact boundaries.
---

When an expiry or pruning boundary is contractual, an in-memory filter is not enough coverage. Also assert that the persistence adapter uses the intended comparison operator at exact equality.

**Why:** A memory store modeled inclusive expiry while the database adapter used a strict comparison, so the scheduler test passed even though a record exactly at the cutoff survived in production.

**How to apply:** For cleanup, retention, and range logic, pair fake-timer behavior tests with an adapter-level predicate test (or a real database test) at the exact cutoff.