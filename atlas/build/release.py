"""A snapshot's citation files (written by seal) and its release assets (``python -m atlas.build pack``).

Nothing here is invented: the authors are those of this repository's CITATION.cff and .zenodo.json, the version and
date are the snapshot's name, the identifiers are the DOIs the snapshot's own sources state. A licence is written only
when every licence in the snapshot is an SPDX id; Zenodo's single ``license`` only when there is exactly one. Otherwise
the field is left out and the files say why (docs/atlas/citing.md)."""
from __future__ import annotations

import gzip
import io
import json
import re
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NAME = re.compile(r"^atlas-(\d{4}-\d{2}-\d{2})$")
SPDX = {"CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "CC-BY-NC-4.0", "CC-BY-NC-SA-4.0", "CC-BY-NC-ND-4.0", "CC-BY-ND-4.0",
        "CC-BY-3.0", "ODbL-1.0", "PDDL-1.0", "ODC-By-1.0"}
REPOSITORY = "https://github.com/bibymaths/chronosptm"
LICENCE_NOTE = ("Each study, run, network and figure in this snapshot keeps its own licence, listed in atlas.json "
                "(licences) and on the site.")


def snapshot_date(name: str) -> str:
    found = NAME.match(name)
    if not found:
        raise ValueError(f"snapshot name {name!r} is not atlas-YYYY-MM-DD")
    return found.group(1)


def _licences(atlas: dict) -> list[str]:
    return sorted({lic["license"] for lic in atlas.get("licences", []) if lic.get("license")})


def _dois(atlas: dict) -> list[tuple[str, str]]:
    seen = {}
    for lic in atlas.get("licences", []):
        if lic.get("doi") and lic["scope"] in ("study", "ptmcurve gallery"):
            seen.setdefault(lic["doi"], f"{lic['scope']} {lic['key']}")
    return sorted(seen.items())


def _quote(text: str) -> str:
    return json.dumps(text, ensure_ascii=False)


def citation_cff(atlas: dict, root: Path = ROOT) -> str:
    import yaml

    repo = yaml.safe_load((root / "CITATION.cff").read_text())
    name = atlas["snapshot"]
    licences = _licences(atlas)
    lines = ["cff-version: 1.2.0",
             "message: " + _quote("If you use this atlas snapshot, cite it with the metadata in this file, and cite "
                                  "every study whose data you use (identifiers below). " + LICENCE_NOTE),
             "title: " + _quote(f"ChronosPTM atlas, snapshot {name}"), "type: dataset", "version: " + _quote(name),
             "date-released: " + _quote(snapshot_date(name)), "authors:"]
    for author in repo["authors"]:
        lines.append("  - " + "\n    ".join(f"{k}: {_quote(str(v))}" for k, v in author.items()))
    lines += ["repository-code: " + _quote(REPOSITORY),
              "abstract: " + _quote("A static, read-only snapshot of the public studies of the PhosKinTime ecosystem "
                                    "with their measured values, ptmcurve curves, networks and model runs, as the "
                                    "tools computed them (atlas.json lists every file with its sha256).")]
    if licences and all(lic in SPDX for lic in licences):
        lines.append("license: " + _quote(" AND ".join(licences)))
    dois = _dois(atlas)
    if dois:
        lines.append("identifiers:")
        for doi, what in dois:
            lines += ["  - type: doi", f"    value: {_quote(doi)}",
                      f"    description: {_quote('the source of ' + what)}"]
    return "\n".join(lines) + "\n"


def zenodo(atlas: dict, root: Path = ROOT) -> dict:
    repo = json.loads((root / ".zenodo.json").read_text())
    name = atlas["snapshot"]
    licences = _licences(atlas)
    out = {"title": f"ChronosPTM atlas, snapshot {name}", "upload_type": "dataset", "version": name,
           "publication_date": snapshot_date(name), "creators": repo["creators"], "access_right": "open",
           "description": ("A static, read-only snapshot of the public studies of the PhosKinTime ecosystem, as the "
                           "tools computed them. " + LICENCE_NOTE),
           "keywords": repo.get("keywords", []),
           "related_identifiers": [{"relation": "isSupplementTo", "identifier": REPOSITORY, "scheme": "url"}]
           + [{"relation": "isDerivedFrom", "identifier": doi, "scheme": "doi"} for doi, _ in _dois(atlas)],
           "notes": LICENCE_NOTE}
    if len(licences) == 1 and licences[0] in SPDX:
        out["license"] = licences[0].lower()
    else:
        out["notes"] += (" The snapshot holds " + (", ".join(licences) or "no licence")
                         + ": there is no single licence, so 'license' is left out and must be chosen on Zenodo.")
    return out


