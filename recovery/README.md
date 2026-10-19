# Recovery export

## Included
- Current workspace source, media, configuration, tests, and existing build outputs are at their original paths in this repository.
- A historical backup downloaded from App Storage and verified against its recorded SHA-256 was credential-filtered and repackaged as a ZIP containing 124,287 files, including archived dependencies.
- That ZIP is stored in 180 numbered parts in `app-storage-backup/`. No Git LFS subscription is needed.
- `database/development-schema.sql`, `database/development-data.sql`, and `database/development-constraints.sql` are a current, consistent development database export. Constraints are applied AFTER data so foreign-key insert ordering does not break restore. `database/inventory.json` records table row counts and redactions.
- `export-report.json` lists the current-file inventory, excluded paths, redacted-file paths, and unavailable items.

## Reconstruct the App Storage ZIP
From the repository root:
```sh
python3 recovery/restore-backup.py
```
This verifies every part, joins the ZIP, and verifies the complete ZIP checksum.
Extract with a ZIP64-capable tool.

## Restore the development database
Use a NEW EMPTY PostgreSQL database, not a production database:
```sh
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -f recovery/database/development-schema.sql
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -f recovery/database/development-data.sql
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -f recovery/database/development-constraints.sql
```
Do not execute the restore commands against a database containing existing tables/data.
Authentication tokens in this export are redacted and cannot be reused.

## Reinstall and build
Install the Node/pnpm/PostgreSQL toolchains described in the source configuration.
Provide your own secrets through your destination's secret manager, then run `pnpm install --frozen-lockfile`.
Consult each artifact's package.json and .replit-artifact/artifact.toml for its build/run commands.
Archived dependencies are an extra recovery aid; reinstall from the lockfile for portability.

## Explicit limits
- Workspace Android/iOS outputs include Expo JavaScript bundles and assets. The latest signed APK and IPA could NOT be downloaded: Expo returned NoSuchKey. `native-builds/build-records.json` preserves their build metadata, not the missing binaries. No new signed builds were started.
- The database dump is DEVELOPMENT only. There is no production dump in this export.
- Runtime environment files, environment caches, raw Git metadata/history, signing credentials, session/OTP tokens, and detected embedded credentials are deliberately excluded or redacted.
- The historical backup's opaque database exports are replaced by the current credential-filtered dump.
- App Storage's empty `public/` marker contains no media. The inventory lists every object found.
- The original App Storage archive is retained unchanged in App Storage; the GitHub copy is the sanitized ZIP, not a byte-identical copy.

Keep this repository PRIVATE. Database records and companion content can contain personal information.
This is an existing-output snapshot, not a claim that fresh signed native builds have been produced.

## GitHub Actions source
The connected GitHub App cannot write active `.github/workflows/` files. Their complete YAML sources are preserved under `recovery/workflow-sources/`. An authorized repository administrator can copy them back to `.github/workflows/` after review. They are not active in this backup repository.
