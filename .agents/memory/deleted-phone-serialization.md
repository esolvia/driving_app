---
name: Deleted-phone serialization
description: Concurrency rule that prevents account deletion from racing phone-based signup.
---

Account deletion and every phone-based account creation path must acquire the
same transaction-scoped lock for the canonical phone before checking deletion
tombstones or mutating the account.

**Why:** A tombstone check performed before an unlocked insert/update has a
time-of-check/time-of-use gap: deletion can commit between those statements and
the signup can recreate the account after deletion.

**How to apply:** Any new registration, phone-change, account recovery, or
deletion flow must use the same phone canonicalization and lock ordering. Keep
tombstone decisions, entitlement allocation, and account writes in that
transaction.

Tombstone fingerprints must use a dedicated, stable HMAC key rather than a JWT
or session-signing secret. During migration from the old scheme, look up hashes
made with explicitly retained legacy keys as well as the dedicated-key hash.

**Why:** Rotating an authentication key must not make permanent deletion records
unmatchable and silently allow an old phone number to create a new account.

**How to apply:** Keep the tombstone key independent from auth-key rotation
policy. When retiring a formerly used session key, preserve it only in the
restricted legacy tombstone-key configuration until pre-migration tombstones
are no longer relevant.