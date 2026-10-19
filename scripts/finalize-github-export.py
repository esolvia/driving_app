import hashlib
import json
import pathlib
import shutil
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "generated-artifacts/github-export"
STAGE = OUT / "repository"
RECOVERY = STAGE / "recovery"
RECOVERY.mkdir(exist_ok=True)

# Include the final export utilities, which were edited after the first snapshot.
for name in ("prepare-github-export.py", "export-development-database.mjs", "upload-github-export.mjs", "finalize-github-export.py", "export-native-builds.py"):
    shutil.copyfile(ROOT / "scripts" / name, STAGE / "scripts" / name)

report = json.loads((OUT / "preparation-report.json").read_text())
native_inventory = RECOVERY / "native-builds/inventory.json"
selected_builds = OUT / "eas-selected.json"
if selected_builds.exists() and not native_inventory.exists():
    records = []
    for item in json.loads(selected_builds.read_text()):
        record = {k: item[k] for k in ("id", "platform", "version", "extension", "distribution") if k in item}
        record["downloadStatus"] = "unavailable"
        record["reason"] = "Expo artifact download returned NoSuchKey; binary not included."
        records.append(record)
    native_inventory.parent.mkdir(parents=True, exist_ok=True)
    (native_inventory.parent / "build-records.json").write_text(json.dumps(records, indent=2))
    report["unavailable"] = [x for x in report["unavailable"] if "Signed APK/AAB/IPA" not in x]
    report["unavailable"].append("Latest signed Android APK and iOS IPA: Expo lists completed builds but artifact downloads return NoSuchKey. Build records only are included.")
if native_inventory.exists():
    report["unavailable"] = [x for x in report["unavailable"] if "Signed APK/AAB/IPA" not in x]
    report["nativeBuilds"] = json.loads(native_inventory.read_text())
shutil.copyfile(OUT / "app-storage-inventory.json", RECOVERY / "app-storage-inventory.json")
(RECOVERY / "export-report.json").write_text(json.dumps(report, indent=2))
archive = OUT / "app-storage-backup-sanitized.zip"
parts = RECOVERY / "app-storage-backup"
parts.mkdir(exist_ok=True)
checks = []
full = hashlib.sha256()
with archive.open("rb") as source:
    number = 0
    while data := source.read(4 * 1024 * 1024):
        full.update(data)
        name = f"app-storage-backup.zip.part-{number:04d}"
        (parts / name).write_bytes(data)
        checks.append({"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        number += 1
(parts / "manifest.json").write_text(json.dumps({
    "output": "app-storage-backup-sanitized.zip", "bytes": archive.stat().st_size,
    "sha256": full.hexdigest(), "parts": checks,
}, indent=2))
(RECOVERY / "restore-backup.py").write_text('''"""Run from the repository root: python3 recovery/restore-backup.py"""
import hashlib, json, pathlib
base = pathlib.Path(__file__).resolve().parent / "app-storage-backup"
m = json.loads((base / "manifest.json").read_text())
dest = base.parent / m["output"]
full = hashlib.sha256()
with dest.open("wb") as out:
    for part in m["parts"]:
        data = (base / part["name"]).read_bytes()
        if len(data) != part["bytes"] or hashlib.sha256(data).hexdigest() != part["sha256"]:
            raise SystemExit("Part checksum mismatch: " + part["name"])
        out.write(data)
        full.update(data)
if full.hexdigest() != m["sha256"] or dest.stat().st_size != m["bytes"]:
    raise SystemExit("Reconstructed ZIP checksum mismatch")
print("Verified ZIP:", dest)
''')
(RECOVERY / "README.md").write_text(f"""# Recovery export

## Included
- Current workspace source, media, configuration, tests, and existing build outputs are at their original paths in this repository.
- A historical backup downloaded from App Storage and verified against its recorded SHA-256 was credential-filtered and repackaged as a ZIP containing {report['historicalArchiveFiles']:,} files, including archived dependencies.
- That ZIP is stored in {len(checks)} numbered parts in `app-storage-backup/`. No Git LFS subscription is needed.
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
""")
if native_inventory.exists():
    with (RECOVERY / "README.md").open("a") as note:
        note.write("\n## Native APK / IPA downloads\nExisting completed Expo builds are included under `native-builds/`. "
                   "Run `python3 recovery/native-builds/restore-native-builds.py` to reconstruct and verify them. "
                   "The inventory records their versions and build IDs. This includes the latest available build "
                   "per platform/file format, not every superseded historical release. "
                   "Signing keys and store credentials are not included. iOS installation remains subject to Apple's signing restrictions.\n")

workflow_dir = STAGE / ".github/workflows"
workflow_files = []
if workflow_dir.exists():
    for file in sorted(workflow_dir.rglob("*")):
        if file.is_file():
            relative = file.relative_to(workflow_dir)
            dest = RECOVERY / "workflow-sources" / relative
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(file, dest)
            workflow_files.append(str(relative))
    shutil.rmtree(workflow_dir)
if (RECOVERY / "workflow-sources").exists():
    with (RECOVERY / "README.md").open("a") as note:
        note.write("\n## GitHub Actions source\nThe connected GitHub App cannot write active `.github/workflows/` files. "
                   "Their complete YAML sources are preserved under `recovery/workflow-sources/`. "
                   "An authorized repository administrator can copy them back to `.github/workflows/` "
                   "after review. They are not active in this backup repository.\n")

manifest = []
for file in sorted(STAGE.rglob("*")):
    if file.is_file() and file != RECOVERY / "current-snapshot-manifest.json":
        data = file.read_bytes()
        manifest.append({"path": file.relative_to(STAGE).as_posix(), "bytes": len(data),
                         "sha256": hashlib.sha256(data).hexdigest()})
(RECOVERY / "current-snapshot-manifest.json").write_text(json.dumps(manifest, indent=2))
with zipfile.ZipFile(archive) as z:
    bad = z.testzip()
    if bad:
        raise RuntimeError("Invalid ZIP member: " + bad)
print(json.dumps({"files": len(manifest) + 1, "zipParts": len(checks),
                  "zipBytes": archive.stat().st_size, "zipVerified": True,
                  "totalBytes": sum(x["bytes"] for x in manifest)}), flush=True)
