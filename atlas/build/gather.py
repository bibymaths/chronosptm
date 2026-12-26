"""``python -m atlas.build gather CONFIG``: collect the released inputs into one snapshot folder (atlas/FORMAT.md).

Every input is checked against its sha256 (from atlas/sources.toml or the configuration) before it is read. Each section
applies its own licence gate; a study, run or network whose licence does not allow publication is not written, whatever
links to it, and is counted with its reason. Whatever does not join is listed with its reason, never dropped. A source
with nothing in it today (no public run registered) is an empty section with a sentence, not an error.
"""
from __future__ import annotations

import io
import json
import re
import shutil
import sys
import tomllib
import zipfile
from collections import defaultdict
from pathlib import Path

from atlas.build.common import (GatherError, Record, bundle_root, check_sha256, clean, sha256_bytes, sha256_file,
                                shorten_home, to_minutes, write_json, write_parquet)

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "atlas" / "sources.toml"
EMBED_BYTES = 50 * 1024 * 1024
PSITE = re.compile(r"^([A-Z])_?(\d+)$")
CANONICAL = re.compile(r"^[A-Z0-9]+(-\d+)?-[A-Z]-\d+-[a-z]+$")
LAYER_KIND = {"phospho": "ptm_site", "psite": "ptm_site", "protein": "protein", "rna": "transcript",
              "mrna": "transcript"}
EXPORT_TABLES = ("studies", "conditions", "entities", "measurements")


def load_sources(path: Path = SOURCES) -> dict:
    with open(path, "rb") as handle:
        return tomllib.load(handle)


def _rows(path: Path) -> list[dict]:
    import pyarrow.parquet as pq

    return pq.read_table(path).to_pylist()


# ------------------------------------------------------------------ export
def gather_export(cfg: dict, out: Path, rec: Record) -> dict:
    """Copy this repository's public export unchanged, after checking every checksum it lists."""
    src = Path(cfg["path"]).expanduser()
    manifest_path = src / "manifest.json"
    check_sha256(manifest_path, cfg.get("manifest_sha256"), "the public export's manifest.json")
    manifest = json.loads(manifest_path.read_text())
    if manifest.get("format") != "chronosptm-public-export/1":
        raise GatherError(f"{manifest_path}: format {manifest.get('format')!r}, not chronosptm-public-export/1")
    dst = out / "export"
    dst.mkdir(parents=True)
    for entry in manifest["tables"]:
        check_sha256(src / entry["file"], entry["sha256"], f"export table {entry['table']}")
        shutil.copyfile(src / entry["file"], dst / entry["file"])
    for name in ("manifest.json", "SHA256SUMS"):
        shutil.copyfile(src / name, dst / name)
    tables = {t: _rows(dst / f"{t}.parquet") for t in EXPORT_TABLES}
    for study in tables["studies"]:
        rec.licences.append({"scope": "study", "key": study["study_key"], "license": study["license"],
                             "doi": study["doi"], "attribution": study.get("citation") or study["source"]})
    for reason, count in manifest.get("studies_left_out", {}).items():
        rec.leave_out("export", f"ChronosPTM's public export left it out: {reason}", count)
    return {"manifest": manifest, "tables": tables,
            "counts": {t: len(rows) for t, rows in tables.items()}, "api_version": manifest["api_version"]}


def _study_entities(export: dict) -> dict[str, dict[tuple, str]]:
    """study key -> {(kind, accession, residue, position) -> entity id}, for joining runs on what each study holds."""
    entity = {(e["entity_id"], e["entity_kind"]): e for e in export["tables"]["entities"]}
    found: dict[str, dict[tuple, set]] = defaultdict(lambda: defaultdict(set))
    for m in export["tables"]["measurements"]:
        e = entity.get((m["entity_id"], m["entity_kind"]))
        if e is None or not e["canonical"]:
            continue
        key = (e["entity_kind"], e["protein"], e["residue"], e["position"])
        found[m["study_key"]][key].add(e["entity_id"])
    return {study: {k: next(iter(v)) for k, v in keys.items() if len(v) == 1} for study, keys in found.items()}


# ------------------------------------------------------------------ derived (ptmcurve)
def _figure_data(html: str) -> dict | None:
    """The #data JSON of a ptmcurve figure page (src/plot/html.rs), or None if the page has none."""
    found = re.search(r'<script type="application/json" id="data">(.*?)</script>', html, re.S)
    return json.loads(found.group(1).replace("<\\/", "</")) if found else None


def _posterior(view: dict) -> dict:
    """What the length-scale control needs, exactly as ptmcurve's page holds it."""
    series = {}
    for panel in view.get("panels", []):
        for condition, s in (panel.get("series") or {}).items():
            series[f"{panel['id']}|{condition}"] = {k: s.get(k) for k in ("u", "y", "v", "b", "e")}
    return {"kernel": view.get("kernel"), "kernel_label": view.get("kernel_label"),
            "mean_constant": view.get("mean_constant"), "warp_offset": view.get("warp_offset"),
            "hyper": view.get("hyper"), "profile": view.get("profile"), "time_unit": view.get("time_unit"),
            "ell_unit": view.get("ell_unit"), "series": series,
            "curves": {f"{p['id']}|{c}": [r["t"] for r in rows] for p in view.get("panels", [])
                       for c, rows in (p.get("curves") or {}).items()}}


