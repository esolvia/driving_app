"""Download the latest available artifact for each native platform/file format."""
import hashlib
import json
import pathlib
import urllib.request
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "generated-artifacts/github-export"
RECOVERY = OUT / "repository/recovery/native-builds"
RECOVERY.mkdir(parents=True, exist_ok=True)
selected = json.loads((OUT / "eas-selected.json").read_text())
inventory = []
for item in selected:
    filename = f"shotgun-navigator-{item['platform'].lower()}-{item['version']}.{item['extension']}"
    destination = OUT / filename
    full = hashlib.sha256()
    with urllib.request.urlopen(item["url"], timeout=180) as response, destination.open("wb") as target:
        while chunk := response.read(1024 * 1024):
            target.write(chunk)
            full.update(chunk)
    if zipfile.is_zipfile(destination):
        with zipfile.ZipFile(destination) as archive:
            bad = archive.testzip()
            if bad:
                raise RuntimeError("Native archive failed ZIP CRC validation")
    else:
        raise RuntimeError("Native artifact is not a ZIP-based APK/IPA")
    subdir = RECOVERY / item["platform"].lower()
    subdir.mkdir(exist_ok=True)
    parts = []
    with destination.open("rb") as source:
        i = 0
        while data := source.read(4 * 1024 * 1024):
            name = f"{filename}.part-{i:04d}"
            (subdir / name).write_bytes(data)
            parts.append({"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
            i += 1
    record = {k: v for k, v in item.items() if k != "url"}
    record.update({"output": filename, "bytes": destination.stat().st_size, "sha256": full.hexdigest(), "parts": parts, "zipCrcVerified": True})
    (subdir / "manifest.json").write_text(json.dumps(record, indent=2))
    inventory.append({k: v for k, v in record.items() if k != "parts"})
    print(json.dumps({"platform": item["platform"], "version": item["version"], "bytes": record["bytes"], "parts": len(parts), "zipCrcVerified": True}), flush=True)
(RECOVERY / "inventory.json").write_text(json.dumps(inventory, indent=2))
(RECOVERY / "restore-native-builds.py").write_text('''"""Reconstruct APK/IPA files and verify every checksum."""
import hashlib, json, pathlib
base = pathlib.Path(__file__).resolve().parent
for directory in ("android", "ios"):
    folder = base / directory
    if not (folder / "manifest.json").exists():
        continue
    m = json.loads((folder / "manifest.json").read_text())
    full = hashlib.sha256()
    outpath = base / m["output"]
    with outpath.open("wb") as target:
        for part in m["parts"]:
            data = (folder / part["name"]).read_bytes()
            if len(data) != part["bytes"] or hashlib.sha256(data).hexdigest() != part["sha256"]:
                raise SystemExit("Part checksum mismatch: " + part["name"])
            target.write(data)
            full.update(data)
    if full.hexdigest() != m["sha256"] or outpath.stat().st_size != m["bytes"]:
        raise SystemExit("Reconstructed native build checksum mismatch")
    print("Verified native build:", outpath)
''')
