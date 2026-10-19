---
name: Object pointer deletion races
description: Concurrency rule for database rows that reference files in object storage.
---

When a database row points to an object-storage file, serialize the existence check, pointer update, explicit preview deletion, and superseded-file deletion with the same per-owner lock.

**Why:** Checking that a file exists before updating the row is not enough. A concurrent cleanup can delete it before commit, and deleting an old file after commit can race another request that reattaches that path.

**How to apply:** Hold one transaction-scoped owner lock from the existence check through the row update and any superseded-object deletion. Cleanup must take the same lock and re-read the current pointer before deleting.