def gather_derived(entries: list[dict], gallery: list[dict], sources: dict, export: dict, out: Path,
                   rec: Record) -> dict:
    """ptmcurve bundles of public studies, and gallery pages whose licence is named with its source."""
    import ptmcurve

    public = {s["study_key"] for s in export["tables"]["studies"]}
    measured = defaultdict(set)
    for m in export["tables"]["measurements"]:
        measured[m["study_key"]].add(m["entity_id"])
    curves, observations, listed = [], [], []
    for entry in sorted(entries, key=lambda e: e["key"]):
        folder = Path(entry["path"]).expanduser()
        bundle = ptmcurve.Bundle(folder)
        meta = bundle.metadata
        study_key = entry.get("study_key") or meta.get("dataset", {}).get("dataset_id")
        if study_key not in public:
            rec.leave_out("derived", "a ptmcurve bundle whose study is not in the public export")
            continue
        files = []
        for path in sorted(p for p in folder.rglob("*") if p.is_file()):
            files.append({"path": path.relative_to(folder).as_posix(), "sha256": sha256_file(path)})
        expected = {f["path"]: f["sha256"] for f in entry.get("files", [])}
        for f in files:
            if f["path"] in expected and expected[f["path"]] != f["sha256"]:
                raise GatherError(f"ptmcurve bundle {entry['key']}: {f['path']} differs from the configured sha256")
        unit = meta["dataset"]["time_unit"]
        missing = set()
        for row in bundle.curves.to_dict("records"):
            if row["site_id"] not in measured[study_key]:
                missing.add(row["site_id"])
                continue
            curves.append({"source_key": entry["key"], "study_key": study_key, "entity_id": row["site_id"],
                           "condition": row["condition"], "time_min": to_minutes(row["time"], unit),
                           "mean": row["mean"], "sd": row["sd"], "interpolated": bool(row["interpolated"]),
                           "extrapolated": bool(row.get("extrapolated", False))})
        for row in bundle.observations.to_dict("records"):
            if row["site_id"] in missing:
                continue
            observations.append({"source_key": entry["key"], "study_key": study_key, "entity_id": row["site_id"],
                                 "condition": row["condition"], "replicate": None if row["replicate"] is None
                                 else str(row["replicate"]), "time_min": to_minutes(row["time"], unit),
                                 "value": row["value"], "sigma": row["sigma"], "noise_sd": row.get("noise_sd"),
                                 "used": bool(row["used"])})
        for site in sorted(missing):
            rec.join_failed("derived", f"{entry['key']}: {site}",
                            f"ptmcurve curve of an entity that study {study_key} does not hold in the public export")
        figure = None
        page = folder / "figures" / "curves.html"
        posterior = None
        if page.is_file():
            figure = f"derived/figures/{entry['key']}.html"
            (out / "derived" / "figures").mkdir(parents=True, exist_ok=True)
            shutil.copyfile(page, out / figure)
            view = _figure_data(page.read_text())
            posterior = _posterior(view) if view else None
        listed.append(clean({
            "key": entry["key"], "study_key": study_key, "origin": "bundle", "ptmcurve_version": meta.get("version"),
            "format_version": meta.get("format_version"), "value_type": meta["dataset"].get("value_type"),
            "time_unit": unit, "kernel": meta.get("kernel"), "kernel_label": meta.get("kernel_label"),
            "mean_model": meta.get("mean_model"), "warp": meta["dataset"].get("warp"),
            "hyper": {**meta.get("hyper", {}), **(meta.get("hyper_fit", {}).get("replicate_noise") or {})},
            "licence": {"from": f"study {study_key} (studies.parquet of the public export)"},
            "files": files, "figure": figure, "posterior": posterior}))
    gallery_sources = {g["key"]: g for g in sources.get("ptmcurve", {}).get("gallery", [])}
    for g in gallery:
        pinned = gallery_sources.get(g["key"])
        if pinned is None:
            raise GatherError(f"ptmcurve gallery page {g['key']} is not pinned in atlas/sources.toml")
        if pinned.get("exclude"):
            rec.leave_out("derived", f"a ptmcurve gallery page: {pinned['exclude']}")
            continue
        licence = pinned.get("licence")
        if not licence or not licence.get("license") or not licence.get("source_sha256"):
            rec.leave_out("derived", "a ptmcurve gallery page whose licence ptmcurve's release does not state")
            continue
        if not g.get("licence_source"):
            rec.leave_out("derived", "a ptmcurve gallery page whose licence source file was not given "
                                     "(licence_source in the gather configuration)")
            continue
        page = Path(g["path"]).expanduser()
        check_sha256(page, pinned["sha256"], f"ptmcurve gallery page {g['key']}")
        check_sha256(Path(g["licence_source"]).expanduser(), licence["source_sha256"],
                     f"the licence source of gallery page {g['key']}")
        view = _figure_data(page.read_text())
        if view is None:
            raise GatherError(f"ptmcurve gallery page {g['key']} holds no figure data")
        ids = [panel["id"] for panel in view.get("panels", [])]
        if not all(CANONICAL.match(i) for i in ids):
            rec.join_failed("derived", g["key"], "its site ids are the input's own (" + ", ".join(ids[:2]) + ", …), "
                            "not ptmweave canonical ids: the page is shown on its own, not joined to site pages")
        figure = f"derived/figures/{g['key']}.html"
        (out / "derived" / "figures").mkdir(parents=True, exist_ok=True)
        shutil.copyfile(page, out / figure)
        unit = view.get("time_unit") or "min"
        for panel in view.get("panels", []):
            for condition, rows in (panel.get("curves") or {}).items():
                for r in rows:
                    curves.append({"source_key": g["key"], "study_key": None, "entity_id": panel["id"],
                                   "condition": condition, "time_min": to_minutes(r["t"], unit), "mean": r["mean"],
                                   "sd": r["sd"], "interpolated": None, "extrapolated": None})
            for condition, rows in (panel.get("obs") or {}).items():
                for r in rows:
                    observations.append({"source_key": g["key"], "study_key": None, "entity_id": panel["id"],
                                         "condition": condition, "replicate": None,
                                         "time_min": to_minutes(r["t"], unit), "value": r["y"], "sigma": None,
                                         "noise_sd": None, "used": True})
        rec.licences.append({"scope": "ptmcurve gallery", "key": g["key"], "license": licence["license"],
                             "doi": licence.get("doi"), "attribution": licence.get("attribution")})
        listed.append(clean({"key": g["key"], "study_key": None, "origin": "gallery",
                             "ptmcurve_version": sources["ptmcurve"]["version"], "format_version": None,
                             "value_type": view.get("value_label"), "time_unit": unit, "kernel": view.get("kernel"),
                             "kernel_label": view.get("kernel_label"), "mean_model": "constant"
                             if view.get("mean_constant") else "zero", "warp": {"offset": view.get("warp_offset")},
                             "hyper": dict(zip(("length_scale", "signal_var", "noise_var", "bio_var", "tech_var"),
                                               view.get("hyper") or [], strict=False)),
                             "licence": licence, "files": [{"path": pinned["path"], "sha256": pinned["sha256"]}],
                             "figure": figure, "posterior": _posterior(view)}))
    import pyarrow as pa

    t, f, b = pa.string(), pa.float64(), pa.bool_()
    write_parquet(out / "derived" / "curves.parquet", curves, pa.schema([
        ("source_key", t), ("study_key", t), ("entity_id", t), ("condition", t), ("time_min", f), ("mean", f),
        ("sd", f), ("interpolated", b), ("extrapolated", b)]), ["source_key", "entity_id", "condition", "time_min"])
    write_parquet(out / "derived" / "observations.parquet", observations, pa.schema([
        ("source_key", t), ("study_key", t), ("entity_id", t), ("condition", t), ("replicate", t), ("time_min", f),
        ("value", f), ("sigma", f), ("noise_sd", f), ("used", b)]),
        ["source_key", "entity_id", "condition", "replicate", "time_min"])
    note = None if listed else "No ptmcurve curve of a public study is in this snapshot."
    write_json(out / "derived" / "sources.json", {"sources": listed, "note": note})
    return {"sources": listed, "curves": curves, "observations": observations,
            "counts": {"sources": len(listed), "curves": len(curves), "observations": len(observations)}, "note": note}


