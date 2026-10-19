"""Run from the repository root: python3 recovery/restore-backup.py"""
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
