"""Invented inputs for the atlas: a database, a registry, a ptmcurve bundle, networks and a ChronosForge release.

Every accession, gene, value, DOI and licence record here is invented (CONTRIBUTING.md); none is a measurement or a
study. Each input is written by the tool that writes it in real use wherever that tool can run here: the database by
ChronosPTM's ingest, the export by data_pipeline.export_public, the ptmcurve bundle by ptmcurve.smooth on ChronosPTM's
own ptmcurve table, the registry index by pktmodels.register.update_index. The two bundles in fixtures/ were written
by PhosKinTime and KinOpt on synthetic data (THIRD_PARTY.md).

    uv run --project atlas python atlas/tests/invented.py OUT [atlas-YYYY-MM-DD]   # writes OUT/inputs, OUT/gather.toml
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "fixtures"
PKT_BUNDLE = FIXTURES / "study_reference.pkt.zip"       # phoskintime-vis v0.6.0 tests/fixtures/upstream-1.7/
KINOPT_BUNDLE = FIXTURES / "example.kinopt.zip"         # kinopt-vis v0.12.0 tests/fixtures/1.1/
TFOPT_BUNDLE = FIXTURES / "synthetic-study.tfopt.zip"   # tfopt-vis v0.3.0 tests/fixtures/v1.1/

OPEN = "Synthetic2026_atlas_open"
SECOND = "Synthetic2026_atlas_second"
CLOSED = "Synthetic2026_atlas_closed"
UNSTATED = "Synthetic2026_atlas_unstated"
# names that must never appear in a snapshot or a built site: the tests search every byte for them
NON_PUBLIC_NAMES = (CLOSED, UNSTATED, "GENECLOSED", "GENEUNSTATED", "Q9ZZC1", "Q9ZZU1", "run-closed-1", "run-unstated-1",
                "network-blocked", "forge-closed")

# accessions of the two synthetic bundles (P10001, P10002, T10001 from PhosKinTime's synthetic study; Z9ZZ… from
# KinOpt's example) and of the invented closed studies
PROTEINS = {
    "P10001": ("GENEP1", {"S": 5, "T": 9}), "P10002": ("GENEP2", {"Y": 3}), "T10001": ("GENET1", {}),
    "Z9ZZK4": ("ZK", {"S": 1}), "Z9ZZS1": ("SUB1", {"S": 10}), "Z9ZZS2": ("SUB2", {"S": 20}),
    "Z9ZZK6": ("MK", {}), "Q9ZZC1": ("GENECLOSED", {"S": 7}), "Q9ZZU1": ("GENEUNSTATED", {"T": 4}),
    # TFOpt's synthetic study (tfopt-vis v0.3.0): TFs Z9ZZT1-3, target mRNAs Z9ZZG1-4
    "Z9ZZT1": ("TFA", {"S": 10, "T": 20}), "Z9ZZG1": ("G1", {}), "Z9ZZG2": ("G2", {}), "Z9ZZG3": ("G3", {}),
}
TIMES = (0, 5, 15, 30, 60, 120)
BASE = {"disease_doid": "Unknown", "condition": "invented", "value_type": "intensity", "time_unit": "minutes",
        "license": "CC-BY-4.0", "doi": "10.0000/invented-atlas", "redistribute": True, "units": "invented units"}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sequence(at: dict[str, int], length: int = 40) -> str:
    letters = ["A"] * length
    for residue, position in at.items():
        letters[position - 1] = residue
    return "".join(letters)


def mapping_table() -> str:
    rows = ["uniprot\tentry_name\tgene\tsynonyms\tsequence"]
    for accession, (gene, sites) in PROTEINS.items():
        rows.append(f"{accession}\t{gene}_INVENTED\t{gene}\t\t{sequence(sites)}")
    return "\n".join(rows) + "\n"


def curve(shape: str, scale: float, replicate: int) -> list[float]:
    """Invented intensities: a rise, a pulse, a fall or a flat line, with a fixed replicate offset."""
    shapes = {"rise": (1, 1.6, 2.4, 3.1, 3.5, 3.6), "pulse": (1, 2.8, 3.4, 2.2, 1.4, 1.1),
              "fall": (1, 0.8, 0.6, 0.45, 0.4, 0.38), "flat": (1, 1, 1, 1, 1, 1)}
    wobble = (1.0, 1.04, 0.97, 1.02, 0.99, 1.01) if replicate else (1.0, 0.98, 1.03, 0.99, 1.01, 0.98)
    pairs = zip(shapes[shape], wobble, strict=True)
    return [round(100 * scale * v * (w if shape != "flat" else 1), 6) for v, w in pairs]


def study_csv(rows: list[tuple[str, str, str, str]]) -> tuple[str, dict]:
    """(accession, gene, ptm or entity kind, shape) rows -> CSV with two replicates, and its column and replicate
    mappings. A row whose third field is "protein" or "transcript" is that entity, without a PTM."""
    columns = [f"{r}{t}" for t in TIMES for r in ("a", "b")]
    head = "UniProt,Gene,PTM,Entity," + ",".join(columns)
    lines = [head]
    for accession, gene, ptm, shape in rows:
        ptm, entity = ("", ptm) if ptm in ("protein", "transcript") else (ptm, "")
        values = {f"a{t}": v for t, v in zip(TIMES, curve(shape, 1.0, 0), strict=True)}
        values |= {f"b{t}": v for t, v in zip(TIMES, curve(shape, 1.0, 1), strict=True)}
        lines.append(f"{accession},{gene},{ptm},{entity}," + ",".join(str(values[c]) for c in columns))
    meta = {"column_mapping": {c: float(c[1:]) for c in columns},
            "replicate_mapping": {c: ("r1" if c[0] == "a" else "r2") for c in columns}}
    return "\n".join(lines) + "\n", meta


STUDIES = {
    OPEN: ([("P10001", "GENEP1", "pS5", "rise"), ("P10001", "GENEP1", "pT9", "pulse"),
            ("P10002", "GENEP2", "pY3", "fall"), ("Z9ZZK4", "ZK", "pS1", "pulse"), ("Z9ZZS1", "SUB1", "pS10", "rise"),
            ("Z9ZZS2", "SUB2", "pS20", "flat"), ("P10001", "GENEP1", "protein", "fall"),
            ("P10002", "GENEP2", "protein", "rise"), ("P10001", "GENEP1", "transcript", "pulse"),
            ("P10002", "GENEP2", "transcript", "fall"), ("Z9ZZG1", "G1", "transcript", "rise"),
            ("Z9ZZG2", "G2", "transcript", "pulse"), ("Z9ZZG3", "G3", "transcript", "fall"),
            ("Z9ZZT1", "TFA", "pS10", "pulse")], {}),
    SECOND: ([("P10001", "GENEP1", "pS5", "rise"), ("Z9ZZS1", "SUB1", "pS10", "pulse")],
             {"doi": "10.0000/invented-atlas-2", "license": "CC0-1.0",
              "citation": "Invented, A. & Madeup, B. (2026). An invented time course. J. Invented Res. 1, 1-2."}),
    CLOSED: ([("Q9ZZC1", "GENECLOSED", "pS7", "rise"), ("P10001", "GENEP1", "pS5", "fall")],
             {"redistribute": False}),
    UNSTATED: ([("Q9ZZU1", "GENEUNSTATED", "pT4", "pulse")], {"redistribute": None}),
}


def database_and_export(work: Path) -> Path:
    """Ingest the four invented studies into a new SQLite database and export it with the public export."""
    os.environ["DATABASE_URL"] = f"sqlite:///{work / 'invented.db'}"
    os.environ["PTMWEAVE_CACHE"] = str(work / "ptmweave-cache")
    packs = work / "packs"
    packs.mkdir(parents=True)
    os.environ["CHRONOSPTM_ASSETS"] = str(packs)
    (work / "mapping.tsv").write_text(mapping_table())
    os.environ["PTMWEAVE_MAPPING"] = str(work / "mapping.tsv")
    from backend.database import Base, engine
    from data_pipeline import ingest

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    for key, (rows, extra) in STUDIES.items():
        data, mapping = study_csv(rows)
        meta = {**BASE, "study_name": f"{key}: invented for the atlas tests", **mapping, **extra}
        if meta.get("redistribute") is None:
            meta.pop("redistribute")
        (packs / key).mkdir()
        (packs / key / "metadata.json").write_text(json.dumps(meta))
        (packs / key / "data.csv").write_text(data)
    ingest.process_all_folders()
    from data_pipeline.export_public import export

    export(work / "export")
    return work / "export"


def ptmcurve_bundle(work: Path, key: str = OPEN) -> Path:
    """ChronosPTM's ptmcurve table of one study, smoothed by ptmcurve itself (no statistics, to keep it quick)."""
    import ptmcurve
    from backend.database import SessionLocal
    from backend.main import API_VERSION, resolve_study
    from backend.records import ptmcurve_table

    with SessionLocal() as db:
        study = resolve_study(db, None, key)
        text, metadata = ptmcurve_table(db, study, "ptm_site", None, API_VERSION)
    table = work / "ptmcurve-input" / f"{key}.csv"
    table.parent.mkdir(parents=True)
    table.write_text(text)
    out = work / "ptmcurve" / key
    ptmcurve.smooth(table, out, value_type=metadata["ptmcurve"]["value_type"],
                    time_unit=metadata["ptmcurve"]["time_unit"], dataset_id=key, no_stats=True)
    return out