# ------------------------------------------------------------------ network (ptmweave)
def _blocks_redistribution(manifest: dict) -> bool:
    """ptmweave's own rule (build.py): the summary flag, else any source with ``no_redistribution``, a redistribution
    of "no" or "unknown", or resources that do not allow it. Missing terms are unknown terms."""
    licences = manifest.get("licences") or {}
    if "no_redistribution" in licences:
        return bool(licences["no_redistribution"])
    sources = manifest.get("sources") or {}
    return not sources or any(s.get("no_redistribution", s.get("redistribution", "unknown") in ("no", "unknown"))
                              or s.get("no_redistribution_resources") for s in sources.values())


def gather_network(entries: list[dict], out: Path, rec: Record) -> dict:
    from ptmweave import network as ptmweave_network

    nodes, edges, listed = [], [], []
    for entry in sorted(entries, key=lambda e: e["key"]):
        folder = Path(entry["path"]).expanduser()
        problems = ptmweave_network.check(folder)
        if problems:
            rec.join_failed("network", entry["key"], "ptmweave check failed: " + "; ".join(problems))
            continue
        manifest = json.loads((folder / "manifest.json").read_text())
        licences = manifest.get("licences") or {}
        if _blocks_redistribution(manifest):
            rec.leave_out("network", "a network whose sources do not allow redistribution, or whose terms are unknown "
                                     "(ptmweave's own licence summary)")
            continue
        files = [{"path": p.name, "sha256": sha256_file(p)} for p in sorted(folder.iterdir()) if p.is_file()]
        have = {x["path"]: x["sha256"] for x in files}
        for f in entry.get("files", []):
            if have.get(f["path"]) != f["sha256"]:
                raise GatherError(f"network {entry['key']}: {f['path']} differs from the configured sha256")
        for e in _rows(folder / "edges.parquet"):
            edges.append({"network_key": entry["key"], **{k: e.get(k) for k in (
                "source_id", "target_id", "edge_type", "sign", "score", "evidence_class", "source_db", "db_version",
                "reference", "licence")}})
        for n in _rows(folder / "nodes.parquet"):
            nodes.append({"network_key": entry["key"], **{k: n.get(k) for k in (
                "id", "kind", "uniprot", "gene", "residue", "position", "ptm", "in_input")}})
        rec.licences.append({"scope": "network", "key": entry["key"],
                             "license": ", ".join(licences.get("licences") or []) or None, "doi": None,
                             "attribution": "; ".join(s.get("citation") or s.get("title") or name for name, s in
                                                      sorted((manifest.get("sources") or {}).items()))})
        listed.append(clean({"key": entry["key"], "ptmweave_version": manifest.get("ptmweave_version"),
                             "format": manifest.get("format"), "sources": manifest.get("sources"),
                             "licences": licences, "files": files, "counts": manifest.get("counts")}))
    import pyarrow as pa

    t, f, i, b = pa.string(), pa.float64(), pa.int64(), pa.bool_()
    write_parquet(out / "network" / "nodes.parquet", nodes, pa.schema([
        ("network_key", t), ("id", t), ("kind", t), ("uniprot", t), ("gene", t), ("residue", t), ("position", i),
        ("ptm", t), ("in_input", b)]), ["id", "network_key"])
    write_parquet(out / "network" / "edges.parquet", edges, pa.schema([
        ("network_key", t), ("source_id", t), ("target_id", t), ("edge_type", t), ("sign", i), ("score", f),
        ("evidence_class", t), ("source_db", t), ("db_version", t), ("reference", t), ("licence", t)]),
        ["target_id", "source_id", "network_key", "source_db", "reference"])
    note = None if listed else "No network is in this snapshot."
    write_json(out / "network" / "sources.json", {"networks": listed, "note": note})
    return {"networks": listed, "nodes": nodes, "edges": edges, "note": note,
            "counts": {"networks": len(listed), "nodes": len(nodes), "edges": len(edges)}}


