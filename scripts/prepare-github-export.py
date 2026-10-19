"""Prepare a credential-filtered recovery snapshot without modifying app files."""
import hashlib
import json
import os
import pathlib
import re
import shutil
import tarfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "generated-artifacts/github-export"
STAGE = OUT / "repository"
STAGE.mkdir(parents=True, exist_ok=True)
report = {"excluded": [], "redacted": [], "files": [], "unavailable": [
    "Signed APK/AAB/IPA files were not found in the workspace.",
    "No production database dump: this export uses the development database.",
    "Secret values, signing credentials, session/OTP tokens, raw Git metadata, and environment caches are not transferable.",
]}
patterns = [
    re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{16,}|AKIA[A-Z0-9]{16}|AIza[0-9A-Za-z_-]{30,})\b"),
    re.compile(rb"(?i)(?:postgres(?:ql)?|redis)://[^\s\"'<>]+"),
    re.compile(rb"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"),
    re.compile(rb"(?im)((?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|session[_-]?secret|password)\s*[\"']?\s*[:=]\s*[\"'])([^\"'\r\n]{12,})([\"'])"),
]


def reason(name):
    p = pathlib.PurePosixPath(name)
    parts = p.parts
    if any(x in parts for x in (".git", ".cache", ".local", ".config", ".expo", ".expo-shared")):
        return "credential-bearing metadata/cache"
    if any(x in parts for x in ("generated-artifacts", "backups")):
        return "backup recursion/deduplicated separately"
    if p.name.startswith(".env") and p.name not in (".env.example", ".env.sample", ".env.template"):
        return "environment file"
    if p.suffix.lower() in (".p8", ".p12", ".pfx", ".jks", ".keystore", ".mobileprovision", ".pem"):
        return "signing credential"
    if p.name in ("credentials.json", "service-account.json", ".npmrc", ".netrc", ".pgpass", ".git-credentials", "connect.lock"):
        return "credential file"
    if p.name.startswith("shotgun-navigator-full-backup") or (
        "backup-download-page" in parts and re.fullmatch(r"part-\d+", p.name)
    ):
        return "backup recursion/deduplicated separately"
    return None


def clean(data, name):
    # Text files can carry keys in source, source maps, JSON, SQL, or bundles.
    if b"\x00" in data[:8192]:
        return data
    original = data
    for pattern in patterns:
        if pattern.groups == 3:
            data = pattern.sub(rb"\1[REDACTED]\3", data)
        else:
            data = pattern.sub(b"[REDACTED-CREDENTIAL]", data)
    if original != data:
        report["redacted"].append(name)
    return data


print("Preparing current source, media, and existing build outputs", flush=True)
for base, dirs, files in os.walk(ROOT):
    relbase = pathlib.Path(base).relative_to(ROOT)
    dirs[:] = sorted(d for d in dirs if d != "node_modules" and not reason((relbase / d).as_posix()))
    for filename in sorted(files):
        source = pathlib.Path(base) / filename
        rel = source.relative_to(ROOT).as_posix()
        why = reason(rel)
        if why:
            report["excluded"].append({"path": rel, "reason": why})
            continue
        dest = STAGE / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if source.is_symlink():
            report["excluded"].append({"path": rel, "reason": "symlink; dependency graph restored by pnpm"})
            continue
        data = clean(source.read_bytes(), rel)
        dest.write_bytes(data)
        shutil.copymode(source, dest)
        report["files"].append({"path": rel, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})

# Repackage the old App Storage recovery archive; never upload its cached
# environment, raw Git metadata, or opaque historical database dumps.
archive = OUT / "object-storage-original.tar.gz"
if not archive.exists():
    raise SystemExit("Missing verified App Storage download")
legacy_zip = OUT / "app-storage-backup-sanitized.zip"
count = 0
with tarfile.open(archive, "r|gz") as src, zipfile.ZipFile(legacy_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=3, allowZip64=True) as target:
    for member in src:
        name = member.name.removeprefix("./")
        if not member.isfile():
            continue
        why = reason(name)
        if name.endswith((".sql", ".dump", ".backup")):
            why = "historical database export replaced with current credential-filtered dump"
        if why:
            continue
        path = pathlib.PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts:
            raise RuntimeError("Unsafe archive member")
        file = src.extractfile(member)
        if file:
            target.writestr(name, clean(file.read(), "historical/" + name))
            count += 1
        if count and count % 25000 == 0:
            print(f"Historical archive files repackaged: {count}", flush=True)
report["historicalArchiveFiles"] = count
report["historicalArchiveSha256"] = hashlib.file_digest(open(legacy_zip, "rb"), "sha256").hexdigest()
(OUT / "preparation-report.json").write_text(json.dumps(report, indent=2))
print(json.dumps({"currentFiles": len(report["files"]), "historicalFiles": count, "redactedFiles": len(report["redacted"]), "historicalZipBytes": legacy_zip.stat().st_size}), flush=True)
