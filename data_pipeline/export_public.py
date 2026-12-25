"""Write the public part of the database as Parquet: the input of the atlas (docs/atlas/building.md).

    python -m data_pipeline.export_public OUT [--row-group-size N]      (or: pixi run export-public OUT)

Only studies that the API's public mode serves are written, by the same check (``backend.records.publicly_servable``:
the study's ``redistribute`` flag is true). Each table is one Parquet file, sorted by its key, the measured values by
canonical id first, so that a reader looking up one site reads one or two row groups. Every measured value of every
replicate is written with its unit, value type, condition and time unit; imputed values never are (they are counted).
Missing values stay null. ``manifest.json`` names the schema, the API version, the row counts and the SHA-256 of each
file; ``SHA256SUMS`` is for ``sha256sum --check``. The same database, written with the same pyarrow, gives the same
bytes: nothing depends on the time or the order rows were stored in.

OUT must be new or empty, and should be outside the repository: the files hold study values.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import sys
from collections import Counter
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

FORMAT = "chronosptm-public-export/1"
ROW_GROUP_SIZE = 4096
LICENCE_RULE = ("a study is written only if the API's public mode serves it: backend.records.publicly_servable, "
                "true only where the study's redistribute flag is true; null (not stated) is no")
# provenance fields of studies.study_metadata, written as text (a value that is not text is written as compact JSON)
PROVENANCE_TEXT = ("doi", "citation", "license", "source", "units", "readout", "data_origin", "baseline_note")


def _schemas():
    import pyarrow as pa

    text, real, flag, whole = pa.string(), pa.float64(), pa.bool_(), pa.int64()
    return {
        "studies": (pa.schema([
            ("study_key", text), ("name", text), ("disease_doid", text), ("condition", text),
            ("doi", text), ("citation", text), ("license", text), ("redistribute", flag), ("source", text),
            ("units", text),
            ("readout", text), ("data_origin", text), ("digitization_uncertainty_abs", real), ("baseline_note", text),
            ("time_unit", text), ("baseline_time", real), ("value_type", text), ("input_value_type", text),
            ("value_type_declared", flag), ("time_unit_declared", flag), ("replicates_kept", flag), ("impute", flag),
            ("stored_by_api", text), ("layers", pa.list_(text)), ("n_entities", whole), ("n_measurements", whole),
            ("imputed_left_out", whole),
        ]), ["study_key"]),
        "conditions": (pa.schema([
            ("study_key", text), ("condition_id", text), ("stimulus", text), ("perturbation", text), ("dose", real),
            ("description", text),
        ]), ["study_key", "condition_id"]),
        "entities": (pa.schema([
            ("entity_id", text), ("canonical", flag), ("entity_kind", text), ("protein", text), ("gene", text),
            ("residue", text), ("position", whole), ("ptm", text), ("uniprot_id", text), ("modification_type", text),
            ("id_status", text), ("id_reason", text), ("ptmweave_version", text),
        ]), ["entity_id", "entity_kind", "uniprot_id", "gene", "modification_type", "residue"]),
        "measurements": (pa.schema([
            ("entity_id", text), ("entity_kind", text), ("study_key", text), ("condition", text), ("replicate", text),
            ("time", real), ("time_unit", text), ("value", real), ("value_type", text), ("baseline_time", real),
            ("baseline_method", text), ("sigma", real), ("sigma_reason", text), ("error", real), ("error_type", text),
            ("n", whole), ("uniprot_id", text), ("gene", text),
        ]), ["entity_id", "entity_kind", "study_key", "condition", "replicate", "time"]),
    }


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _text(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _real(value: Any, what: str) -> Optional[float]:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{what} is {value!r}, not a number: the export does not guess what it means")
    value = float(value)
    return None if math.isnan(value) else value


def _key(row: Dict[str, Any], columns: List[str]):
    """Sort key: null before any value, then the value; never the order rows were stored in."""
    return tuple((row[c] is not None, row[c] if row[c] is not None else "") for c in columns)


def _provenance(study) -> Dict[str, Any]:
    try:
        stored = json.loads(study.study_metadata or "{}", parse_constant=lambda _: None)
    except ValueError:
        stored = {}
    return stored if isinstance(stored, dict) else {}


def collect(db) -> Dict[str, Any]:
    """The rows of every table and what was left out, from an open session."""
    from sqlalchemy import select

    from backend import models
    from backend.records import _export_id, _rows, _sigmas, entity_parts, publicly_servable, served_value_type, \
        _unit_of

    tables: Dict[str, List[Dict[str, Any]]] = {name: [] for name in ("studies", "conditions", "entities",
                                                                      "measurements")}
    left_out: Counter = Counter()
    entities: Dict[tuple, Dict[str, Any]] = {}
    for study in db.execute(select(models.Study).order_by(models.Study.id)).scalars():
        if not publicly_servable(study):
            left_out["the licence flag does not allow serving the values (redistribute is not true)"] += 1
            continue
        if not study.author_year:
            left_out["no study key: nothing could link to it"] += 1
            continue
        key = study.author_year
        measured, imputed = _rows(db, study, "all")
        _sigmas(measured, study)
        unit = study.time_unit or _unit_of(db, study)
        value_type = served_value_type(study)
        meta = _provenance(study)
        targets = {}
        for r in measured:
            target, m = r["target"], r["m"]
            entity_id = _export_id(target)
            targets[target.id] = target
            tables["measurements"].append({
                "entity_id": entity_id, "entity_kind": target.entity_kind, "study_key": key, "condition": r["condition"],
                "replicate": r["replicate"],
                "time": float(r["time"]), "time_unit": unit, "value": float(r["value"]), "value_type": value_type,
                "baseline_time": study.baseline_time,
                "baseline_method": m.baseline_method if m is not None else None,
                "sigma": r.get("sigma"), "sigma_reason": r.get("sigma_reason"),
                "error": m.error if m is not None else None, "error_type": m.error_type if m is not None else None,
                "n": m.n if m is not None else None, "uniprot_id": target.uniprot_id, "gene": target.gene_name,
            })
        for target in targets.values():
            parts = entity_parts(target)
            row = {"entity_id": _export_id(target), "canonical": target.canonical_id is not None,
                   "entity_kind": target.entity_kind, "protein": parts["protein"], "gene": target.gene_name,
                   "residue": parts["residue"], "position": parts["position"], "ptm": target.ptm,
                   "uniprot_id": target.uniprot_id, "modification_type": target.modification_type or None,
                   "id_status": target.id_status, "id_reason": target.id_reason,
                   "ptmweave_version": target.ptmweave_version}
            entities[tuple(row[c] for c in ("entity_id", "entity_kind", "uniprot_id", "gene", "modification_type",
                                            "residue"))] = row
        for condition in study.conditions:
            tables["conditions"].append({"study_key": key, "condition_id": condition.condition_id,
                                         "stimulus": condition.stimulus, "perturbation": condition.perturbation,
                                         "dose": condition.dose, "description": condition.description})
        tables["studies"].append({
            "study_key": key, "name": study.name, "disease_doid": study.disease_doid, "condition": study.condition,
            **{field: _text(meta.get(field)) for field in PROVENANCE_TEXT},
            "redistribute": study.redistribute,
            "digitization_uncertainty_abs": _real(meta.get("digitization_uncertainty_abs"),
                                                  f"digitization_uncertainty_abs of {key}"),
            "time_unit": unit, "baseline_time": study.baseline_time, "value_type": value_type,
            "input_value_type": study.input_value_type, "value_type_declared": study.value_type_declared,
            "time_unit_declared": study.time_unit_declared, "replicates_kept": study.replicates_kept,
            "impute": study.impute, "stored_by_api": study.stored_by_api,
            "layers": sorted({t.entity_kind for t in targets.values()}),
            "n_entities": len({_export_id(t) for t in targets.values()}), "n_measurements": len(measured),
            "imputed_left_out": len(imputed),
        })
    tables["entities"] = list(entities.values())
    return {"tables": tables, "left_out": dict(sorted(left_out.items()))}


def write(collected: Dict[str, Any], out: Path, row_group_size: int = ROW_GROUP_SIZE,
          revision: Optional[str] = None, database: Optional[str] = None) -> Dict[str, Any]:
    """Write the tables, ``manifest.json`` and ``SHA256SUMS`` into ``out`` (new or empty); it appears only when
    complete. Returns the manifest."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    from backend.version import API_VERSION

    if row_group_size < 1:
        raise ValueError("row_group_size must be at least 1")
    out = Path(out).expanduser()
    if out.exists() and any(out.iterdir()):
        raise FileExistsError(f"{out} is not empty; give a new folder")
    partial = out.with_name(f".{out.name}.partial")
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir(parents=True)
    entries = []
    for name, (schema, order) in _schemas().items():
        rows = sorted(collected["tables"][name], key=lambda r: _key(r, order))
        table = pa.Table.from_pylist(rows, schema=schema)       # no pandas metadata: the bytes depend on the rows only
        path = partial / f"{name}.parquet"
        pq.write_table(table, path, row_group_size=row_group_size, compression="zstd", compression_level=9,
                       use_dictionary=True, write_statistics=True, data_page_version="1.0")
        meta = pq.ParquetFile(path).metadata
        entries.append({"table": name, "file": path.name, "rows": table.num_rows, "row_groups": meta.num_row_groups,
                        "sorted_by": order, "sha256": _sha256(path),
                        "columns": [{"name": f.name, "type": str(f.type)} for f in schema]})
    try:
        chronosptm = version("chronosptm")
    except PackageNotFoundError:
        chronosptm = None
    manifest = {
        "format": FORMAT, "api_version": API_VERSION, "alembic_revision": revision, "database": database,
        "licence_rule": LICENCE_RULE, "studies_left_out": collected["left_out"],
        "imputed_values": "never written; counted per study in studies.imputed_left_out",
        "missing_values": "null; never zero, never filled",
        "row_group_size": row_group_size, "compression": "zstd level 9",
        "written_with": {"chronosptm": chronosptm, "pyarrow": pa.__version__},
        "tables": entries,
    }
    (partial / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    files = [e["file"] for e in entries] + ["manifest.json"]
    (partial / "SHA256SUMS").write_text("".join(f"{_sha256(partial / f)}  {f}\n" for f in files))
    if out.exists():
        out.rmdir()
    os.replace(partial, out)
    return manifest


def export(out: Path, row_group_size: int = ROW_GROUP_SIZE) -> Dict[str, Any]:
    """Export the database of ``DATABASE_URL`` (else data/chronosptm.db) into ``out``."""
    from backend.backup import current_revision
    from backend.database import SessionLocal, engine

    with SessionLocal() as db:
        collected = collect(db)
    return write(collected, out, row_group_size, current_revision(engine), engine.dialect.name)


def main(argv: Optional[Iterable[str]] = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m data_pipeline.export_public", description=__doc__.split("\n")[0])
    parser.add_argument("out", type=Path, help="a new or empty folder, outside the repository")
    parser.add_argument("--row-group-size", type=int, default=ROW_GROUP_SIZE,
                        help=f"rows per Parquet row group (default {ROW_GROUP_SIZE})")
    args = parser.parse_args(list(argv) if argv is not None else None)
    from backend.cli import require_migrated
    from backend.settings import database_url

    url = database_url()
    os.environ["DATABASE_URL"] = url
    require_migrated(url)
    try:
        manifest = export(args.out, args.row_group_size)
    except (ValueError, FileExistsError) as error:
        raise SystemExit(f"error: {error}") from None
    counts = ", ".join(f"{t['table']} {t['rows']}" for t in manifest["tables"])
    left = sum(manifest["studies_left_out"].values())
    print(f"written {args.out}: {counts}; {left} studies left out", file=sys.stderr)


if __name__ == "__main__":
    main()