# ------------------------------------------------------------------ runs (phoskintime-models)
def _model_file(name: str) -> bool:
    """Is this bundle member one of the fitted model's files the atlas publishes on its own?"""
    return name == "provenance/model/model.xml" or (name.startswith(("petab/v1/", "petab/v2/"))
                                                    and not name.endswith("/"))


def _unsafe(member: str) -> bool:
    """A member name that could be written outside the run's folder."""
    parts = member.removesuffix("/").split("/")
    return "\\" in member or ".." in parts or "" in parts


def _engine(bundle: Path, dst: Path, run_id: str, joinable: dict[tuple, str], rec: Record,
            warned: set[str]) -> str | None:
    """The run's engine/ folder (atlas/build/engine.py): its path, or None when the bundle has no fitted SBML or the
    atlas could not describe its model. Neither, nor a model sbmlsim-core cannot compile, fails the gather."""
    from atlas.build import engine

    def entity(kind: str, protein: str, psite: str | None) -> str | None:
        site = PSITE.match(psite or "") if kind == "ptm_site" else None
        if kind == "ptm_site" and site is None:
            return None
        return joinable.get((kind, protein, site[1] if site else None, int(site[2]) if site else None))

    def warn(message: str) -> None:
        if message not in warned:  # once per gather, not once per run
            warned.add(message)
            print(f"warning: {message}", file=sys.stderr)

    try:
        built = engine.build(bundle, dst / "engine", entity=entity, warn=warn)
    except Exception as error:  # noqa: BLE001 -- the engine adds to a run; it never keeps one off the site
        shutil.rmtree(dst / "engine", ignore_errors=True)
        rec.join_failed("runs", f"{run_id}: engine", shorten_home(f"no engine model: {error}").splitlines()[0][:300])
        return None
    return None if built is None else f"runs/{run_id}/engine"


def _model_entities(knobs: Path) -> list[str]:
    """The ids of the genes and kinases of a run's model (its engine/knobs.json), sorted, each once: the Explorer's own
    entities. Empty without knobs.json (a run with no engine)."""
    if not knobs.is_file():
        return []
    k = json.loads(knobs.read_text())
    return sorted({x["id"] for x in [*k.get("genes", []), *k.get("kinases", [])] if x.get("id")})


def _bundle_tables(zip_path: Path) -> tuple[dict, dict[str, bytes], list[str]]:
    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()
        base = bundle_root(names, zip_path.name)
        manifest = json.loads(z.read(base + "manifest.json"))
        tables = {n[len(base):]: z.read(n) for n in names if n.startswith(base)
                  and (n[len(base):] == "tables/trajectories.parquet" or _model_file(n[len(base):]))}
        return manifest, tables, [n[len(base):] for n in names]


