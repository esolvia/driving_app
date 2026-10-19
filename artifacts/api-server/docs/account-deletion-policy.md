# Account deletion and phone re-registration

Account deletion is final for the phone number that owned the account.
Re-registering or signing in with that phone returns HTTP 410 and does not
create a new user or claim a Founding Member or Early Adopter slot.

The user row is hard-deleted so foreign-key cascades can remove related account
data. The server retains only a keyed SHA-256 fingerprint of the canonical
phone number in `rr_deleted_phone_tombstones`; it does not retain the phone
number in plaintext or keep the deleted user row as a soft-deleted account.
Those fingerprints use the dedicated `ACCOUNT_TOMBSTONE_HMAC_KEY`, not the JWT
signing/session secret, so rotating authentication keys cannot reopen a deleted
phone number.

Both `POST /api/auth/verify-otp` and `POST /api/auth/register` check the
tombstone before allocating signup benefits. Deletion and both auth paths take
the same transaction-scoped advisory lock for the canonical phone number, so
the tombstone check and account write cannot race each other. Re-registering an
active account updates its profile without claiming another limited signup slot.

For migration compatibility, tombstone lookups also accept hashes made with the
current `SESSION_SECRET` and any comma-separated keys in
`ACCOUNT_TOMBSTONE_LEGACY_HMAC_KEYS`. Keep the prior session key in that
migration setting until all pre-dedicated-key tombstones have been accounted
for; new deletions always write only the dedicated-key hash.