def _parquet(path: Path, rows: list[dict], schema) -> None:
    import pyarrow as pa
    import pyarrow.parquet as pq

    pq.write_table(pa.Table.from_pylist(rows, schema=schema), path)


def network(work: Path, name: str, blocked: bool = False) -> Path:
    """A ptmweave-network/1 folder of invented edges among the open study's sites (checked by ptmweave)."""
    import pyarrow as pa

    folder = work / "networks" / name
    folder.mkdir(parents=True)
    (folder / "entities.csv").write_text("entity\nP10001\nZ9ZZK4\nZ9ZZS1\n")
    nodes = [
        {"id": "Z9ZZK6", "kind": "protein", "uniprot": "Z9ZZK6", "gene": "MK", "residue": None, "position": None,
         "ptm": None, "in_input": False},
        {"id": "T10001", "kind": "protein", "uniprot": "T10001", "gene": "GENET1", "residue": None, "position": None,
         "ptm": None, "in_input": False},
        {"id": "P10001", "kind": "protein", "uniprot": "P10001", "gene": "GENEP1", "residue": None, "position": None,
         "ptm": None, "in_input": True},
        {"id": "P10001-S-5-phospho", "kind": "site", "uniprot": "P10001", "gene": "GENEP1", "residue": "S",
         "position": 5, "ptm": "phospho", "in_input": True},
        {"id": "Z9ZZK4-S-1-phospho", "kind": "site", "uniprot": "Z9ZZK4", "gene": "ZK", "residue": "S", "position": 1,
         "ptm": "phospho", "in_input": True},
        {"id": "Z9ZZS1-S-10-phospho", "kind": "site", "uniprot": "Z9ZZS1", "gene": "SUB1", "residue": "S",
         "position": 10, "ptm": "phospho", "in_input": True},
    ]
    edges = [
        ("Z9ZZK6", "Z9ZZK4-S-1-phospho", "enzyme->site", 1, 3.0, "curated", "omnipath", "example-1", "PMID:0000001",
         "CC BY 4.0"),
        ("Z9ZZK6", "P10001-S-5-phospho", "enzyme->site", 1, 1.0, "predicted", "omnipath", "example-1", None,
         "CC BY 4.0"),
        ("Z9ZZK6", "Z9ZZS1-S-10-phospho", "enzyme->site", -1, 2.0, "high-throughput", "omnipath", "example-1",
         "PMID:0000002", "CC BY 4.0"),
        ("T10001", "P10001", "tf->gene", 1, 1.0, "curated", "omnipath", "example-1", "PMID:0000003", "CC BY 4.0"),
        ("P10001-S-5-phospho", "Z9ZZK4-S-1-phospho", "ptm<->ptm", 0, None, "co-evolution", "omnipath", "example-1",
         None, "CC BY 4.0"),
    ]
    t, i, b, f = pa.string(), pa.int64(), pa.bool_(), pa.float64()
    _parquet(folder / "nodes.parquet", nodes, pa.schema([("id", t), ("kind", t), ("uniprot", t), ("gene", t),
                                                         ("residue", t), ("position", i), ("ptm", t),
                                                         ("in_input", b)]))
    names = ("source_id", "target_id", "edge_type", "sign", "score", "evidence_class", "source_db", "db_version",
             "reference", "licence")
    _parquet(folder / "edges.parquet", [dict(zip(names, e, strict=True)) for e in edges],
             pa.schema([("source_id", t), ("target_id", t), ("edge_type", t), ("sign", i), ("score", f),
                        ("evidence_class", t), ("source_db", t), ("db_version", t), ("reference", t),
                        ("licence", t)]))
    source = {"title": "OmniPath (invented example rows)", "status": "on", "version": "example-1",
              "licence": "CC BY 4.0", "licence_url": "https://omnipathdb.org/info", "non_commercial": False,
              "redistribution": "no" if blocked else "per-resource", "no_redistribution": blocked, "files": [],
              "citation": "invented example data; cite nothing", "score_kind": "count", "score_range": [0, None]}
    manifest = {"format": "ptmweave-network/1", "ptmweave_version": "0.5.0", "created": "2026-01-01T00:00:00+00:00",
                "input": {"file": "entities.csv", "sha256": sha256(folder / "entities.csv"), "rows": 3},
                "sources": {"omnipath": source}, "filters": {"sources": ["omnipath"], "expand": "upstream:1"},
                "unmapped": [],
                "licences": {"licences": ["CC BY 4.0"], "non_commercial": False, "no_redistribution": blocked,
                             "notes": ["Invented example network for the atlas tests."]},
                "counts": {"nodes": len(nodes), "edges": len(edges)}}
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    return folder