def gather_runs(cfg: dict | None, sources: dict, export: dict, out: Path, rec: Record) -> dict:
    """Registered public runs, through pktmodels' own checks: register.verify, licence.load, may_publish_bundle."""
    version = sources["phoskintime_models"]["version"]
    empty_note = f"No public run is registered in phoskintime-models {version}."
    root = Path(cfg["root"]).expanduser() if cfg and cfg.get("root") else None
    if root is None or not (root / "models").is_dir():
        write_json(out / "runs" / "runs.json", {"runs": [], "note": empty_note})
        _write_trajectories(out, [])
        return {"runs": [], "trajectories": [], "times": [], "counts": {"runs": 0}, "note": empty_note}
    import importlib.metadata as metadata

    from pktmodels import licence as L
    from pktmodels import register as R

    installed = metadata.version("phoskintime-models")
    if installed != version:
        raise GatherError(f"phoskintime-models {installed} is installed; atlas/sources.toml pins {version}")
    errors = R.verify(root)
    public = {s["study_key"] for s in export["tables"]["studies"]}
    joinable = _study_entities(export)
    embed = int(cfg.get("embed_bytes", EMBED_BYTES))
    warned: set[str] = set()
    accepted, trajectories = [], []
    times: list = []  # the stored time of each trajectory row, in its run's unit (trajectories hold minutes)
    for card_path in sorted((root / R.PLACES["public"]).glob("*/*/RUN_CARD.json")):
        folder = card_path.parent
        card = json.loads(card_path.read_text())
        run_id, key = card["run_id"], card["study_key"]
        # the licence first: a run that may not be published is counted, never named (its id is not public either)
        if card.get("visibility") != "public":
            rec.leave_out("runs", "a run card that is not public")
            continue
        try:
            lic = L.load(key, root)
            drive = (card.get("drive_data") or {}).get("study_key")
            drive_lic = L.load(drive, root) if drive else None
        except L.LicenceError:
            rec.leave_out("runs", "a run without a usable licence record (pktmodels.licence.load)")
            continue
        if not L.may_publish_bundle(lic) or (drive_lic is not None and not L.may_publish_bundle(drive_lic)):
            rec.leave_out("runs", "a run whose licence record does not allow publishing the bundle "
                                  "(pktmodels.licence.may_publish_bundle)")
            continue
        if key not in public or (drive and drive not in public):
            rec.leave_out("runs", "a run fitted to a study that ChronosPTM's public export does not hold")
            continue
        own = [e for e in errors if e.startswith(f"{folder}:") or "is out of date" in e]
        if own:
            rec.join_failed("runs", run_id, "pktmodels.register.verify: " + "; ".join(
                e.replace(str(root), "<registry>") for e in own))
            continue
        bundle_path = folder / card["bundle"]["file"]
        check_sha256(bundle_path, card["bundle"]["sha256"], f"bundle of run {run_id}")
        with zipfile.ZipFile(bundle_path) as z:
            unsafe = sum(_unsafe(n) for n in z.namelist())
        if unsafe:
            # counted, not quoted: a member name may hold a user name or a local path
            rec.join_failed("runs", run_id, f"the bundle is refused: {unsafe} of its member names have '..' or an "
                                            f"absolute path")
            continue
        dst = out / "runs" / run_id
        dst.mkdir(parents=True)
        for name in ("RUN_CARD.json", "run_spec.toml", card["mechanism"]["file"], R.DATA_LICENCE):
            if (folder / name).is_file():
                shutil.copyfile(folder / name, dst / name)
        size = bundle_path.stat().st_size
        embedded = size <= embed
        relative = bundle_path.relative_to(root).as_posix()
        if embedded:
            shutil.copyfile(bundle_path, dst / bundle_path.name)
        manifest, tables, names = _bundle_tables(bundle_path)
        published = {}
        for name, data in tables.items():
            if _model_file(name):
                published[name] = "model.xml" if name == "provenance/model/model.xml" else name
                (dst / published[name]).parent.mkdir(parents=True, exist_ok=True)
                (dst / published[name]).write_bytes(data)
        model_paths = {field: f"runs/{run_id}/{published[name]}" if name in published else None
                       for field, name in (("model", "provenance/model/model.xml"),
                                           ("petab_v1", "petab/v1/problem.yaml"),
                                           ("petab_v2", "petab/v2/problem.yaml"))}
        model_paths["engine"] = _engine(bundle_path, dst, run_id, joinable.get(key, {}), rec, warned)
        sbml = sorted(n for n in names if n.endswith(".xml") and (n.startswith("petab/") or "model" in n))
        # a run's KinOpt and TFOpt bundles (.kinopt.zip, .tfopt.zip), if its folder keeps them, are not gathered
        units = {c["name"]: c.get("unit") for f in manifest.get("files", []) if f.get("table") == "trajectories"
                 for c in f.get("columns", [])}
        unmatched = set()
        entities = set()
        seen: set[tuple] = set()
        if "tables/trajectories.parquet" in tables:
            import pyarrow.parquet as pq

            rows = pq.read_table(io.BytesIO(tables["tables/trajectories.parquet"])).to_pylist()
            time_unit = units.get("time") or "min"
            for r in rows:
                kind = LAYER_KIND.get(str(r["layer"]).lower())
                site = PSITE.match(r["psite"] or "") if kind == "ptm_site" else None
                lookup = (kind, r["protein"], site[1] if site else None, int(site[2]) if site else None)
                entity = joinable.get(key, {}).get(lookup)
                if entity is None:
                    unmatched.add(f"{r['layer']} {r['protein']} {r['psite'] or ''}".strip())
                else:
                    entities.add(entity)
                row = {"run_id": run_id, "study_key": key, "entity_id": entity, "protein": r["protein"],
                       "psite": r["psite"], "layer": r["layer"], "condition": r.get("condition"),
                       "time_min": to_minutes(r["time"], time_unit), "value_pred": r["value_pred"],
                       "unit": units.get("value_pred"), "workflow": r["workflow"], "scenario": r["scenario"],
                       "sample_id": r["sample_id"], "role": r["role"]}
                # the bundle has one row per observation; without its observed value, a repeat is the same prediction
                marker = tuple(row.values())
                if marker not in seen:
                    seen.add(marker)
                    trajectories.append(row)
                    times.append(r["time"])
        for state in sorted(unmatched):
            rec.join_failed("runs", f"{run_id}: {state}", f"no single canonical entity of study {key} in the public "
                                                          "export has this accession, residue and position")
        accepted.append(clean({
            "run_id": run_id, "study_key": key, "kind": card.get("kind"), "card": card,
            "bundle": {"file": bundle_path.name, "bytes": size, "sha256": card["bundle"]["sha256"],
                       "bundle_schema": manifest.get("bundle_schema"), "bundle_id": manifest.get("bundle_id"),
                       "embedded": embedded, "path": f"runs/{run_id}/{bundle_path.name}" if embedded else None,
                       "url": None if embedded else sources["phoskintime_models"]["download"].format(path=relative)},
            "mechanism": {"file": card["mechanism"]["file"], "sha256": card["mechanism"]["sha256"],
                          "path": f"runs/{run_id}/{card['mechanism']['file']}"},
            "sbml": [{"inside_bundle": n} for n in sbml], **model_paths,
            "licence": {k: lic.get(k) for k in ("license", "doi", "attribution", "redistribute_data")},
            "entities": sorted(entities),
            "model_entities": _model_entities(dst / "engine" / "knobs.json") if model_paths["engine"] else [],
            "layers": manifest.get("layers"), "producer": manifest.get("producer"),
            "data_ref": {k: (card.get("data_ref") or {}).get(k) for k in (
                "records_sha256", "api_version", "n_records", "source", "via", "time_unit", "value_type")}}))
        rec.licences.append({"scope": "run", "key": run_id, "license": lic.get("license"), "doi": lic.get("doi"),
                             "attribution": lic.get("attribution")})
    for run in accepted:
        mechanism = run["mechanism"]["sha256"]
        run["rivals"] = sorted(r["run_id"] for r in accepted if r["study_key"] == run["study_key"]
                               and r["mechanism"]["sha256"] != mechanism)
    note = None if accepted else empty_note
    write_json(out / "runs" / "runs.json", {"runs": accepted, "note": note})
    _write_trajectories(out, trajectories)
    return {"runs": accepted, "trajectories": trajectories, "times": times,
            "counts": {"runs": len(accepted), "trajectories": len(trajectories)}, "note": note}


