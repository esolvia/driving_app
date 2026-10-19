import type { Pool } from "pg";

const MIGRATION_ERROR_CODE = "USERS_EMAIL_UNIQUENESS_UNAVAILABLE";

export class UsersEmailUniquenessMigrationError extends Error {
  readonly code = MIGRATION_ERROR_CODE;

  constructor(cause: unknown) {
    super("Email uniqueness protection is unavailable", { cause });
    this.name = "UsersEmailUniquenessMigrationError";
  }
}

let migrationPromise: Promise<void> | null = null;

/**
 * Fail-closed migration shared by every rr_users email write path.
 *
 * The advisory transaction lock serializes the historical-duplicate check and
 * index creation across API instances. Existing duplicates are never modified
 * automatically; the migration fails and callers reject writes until operators
 * resolve the conflicting rows.
 */
export function ensureUsersEmailUniqueness(pool: Pick<Pool, "query">): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = pool.query(`
      DO $migration$
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('rr_users_email_unique_migration'));

        IF EXISTS (
          SELECT 1
          FROM rr_users
          WHERE email IS NOT NULL
          GROUP BY LOWER(email)
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION
            'Cannot enforce rr_users email uniqueness while historical duplicates exist';
        END IF;

        CREATE UNIQUE INDEX IF NOT EXISTS rr_users_email_unique_idx
          ON rr_users (email)
          WHERE email IS NOT NULL;

        CREATE UNIQUE INDEX IF NOT EXISTS rr_users_email_case_insensitive_unique_idx
          ON rr_users (LOWER(email))
          WHERE email IS NOT NULL;
      END
      $migration$;
    `).then(() => undefined).catch((cause) => {
      migrationPromise = null;
      throw new UsersEmailUniquenessMigrationError(cause);
    });
  }

  return migrationPromise;
}

export function isUsersEmailUniquenessMigrationError(
  error: unknown,
): error is UsersEmailUniquenessMigrationError {
  return error instanceof UsersEmailUniquenessMigrationError;
}

/** Test-only reset for isolated migration and concurrency cases. */
export function resetUsersEmailUniquenessForTesting(): void {
  migrationPromise = null;
}