LICENCES = {
    OPEN: (True, "CC-BY-4.0"), SECOND: (True, "CC0"), CLOSED: (False, "LicenseRef-invented-closed"),
    UNSTATED: (True, "CC0"),        # pktmodels would publish it; ChronosPTM's public export does not hold it
}


def registry(work: Path) -> Path:
    """A phoskintime-models registry (layout of v0.2.0) with four public runs; pktmodels.register.verify passes for
    the three whose licence records allow it."""
    from pktmodels import register as R

    root = work / "registry"
    (root / "licences").mkdir(parents=True)
    (root / "models").mkdir()
    for key, (redistribute, licence) in LICENCES.items():
        (root / "licences" / f"{key}.toml").write_text(
            f'# Invented licence record for the atlas tests. Not a real study.\ndoi = "10.0000/invented-atlas"\n'
            f'license = "{licence}"\nredistribute_data = {str(redistribute).lower()}\n'
            f'numeric_values_ok = {str(redistribute).lower()}\n'
            f'attribution = "Invented data for the atlas tests; no source article."\n')
    with __import__("zipfile").ZipFile(PKT_BUNDLE) as z:
        top = next(n for n in z.namelist() if n.endswith("manifest.json") and n.count("/") == 1)
        man = json.loads(z.read(top))
    runs = [("run-open-1", OPEN, "mechanism_a.toml", True), ("run-open-2", OPEN, "mechanism_b.toml", False),
            ("run-closed-1", CLOSED, "mechanism_a.toml", False), ("run-unstated-1", UNSTATED, "mechanism_a.toml",
                                                                  False)]
    for run_id, key, mechanism, companion in runs:
        dst = root / "models" / key / run_id
        dst.mkdir(parents=True)
        shutil.copyfile(PKT_BUNDLE, dst / PKT_BUNDLE.name)
        if companion:
            # a registry may keep a run's KinOpt and TFOpt bundles beside it: the gather leaves them out
            # (test_gather.py, test_gather_writes_no_companion_tables)
            shutil.copyfile(KINOPT_BUNDLE, dst / KINOPT_BUNDLE.name)
            shutil.copyfile(TFOPT_BUNDLE, dst / TFOPT_BUNDLE.name)
        (dst / "run_spec.toml").write_text(f'# invented run spec for the atlas tests\n[run]\nid = "{run_id}"\n'
                                           f'study_key = "{key}"\nmechanism = "{mechanism}"\n')
        (dst / mechanism).write_text(f"# invented mechanism {mechanism} for the atlas tests\n[model]\n"
                                     f'name = "{mechanism.removesuffix(".toml")}"\n')
        (dst / R.DATA_LICENCE).write_text(f"# Data licence: {run_id}\n\nInvented data for the atlas tests.\n")
        redistribute, licence = LICENCES[key]
        lic = {"doi": "10.0000/invented-atlas", "license": licence, "redistribute_data": redistribute,
               "numeric_values_ok": redistribute,
               "attribution": "Invented data for the atlas tests; no source article."}
        card = {
            "card_version": 4, "kind": "fitted", "study_key": key, "run_id": run_id,
            "registered_utc": "2026-01-01T00:00:00+00:00",
            "bundle": {"file": PKT_BUNDLE.name, "sha256": sha256(dst / PKT_BUNDLE.name),
                       "bundle_schema": man.get("bundle_schema"), "bundle_id": man.get("bundle_id"),
                       "model": man.get("model"), "warnings": [{"code": "synthetic", "message": "invented data"}]},
            "producer": man.get("producer"), "visibility": "public", "licence": lic,
            "data_changes": "none (invented)", "data_source": {"source": "chronosptm", "study_key": key},
            "fit_status": {"converged": True, "unconverged": False}, "labels": {}, "network": "no network",
            "study_files_sha256": man["study"]["files_sha256"], "removed_parameters": None,
            "data_ref": {"source": "chronosptm", "emulated": False, "doi": "10.0000/invented-atlas",
                         "records_sha256": "0" * 64, "n_records": 72, "api_version": "1.3", "time_unit": "minutes"},
            "prescribed_inputs": {},
            "mechanism": {"file": mechanism, "sha256": sha256(dst / mechanism), "delays": []},
            "run_spec_sha256": sha256(dst / "run_spec.toml"),
            "bundle_check": {"ok": True, "warnings": []},
            "data_licence": {"file": R.DATA_LICENCE, "sha256": sha256(dst / R.DATA_LICENCE)},
        }
        (dst / "RUN_CARD.json").write_text(json.dumps(card, indent=2, sort_keys=True) + "\n")
    R.update_index(root)
    return root