def _write_trajectories(out: Path, rows: list[dict]) -> None:
    import pyarrow as pa

    t, f = pa.string(), pa.float64()
    write_parquet(out / "runs" / "trajectories.parquet", rows, pa.schema([
        ("run_id", t), ("study_key", t), ("entity_id", t), ("protein", t), ("psite", t), ("layer", t),
        ("condition", t), ("time_min", f), ("value_pred", f), ("unit", t), ("workflow", t), ("scenario", t),
        ("sample_id", t), ("role", t)]),
        ["run_id", "layer", "protein", "psite", "condition", "workflow", "scenario", "sample_id", "time_min"])


# ------------------------------------------------------------------ ChronosForge
FORGE_STEP = ("engine", "commands", "params", "versions", "tag_commits", "nextflow_version", "profile", "input_sha256",
              "status", "exit_status")


def gather_forge(entries: list[dict], export: dict, out: Path, rec: Record) -> dict:
    import yaml

    public = {s["study_key"] for s in export["tables"]["studies"]}
    listed = []
    for entry in sorted(entries, key=lambda e: e["key"]):
        folder = Path(entry["path"]).expanduser()
        if entry.get("study_key") not in public:
            rec.leave_out("forge", "a ChronosForge release linked to no public study")
            continue
        prov = yaml.safe_load((folder / "provenance.yaml").read_text())
        manifest = json.loads((folder / "run_manifest.json").read_text())
        sums = {}
        if (folder / "checksums.sha256").is_file():
            for line in (folder / "checksums.sha256").read_text().splitlines():
                if line.strip():
                    digest, name = line.split(maxsplit=1)
                    sums[name.lstrip("*").strip()] = digest
        for name, digest in sums.items():
            if (folder / name).is_file():
                check_sha256(folder / name, digest, f"ChronosForge release {entry['key']}")
        steps = []
        for step_key, step in sorted((prov.get("steps") or {}).items()):
            kept = {k: step.get(k) for k in FORGE_STEP if k in step}
            kept["commands"] = [shorten_home(c) for c in kept.get("commands") or []]
            kept["input_sha256"] = {shorten_home(k): v for k, v in (kept.get("input_sha256") or {}).items()}
            if "params" in kept:
                kept["params"] = json.loads(shorten_home(json.dumps(kept["params"])))
            steps.append({"step": step_key, **kept})
        listed.append(clean({
            "key": entry["key"], "study_key": entry["study_key"], "study": prov.get("study"),
            **{k: prov.get(k) for k in ("schema_version", "project_id", "dataset_id", "analysis_id", "pipeline_version",
                                        "git_commit", "software", "status")},
            "steps": steps, "files": [{k: f.get(k) for k in ("path", "size_bytes", "sha256", "category")}
                                      for f in manifest.get("files", [])],
            "record_sha256": {"provenance.yaml": sha256_file(folder / "provenance.yaml"),
                              "run_manifest.json": sha256_file(folder / "run_manifest.json")},
            "note": "the operator, the output folder and the scheduler job of the record are not published; home "
                    "folders in commands are shortened to ~"}))
    note = None if listed else "No ChronosForge release of a public study is in this snapshot."
    write_json(out / "forge" / "releases.json", {"releases": listed, "note": note})
    return {"releases": listed, "counts": {"releases": len(listed)}, "note": note}


# ------------------------------------------------------------------ search and similarity input
def build_search(export: dict, derived: dict, network: dict, runs: dict) -> list[list[str]]:
    entries: dict[tuple, list[str]] = {}
    genes = defaultdict(set)
    for e in export["tables"]["entities"]:
        if e["gene"] and e["protein"]:
            genes[e["protein"]].add(e["gene"])
    for e in export["tables"]["entities"]:
        terms = " ".join(x for x in (e["entity_id"], e["gene"], e["protein"], e["uniprot_id"]) if x)
        if e["entity_kind"] == "ptm_site":
            label = f"{e['gene'] or e['protein']} {e['residue'] or ''}{e['position'] or ''} {e['ptm'] or ''}".strip()
            entries[("site", e["entity_id"])] = ["site", f"site/{e['entity_id']}", label, terms]
        if e["protein"] and e["canonical"]:
            label = f"{' / '.join(sorted(genes[e['protein']]))} ({e['protein']})"
            entries[("protein", e["protein"])] = ["protein", f"protein/{e['protein']}", label,
                                                   " ".join([e["protein"], *sorted(genes[e["protein"]])])]
    for s in export["tables"]["studies"]:
        entries[("study", s["study_key"])] = ["study", f"study/{s['study_key']}", s["name"] or s["study_key"],
                                              " ".join(x for x in (s["study_key"], s["name"], s["doi"]) if x)]
        if s["doi"]:
            entries[("doi", s["doi"])] = ["doi", f"study/{s['study_key']}", s["doi"], s["doi"]]
    regulators = defaultdict(set)
    for e in network["edges"]:
        if e["edge_type"] in ("enzyme->site", "tf->gene"):
            regulators[e["source_id"]].add("kinase" if e["edge_type"] == "enzyme->site" else "tf")
    node_gene = {n["id"]: n["gene"] for n in network["nodes"]}
    for node, kinds in regulators.items():
        for kind in sorted(kinds):
            label = f"{node_gene.get(node) or node} ({node}, {'kinase' if kind == 'kinase' else 'TF'})"
            terms = " ".join(x for x in (node, node_gene.get(node)) if x)
            entries[(kind, node)] = [kind, f"{kind}/{node}", label, terms]
    for r in runs["runs"]:
        entries[("run", r["run_id"])] = ["run", f"run/{r['run_id']}", f"run {r['run_id']} ({r['study_key']})",
                                         " ".join([r["run_id"], r["study_key"]])]
    for s in derived["sources"]:
        if s["origin"] == "gallery":
            entries[("source", s["key"])] = ["study", f"source/{s['key']}", f"ptmcurve gallery {s['key']}", s["key"]]
    return [entries[k] for k in sorted(entries)]


