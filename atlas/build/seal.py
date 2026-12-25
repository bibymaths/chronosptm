"""Seal a snapshot: list every file with its size, sha256 and kind in atlas.json, and check the size limits.

Run after ``atlas-build precompute`` has added similarity/. Sealing again gives the same atlas.json."""
from __future__ import annotations

import json
from pathlib import Path

from atlas.build.common import HOME, GatherError, files_of, sha256_file, write_json

WARN_BYTES = 500 * 1024 * 1024
MAX_BYTES = 900 * 1024 * 1024
EMBED_BYTES = 50 * 1024 * 1024
TEXT = (".json", ".html", ".toml", ".md", ".cff", ".txt", ".csv", ".tsv", ".yaml", ".svg")
KIND = {"export/measurements.parquet": "measured", "derived/curves.parquet": "derived",
        "derived/observations.parquet": "measured (as ptmcurve read it)", "runs/trajectories.parquet": "model",
        "runs/kinopt_contributions.parquet": "model", "runs/tfopt_weights.parquet": "model",
        "runs/tfopt_contributions.parquet": "model"}


def kind_of(path: str) -> str:
    if path in ("CITATION.cff", ".zenodo.json"):
        return "citation"
    if path in KIND:
        return KIND[path]
    if path.startswith("similarity/"):
        return "similarity (resampled for comparison)"
    if path.startswith("runs/") and path.endswith((".pkt.zip", ".kinopt.zip", ".tfopt.zip")):
        return "model bundle"
    if path.startswith("derived/figures/"):
        return "derived (ptmcurve figure)"
    return "metadata"


def seal(snapshot: Path, warn_bytes: int = WARN_BYTES, max_bytes: int = MAX_BYTES) -> dict:
    atlas_path = snapshot / "atlas.json"
    if not atlas_path.is_file():
        raise GatherError(f"{snapshot} has no atlas.json; run gather first")
    atlas = json.loads(atlas_path.read_text())
    from atlas.build.release import write_citation_files

    write_citation_files(snapshot, atlas)
    paths = files_of(snapshot, skip=("atlas.json", "SHA256SUMS"))
    named = [p.relative_to(snapshot).as_posix() for p in [atlas_path, *paths]
             if p.suffix in TEXT and HOME.search(p.read_text(errors="replace"))]
    if named:
        raise GatherError("a snapshot publishes no user name or local path, but these files name a home folder: "
                          + ", ".join(named))
    files = [{"path": p.relative_to(snapshot).as_posix(), "bytes": p.stat().st_size, "sha256": sha256_file(p),
              "kind": kind_of(p.relative_to(snapshot).as_posix())} for p in paths]
    total = sum(f["bytes"] for f in files)
    warnings = []
    if total > max_bytes:
        raise GatherError(f"the snapshot is {total} bytes, over the limit of {max_bytes} (900 MB); link large bundles "
                          "instead of embedding them (models.embed_bytes in the gather configuration)")
    if total > warn_bytes:
        warnings.append(f"the snapshot is {total} bytes, over {warn_bytes} (500 MB)")
    similarity = snapshot / "similarity" / "index.json"
    index = json.loads(similarity.read_text()) if similarity.is_file() else None
    # the method, ranges, resolution and versions; the per-curve columns stay in similarity/index.json
    atlas["similarity"] = None if index is None else {k: v for k, v in index.items() if k not in ("curves", "files")}
    if atlas["similarity"] is None:
        warnings.append("no similarity/index.json: the site will search no similar curves (run atlas-build first)")
    atlas["limits"] = {"embed_bytes": EMBED_BYTES, "warn_bytes": warn_bytes, "max_bytes": max_bytes}
    atlas["files"] = files
    atlas["bytes"] = total
    write_json(atlas_path, atlas)
    (snapshot / "SHA256SUMS").write_text("".join(f"{f['sha256']}  {f['path']}\n" for f in files))
    return {"files": len(files), "bytes": total, "warnings": warnings}