def forge_release(work: Path, name: str) -> Path:
    """A ChronosForge release record (provenance.yaml, run_manifest.json, checksums.sha256) in its v0.2.0a1 shape."""
    folder = work / "forge" / name
    (folder / "results").mkdir(parents=True)
    (folder / "results" / "summary.tsv").write_text("site\tvalue\nP10001-S-5-phospho\t1.0\n")
    digest = sha256(folder / "results" / "summary.tsv")
    prov = {
        "schema_version": "1.0", "project_id": "invented", "dataset_id": name, "analysis_id": "phospho",
        "pipeline_version": "0.2.0a1", "execution_timestamp": "2026-01-01T00:00:00Z", "operator": "someone",
        "scheduler_job_id": "none: no scheduler", "git_commit": "0" * 40, "status": "COMPLETE",
        "software": {"chronosforge": "0" * 40, "quant:nf-core/quantms": {"version": "1.0.0",
                                                                         "repository": "nf-core/quantms",
                                                                         "tag_commit": "1" * 40}},
        "command": "nextflow run nf-core/quantms -profile conda --input /home/someone/raw/samplesheet.tsv",
        "inputs": {"quant": {"/home/someone/raw/a.raw": "2" * 64}}, "output_directory": "/home/someone/out",
        "study": {"id": name, "file": f"{name}.toml", "accessions": {"pride": "PXD000000", "doi": "10.0000/invented"}},
        "steps": {"quant": {"engine": "nf-core/quantms", "versions": {"nf-core/quantms": "1.0.0"},
                            "commands": ["nextflow run nf-core/quantms -profile conda --input "
                                         "/home/someone/raw/samplesheet.tsv"],
                            "input_sha256": {"/home/someone/raw/a.raw": "2" * 64}, "profile": "conda",
                            "status": "COMPLETE", "started": "2026-01-01T00:00:00Z"}},
        "recorded_at": "2026-01-01T01:00:00Z",
    }

    def yaml(value, indent=0):              # chronos-forge's writer (record.py): JSON scalars are YAML
        pad = "  " * indent
        if isinstance(value, dict):
            return " {}\n" if not value else "\n" + "".join(f"{pad}{json.dumps(str(k))}:{yaml(v, indent + 1)}"
                                                          for k, v in value.items())
        if isinstance(value, list):
            return " []\n" if not value else "\n" + "".join(f"{pad}-{yaml(v, indent + 1)}" for v in value)
        return f" {json.dumps(value)}\n"

    (folder / "provenance.yaml").write_text("".join(f"{k}:{yaml(v, 1)}" for k, v in prov.items()))
    manifest = {"files": [{"path": "results/summary.tsv", "size_bytes": (folder / "results" / "summary.tsv").stat()
                           .st_size, "sha256": digest, "category": "results"}]}
    (folder / "run_manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    (folder / "checksums.sha256").write_text(f"{digest}  results/summary.tsv\n")
    return folder


def gallery_page(work: Path) -> Path:
    """A page in the shape of a ptmcurve figure page (an invented #data block), for the gallery's licence gate."""
    view = {"time_unit": "min", "value_label": "log2 fold change", "kernel": "matern52", "kernel_label": "Matérn 5/2",
            "mean_constant": False, "warp_offset": 1.0, "hyper": [1.2, 0.5, 0.01, 0.02, 0.0], "ell_unit": "log time",
            "profile": [], "panels": [{"id": "Z9ZZG1-S-2-phospho", "curves": {"control": [
                {"t": 0.0, "mean": 0.0, "sd": 0.1}, {"t": 30.0, "mean": 1.0, "sd": 0.1},
                {"t": 60.0, "mean": 0.5, "sd": 0.1}]}, "obs": {"control": [{"t": 0.0, "y": 0.0}, {"t": 30.0, "y": 1.1},
                                                                          {"t": 60.0, "y": 0.4}]},
                "series": {"control": {"u": [0.0, 3.43, 4.11], "y": [0.0, 1.1, 0.4], "v": [0.01, 0.01, 0.01],
                                       "b": [0, 0, 0], "e": [0, 0, 0]}}}]}
    page = work / "gallery" / "INVENTED1.html"
    page.parent.mkdir(parents=True)
    page.write_text('<!DOCTYPE html><html><body><script type="application/json" id="data">'
                    + json.dumps(view).replace("</", "<\\/") + "</script></body></html>\n")
    (work / "gallery" / "INVENTED1.licence.txt").write_text("Invented licence statement: CC0, for the atlas tests.\n")
    return page


def make(out: Path, snapshot: str = "atlas-2026-01-01") -> Path:
    """Everything above, and a gather configuration and sources file naming it. Returns the configuration."""
    work = out / "inputs"
    work.mkdir(parents=True)
    export_dir = database_and_export(work)
    bundle = ptmcurve_bundle(work)
    nets = [network(work, "network-open"), network(work, "network-blocked", blocked=True)]
    reg = registry(work)
    forge = [forge_release(work, "forge-open"), forge_release(work, "forge-closed")]
    page = gallery_page(work)
    licence_file = work / "gallery" / "INVENTED1.licence.txt"
    sources = (Path(__file__).resolve().parents[1] / "sources.toml").read_text().split("[[ptmcurve.gallery]]")[0]
    sources += (f'[[ptmcurve.gallery]]\nkey = "INVENTED1"\npath = "docs/gallery/INVENTED1.html"\n'
                f'sha256 = "{sha256(page)}"\n'
                f'licence = {{ license = "CC0", attribution = "Invented page for the atlas tests", '
                f'source_sha256 = "{sha256(licence_file)}" }}\n\n'
                f'[[ptmcurve.gallery]]\nkey = "INVENTED2"\npath = "docs/gallery/INVENTED1.html"\n'
                f'sha256 = "{sha256(page)}"\n\n'
                f'[[ptmcurve.gallery]]\nkey = "INVENTED3"\npath = "docs/gallery/INVENTED1.html"\n'
                f'sha256 = "{sha256(page)}"\nexclude = "an invented reason to leave it out"\n')
    rest = (Path(__file__).resolve().parents[1] / "sources.toml").read_text().split("[ptmweave]", 1)[1]
    (out / "sources.toml").write_text(sources + "\n[ptmweave]" + rest)
    (out / "non_public_names.json").write_text(json.dumps(list(NON_PUBLIC_NAMES)) + "\n")   # for the site's tests
    config = out / "gather.toml"
    config.write_text(f'''# invented inputs for the atlas tests (atlas/tests/invented.py)
snapshot = "{snapshot}"
invented = true
out = "snapshot"
sources = "{out / 'sources.toml'}"

[export]
path = "{export_dir}"
manifest_sha256 = "{sha256(export_dir / 'manifest.json')}"

[[ptmcurve]]
key = "{OPEN}-ptmcurve"
study_key = "{OPEN}"
path = "{bundle}"

[[ptmcurve_gallery]]
key = "INVENTED1"
path = "{page}"
licence_source = "{licence_file}"

[[ptmcurve_gallery]]
key = "INVENTED2"
path = "{page}"

[[ptmcurve_gallery]]
key = "INVENTED3"
path = "{page}"
licence_source = "{licence_file}"

[[network]]
key = "network-open"
path = "{nets[0]}"

[[network]]
key = "network-blocked"
path = "{nets[1]}"

[models]
root = "{reg}"

[[forge]]
key = "forge-open"
study_key = "{OPEN}"
path = "{forge[0]}"

[[forge]]
key = "forge-closed"
study_key = "{CLOSED}"
path = "{forge[1]}"
''')
    return config


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    print(make(Path(sys.argv[1]).resolve(), *sys.argv[2:]))