def _rms(values: list) -> float | None:
    if not values or any(v is None for v in values):
        return None
    return (sum(float(v) * float(v) for v in values) / len(values)) ** 0.5


def similarity_input(export: dict, derived: dict, runs: dict, rec: Record) -> list[dict]:
    """One curve per measured replicate series, per ptmcurve series and per model state and condition."""
    curves: list[dict] = []
    series = defaultdict(list)
    for m in export["tables"]["measurements"]:
        series[(m["study_key"], m["entity_id"], m["entity_kind"], m["condition"], m["replicate"], m["value_type"],
                m["time_unit"])].append(m)
    for (study, entity, kind, condition, replicate, value_type, unit), rows in series.items():
        rows.sort(key=lambda r: r["time"])
        curves.append({"id": f"measured|{study}|{entity}|{kind}|{condition or ''}|{replicate or ''}",
                       "kind": "measured", "value_type": value_type, "study_key": study, "entity_id": entity,
                       "condition": condition, "replicate": replicate, "source": "export",
                       "noise": _rms([r["sigma"] for r in rows]),
                       "times_min": [to_minutes(r["time"], unit) for r in rows], "values": [r["value"] for r in rows]})
    noise = defaultdict(list)
    for o in derived["observations"]:
        if o["used"]:
            noise[(o["source_key"], o["entity_id"], o["condition"])].append(o["noise_sd"])
    value_type = {s["key"]: s["value_type"] for s in derived["sources"]}
    dseries = defaultdict(list)
    for c in derived["curves"]:
        dseries[(c["source_key"], c["study_key"], c["entity_id"], c["condition"])].append(c)
    for (source, study, entity, condition), rows in dseries.items():
        rows.sort(key=lambda r: r["time_min"])
        curves.append({"id": f"derived|{source}|{entity}|{condition or ''}", "kind": "derived",
                       "value_type": value_type.get(source), "study_key": study, "entity_id": entity,
                       "condition": condition, "replicate": None, "source": source,
                       "noise": _rms(noise.get((source, entity, condition), [])),
                       "times_min": [r["time_min"] for r in rows], "values": [r["mean"] for r in rows]})
    mseries = defaultdict(list)
    for t in runs["trajectories"]:
        if t["value_pred"] is not None and t["entity_id"] is not None:
            mseries[(t["run_id"], t["study_key"], t["entity_id"], t["layer"], t["condition"], t["workflow"],
                     t["scenario"], t["sample_id"], t["unit"])].append(t)
    for (run, study, entity, layer, condition, workflow, scenario, sample, unit), rows in mseries.items():
        rows.sort(key=lambda r: r["time_min"])
        times = [r["time_min"] for r in rows]
        if len(set(times)) != len(times):
            rec.join_failed("similarity", f"{run}: {entity} {layer}", "two predictions at one time in one state: "
                                                                      "not compared")
            continue
        curves.append({"id": f"model|{run}|{entity}|{layer}|{condition or ''}|{workflow}|{scenario}|{sample}",
                       "kind": "model",
                       "value_type": f"{unit or 'unit not stated'} ({layer})", "study_key": study,
                       "entity_id": entity, "condition": condition, "replicate": None, "source": run, "noise": None,
                       "times_min": [r["time_min"] for r in rows], "values": [r["value_pred"] for r in rows]})
    return sorted(curves, key=lambda c: c["id"])


