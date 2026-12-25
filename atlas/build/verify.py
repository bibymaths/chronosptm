"""Check a sealed snapshot against its atlas.json: every listed file present with its size and sha256, nothing
unlisted, and the size limits. Standard library only, so the Pages workflow runs it without the atlas environment:

    python3 atlas/build/verify.py SNAPSHOT          (also: python -m atlas.build verify SNAPSHOT)
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

NOT_LISTED = {"atlas.json", "SHA256SUMS"}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def verify(snapshot: Path) -> list[str]:
    """The problems found; an empty list means the snapshot is exactly what its atlas.json lists."""
    atlas_path = snapshot / "atlas.json"
    if not atlas_path.is_file():
        return [f"{snapshot}: no atlas.json"]
    atlas = json.loads(atlas_path.read_text())
    problems = []
    if atlas.get("format") != "chronosptm-atlas/1":
        problems.append(f"atlas.json: format {atlas.get('format')!r}, not chronosptm-atlas/1")
    files = atlas.get("files")
    if not files:
        return problems + ["atlas.json lists no files: the snapshot is not sealed (python -m atlas.build seal)"]
    listed = {f["path"]: f for f in files}
    on_disk = {p.relative_to(snapshot).as_posix() for p in snapshot.rglob("*") if p.is_file()} - NOT_LISTED
    problems += [f"{p}: on disk but not in atlas.json" for p in sorted(on_disk - set(listed))]
    problems += [f"{p}: in atlas.json but missing" for p in sorted(set(listed) - on_disk)]
    for path in sorted(set(listed) & on_disk):
        entry, file = listed[path], snapshot / path
        if file.stat().st_size != entry["bytes"]:
            problems.append(f"{path}: {file.stat().st_size} bytes, atlas.json says {entry['bytes']}")
        elif sha256_file(file) != entry["sha256"]:
            problems.append(f"{path}: sha256 differs from atlas.json")
    sums = snapshot / "SHA256SUMS"
    if sums.is_file():
        expected = "".join(f"{f['sha256']}  {f['path']}\n" for f in files)
        if sums.read_text() != expected:
            problems.append("SHA256SUMS does not match atlas.json")
    total = sum(f["bytes"] for f in files)
    limit = (atlas.get("limits") or {}).get("max_bytes", 900 * 1024 * 1024)
    if total > limit:
        problems.append(f"the snapshot is {total} bytes, over the limit of {limit}")
    return problems


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    snapshot = Path(args[0])
    problems = verify(snapshot)
    for line in problems:
        print(f"verify: {line}", file=sys.stderr)
    if problems:
        return 1
    atlas = json.loads((snapshot / "atlas.json").read_text())
    total = sum(f["bytes"] for f in atlas["files"])
    warn = (atlas.get("limits") or {}).get("warn_bytes", 500 * 1024 * 1024)
    if total > warn:
        print(f"verify: warning: the snapshot is {total} bytes, over {warn} (500 MB)", file=sys.stderr)
    print(f"verify: {atlas['snapshot']}: {len(atlas['files'])} files, {total} bytes, every sha256 as listed",
          file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