def write_citation_files(snapshot: Path, atlas: dict, root: Path = ROOT) -> None:
    (snapshot / "CITATION.cff").write_text(citation_cff(atlas, root))
    (snapshot / ".zenodo.json").write_text(json.dumps(zenodo(atlas, root), indent=1, ensure_ascii=False) + "\n")


def _tar(snapshot: Path, name: str) -> bytes:
    """A tar.gz of the snapshot folder with fixed order, times, owners and modes: the same folder, the same bytes."""
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        paths = sorted(p for p in snapshot.rglob("*"))
        for path in paths:
            info = tarfile.TarInfo(f"{name}/{path.relative_to(snapshot).as_posix()}")
            info.mtime, info.uid, info.gid, info.uname, info.gname = 0, 0, 0, "", ""
            if path.is_dir():
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            else:
                data = path.read_bytes()
                info.size, info.mode = len(data), 0o644
                tar.addfile(info, io.BytesIO(data))
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0, compresslevel=9) as gz:
        gz.write(raw.getvalue())
    return out.getvalue()


def pack(snapshot: Path, out: Path) -> list[Path]:
    """The release assets of a sealed, verified snapshot: <name>.tar.gz, atlas.json, CITATION.cff, zenodo.json
    (.zenodo.json; GitHub does not keep a leading dot in an asset name), NOTES.md and SHA256SUMS over them."""
    from atlas.build.common import GatherError, sha256_bytes
    from atlas.build.verify import verify

    problems = verify(snapshot)
    if problems:
        raise GatherError("the snapshot does not verify: " + "; ".join(problems[:5]))
    atlas = json.loads((snapshot / "atlas.json").read_text())
    name = atlas["snapshot"]
    snapshot_date(name)
    if out.exists() and any(out.iterdir()):
        raise GatherError(f"{out} is not empty; give a new folder")
    out.mkdir(parents=True, exist_ok=True)
    assets = {f"{name}.tar.gz": _tar(snapshot, name), "atlas.json": (snapshot / "atlas.json").read_bytes(),
              "CITATION.cff": (snapshot / "CITATION.cff").read_bytes(),
              "zenodo.json": (snapshot / ".zenodo.json").read_bytes(), "NOTES.md": notes(atlas).encode()}
    for file, data in assets.items():
        (out / file).write_bytes(data)
    sums = "".join(f"{sha256_bytes(data)}  {file}\n" for file, data in sorted(assets.items()))
    (out / "SHA256SUMS").write_text(sums)
    return [out / f for f in sorted(assets)] + [out / "SHA256SUMS"]


def notes(atlas: dict) -> str:
    """The release notes: what the snapshot holds, what was left out and what did not join, from atlas.json."""
    lines = [f"# {atlas['snapshot']}", "", "A snapshot of the ChronosPTM atlas (docs/atlas/citing.md). Every file is "
             "listed with its sha256 in atlas.json; the Pages workflow checks each one before it deploys.", "",
             "| section | holds | note |", "|---|---|---|"]
    for section, counts in sorted(atlas["sections"].items()):
        held = ", ".join(f"{k} {v}" for k, v in sorted(counts.items()) if k != "note")
        lines.append(f"| {section} | {held} | {counts.get('note') or ''} |")
    lines += ["", "Left out by licence (counted, not named):", ""]
    lines += [f"- {x['section']}: {x['count']} ({x['reason']})" for x in atlas.get("left_out", [])] or ["- nothing"]
    lines += ["", f"Did not join: {len(atlas.get('joins', []))} items, listed in atlas.json (joins) and on the site.",
              "", "Sources:", ""]
    for name, source in sorted(atlas.get("sources", {}).items()):
        if isinstance(source, dict) and source.get("version"):
            lines.append(f"- {name} {source['version']} ({source.get('commit', '')})")
    return "\n".join(lines) + "\n"