# ------------------------------------------------------------------ change-point input
def changepoints_input(out: Path, runs: dict) -> dict:
    """runs/changepoints-input.json (atlas/FORMAT.md): for every run with engine/knobs.json, the stored trajectory of
    each of its species per scenario (sample "best", no condition), in the run's time unit. A null value stays null."""
    from atlas.build.engine import selection

    stored: dict[tuple, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for t, time in zip(runs["trajectories"], runs["times"], strict=True):
        if t["sample_id"] == "best" and t["condition"] is None:
            state = selection(t["layer"], t["role"], t["protein"], t["psite"])
            stored[t["run_id"], state][t["scenario"]].append((time, t["value_pred"]))
    listed = []
    for run in runs["runs"]:
        path = out / "runs" / run["run_id"] / "engine" / "knobs.json"
        if not path.is_file():
            continue
        knobs = json.loads(path.read_text())
        series = []
        for species in knobs["species"]:
            for scenario, points in sorted(stored.get((run["run_id"], species["sbml_id"]), {}).items()):
                points.sort(key=lambda p: p[0])
                series.append({"sbml_id": species["sbml_id"], "entity_id": species["entity_id"], "scenario": scenario,
                               "times": [p[0] for p in points], "values": [p[1] for p in points]})
        listed.append({"run_id": run["run_id"], "time_unit": knobs["time_unit"], "series": series})
    return {"format": "chronosptm-atlas-changepoints-input/1", "runs": listed}


# ------------------------------------------------------------------ distance-to-measured input
def distances_input(measurements: list[dict], studies: list[dict], runs: list[dict], trajectories: list[dict]) -> dict:
    """runs/distances-input.json (atlas/FORMAT.md): for every run, its study's measured values paired with the run's
    stored fitted values by the rules of the site's residuals (atlas/build/residuals.py), per entity the run holds,
    and what was left out with its reason; atlas-build sums the squares. The rows are those the site reads, in the
    order it reads them (export/measurements.parquet, runs/trajectories.parquet)."""
    from atlas.build.residuals import baselines_of, pair

    study_baseline: dict = {}
    for s in studies:
        study_baseline.setdefault(s["study_key"], s.get("baseline_time"))
    by_run: dict[str, list] = defaultdict(list)
    for t in trajectories:
        by_run[t["run_id"]].append(t)

    def counts(c: dict) -> list[dict]:
        return [{"reason": r, "count": n} for r, n in sorted(c.items())]

    listed = []
    for run in runs:
        p = pair(run["run_id"], run["study_key"], measurements, by_run.get(run["run_id"], []),
                 baselines_of(run, study_baseline.get(run["study_key"])))
        entities = [{"entity_id": entity, "entity_kind": kind, "times": e.times, "measured": e.measured,
                     "model": e.model, "left_out": counts(e.left_out)}
                    for (entity, kind), e in sorted(p.entities.items()) if (entity, kind) in p.held]
        listed.append({"run_id": run["run_id"], "study_key": run["study_key"], "left_out": counts(p.left_out),
                       "entities": entities})
    return {"format": "chronosptm-atlas-distances-input/1", "runs": listed}


# ------------------------------------------------------------------ the whole gather
def gather(config_path: Path) -> Path:
    with open(config_path, "rb") as handle:
        cfg = tomllib.load(handle)
    from atlas.build.release import snapshot_date

    try:
        snapshot_date(cfg["snapshot"])
    except ValueError as error:
        raise GatherError(str(error)) from None
    invented = cfg.get("invented", False)
    if not isinstance(invented, bool):
        raise GatherError(f"invented is {invented!r}: give true (every input is invented) or false")
    sources = load_sources(Path(cfg["sources"]) if cfg.get("sources") else SOURCES)
    base = config_path.parent
    out = (base / cfg["out"]).resolve() if not Path(cfg["out"]).is_absolute() else Path(cfg["out"])
    if out.exists() and any(out.iterdir()):
        raise GatherError(f"{out} is not empty; give a new folder")
    partial = out.with_name(f".{out.name}.partial")
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir(parents=True)

    def here(entry: dict) -> dict:
        entry = dict(entry)
        for k in ("path", "root", "licence_source"):
            if entry.get(k) and not Path(entry[k]).expanduser().is_absolute():
                entry[k] = str(base / entry[k])
        return entry

    rec = Record()
    export = gather_export(here(cfg["export"]), partial, rec)
    derived = gather_derived([here(e) for e in cfg.get("ptmcurve", [])],
                             [here(e) for e in cfg.get("ptmcurve_gallery", [])], sources, export, partial, rec)
    network = gather_network([here(e) for e in cfg.get("network", [])], partial, rec)
    runs = gather_runs(here(cfg["models"]) if cfg.get("models") else None, sources, export, partial, rec)
    forge = gather_forge([here(e) for e in cfg.get("forge", [])], export, partial, rec)
    write_json(partial / "search.json", {"entries": build_search(export, derived, network, runs)})
    write_json(partial / "similarity" / "input.json", {"format": "chronosptm-atlas-similarity-input/1",
                                                       "curves": similarity_input(export, derived, runs, rec)})
    write_json(partial / "runs" / "changepoints-input.json", changepoints_input(partial, runs))
    write_json(partial / "runs" / "distances-input.json", distances_input(
        export["tables"]["measurements"], export["tables"]["studies"], runs["runs"],
        _rows(partial / "runs" / "trajectories.parquet")))
    import importlib.metadata as metadata

    used = {name: {k: v for k, v in s.items() if k in ("version", "tag", "commit", "repository", "what")}
            for name, s in sources.items() if isinstance(s, dict) and name != "viewers"}
    for name in ("phoskintime-models", "ptmcurve", "ptmweave", "pyarrow"):
        used.setdefault("installed", {})[name] = metadata.version(name)
    used["chronosptm"] = {"what": sources["chronosptm"]["what"], "api_version": export["api_version"],
                          "sha256": sha256_file(partial / "export" / "manifest.json")}
    atlas = {"format": "chronosptm-atlas/1", "snapshot": cfg["snapshot"], "invented": invented, "sources": used,
             "viewers": sources.get("viewers", {}),
             "sections": {"export": {**export["counts"], "note": None}, "derived": {**derived["counts"],
                                                                                   "note": derived["note"]},
                          "network": {**network["counts"], "note": network["note"]},
                          "runs": {**runs["counts"], "note": runs["note"]},
                          "forge": {**forge["counts"], "note": forge["note"]}},
             **rec.as_json(), "similarity": None}
    write_json(partial / "atlas.json", atlas)
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        out.rmdir()
    partial.rename(out)
    return out


def sha(data: bytes) -> str:  # re-exported for tests
    return sha256_bytes(data)
