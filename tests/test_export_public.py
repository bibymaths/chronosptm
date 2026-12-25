"""The public export (data_pipeline.export_public): the atlas's input. Every accession-like id, gene and value here is
invented."""
import hashlib
import json

import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient

from test_contracts import A, B, BASE, HEAD, REPLICATE_DATA, REPLICATES, TABLE

OPEN, CLOSED, UNSTATED = "Synthetic2026_open", "Synthetic2026_closed", "Synthetic2026_unstated"


@pytest.fixture
def ingest(tmp_path, monkeypatch):
    from backend.database import Base, engine
    from data_pipeline import ingest as module

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    packs = tmp_path / "packs"
    packs.mkdir()
    monkeypatch.setenv("CHRONOSPTM_ASSETS", str(packs))
    (tmp_path / "mapping.tsv").write_text(TABLE)
    monkeypatch.setenv("PTMWEAVE_MAPPING", str(tmp_path / "mapping.tsv"))

    def run(data, key=OPEN, drop=(), **meta):
        folder = packs / key
        folder.mkdir()
        merged = {k: v for k, v in (BASE | {"study_name": f"{key}: invented"} | meta).items() if k not in drop}
        (folder / "metadata.json").write_text(json.dumps(merged))
        (folder / "data.csv").write_text(data)
        module.process_all_folders()
    return run


def export(tmp_path, name="out", **kwargs):
    from data_pipeline.export_public import export as run

    out = tmp_path / name
    return out, run(out, **kwargs)


def table(out, name):
    return pq.read_table(out / f"{name}.parquet").to_pylist()


def three_studies(ingest):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", key=OPEN)
    ingest(HEAD + f"{B},GENEB,pS10,10,20,40\n", key=CLOSED, redistribute=False)
    ingest(HEAD + f"{B},GENEB,pT5,10,20,40\n", key=UNSTATED, drop=("redistribute",))


def test_only_studies_the_public_mode_serves_are_written(ingest, tmp_path):
    three_studies(ingest)
    out, manifest = export(tmp_path)
    assert [s["study_key"] for s in table(out, "studies")] == [OPEN]
    assert {m["study_key"] for m in table(out, "measurements")} == {OPEN}
    assert {e["gene"] for e in table(out, "entities")} == {"GENEA"}
    assert manifest["studies_left_out"] == {
        "the licence flag does not allow serving the values (redistribute is not true)": 2}
    text = "".join(p.read_bytes().decode("latin-1") for p in out.iterdir())
    assert CLOSED not in text and UNSTATED not in text and "GENEB" not in text


def test_the_export_and_the_api_in_public_mode_agree_on_every_study(ingest, tmp_path, monkeypatch):
    from backend.main import app

    three_studies(ingest)
    out, _ = export(tmp_path)
    written = {s["study_key"] for s in table(out, "studies")}
    monkeypatch.setenv("CHRONOSPTM_MODE", "public")
    with TestClient(app) as client:
        for key in (OPEN, CLOSED, UNSTATED):
            served = client.get("/api/v1/records", params={"key": key}).status_code == 200
            assert served == (key in written), key


def test_every_replicate_is_written_with_its_unit_type_and_baseline(ingest, tmp_path):
    ingest(REPLICATE_DATA, **REPLICATES)
    out, _ = export(tmp_path)
    rows = {(m["replicate"], m["time"]): m for m in table(out, "measurements")}
    assert set(rows) == {("r1", 0.0), ("r2", 0.0), ("r1", 1.0), ("r2", 1.0)}
    assert {(m["time_unit"], m["value_type"], m["baseline_time"], m["baseline_method"]) for m in rows.values()} == {
        ("hours", "log2_fc", 0.0, "paired")}
    assert round(rows[("r2", 1.0)]["value"], 12) == 2.0
    [study] = table(out, "studies")
    assert (study["license"], study["doi"], study["units"], study["redistribute"]) == (
        BASE["license"], BASE["doi"], BASE["units"], True)
    assert study["n_measurements"] == 4 and study["replicates_kept"] is True


def test_imputed_values_are_never_written_and_missing_stays_null(ingest, tmp_path):
    ingest(HEAD + f"{A},GENEA,pS10,10,,40\n")
    out, _ = export(tmp_path)
    assert [m["time"] for m in table(out, "measurements")] == [0.0, 2.0]
    [study] = table(out, "studies")
    assert study["imputed_left_out"] == 1
    assert all(m["sigma"] is None and m["error"] is None for m in table(out, "measurements"))


def test_conditions_and_canonical_ids_are_written(ingest, tmp_path):
    conditions = [{"condition_id": "ctrl", "stimulus": "invented"}, {"condition_id": "drug", "dose": 0.5}]
    ingest("UniProt,Gene,PTM,Condition,t0,t1,t2\n" f"{A},GENEA,pS10,ctrl,10,20,40\n{A},GENEA,pS10,drug,10,5,5\n"
           "SYN001,GENEX,pS10,ctrl,10,20,40\n", conditions=conditions)
    out, _ = export(tmp_path)
    assert [(c["condition_id"], c["stimulus"], c["dose"]) for c in table(out, "conditions")] == [
        ("ctrl", "invented", None), ("drug", None, 0.5)]
    entities = {e["entity_id"]: e for e in table(out, "entities")}
    site = entities[f"{A}-S-10-phospho"]
    assert (site["canonical"], site["protein"], site["residue"], site["position"], site["id_status"]) == (
        True, A, "S", 10, "ok")
    [unmapped] = [e for e in entities.values() if not e["canonical"]]
    assert unmapped["entity_id"].startswith("unmapped:") and unmapped["id_reason"]
    assert {m["condition"] for m in table(out, "measurements")} == {"ctrl", "drug"}


def test_tables_are_sorted_by_id_in_small_row_groups(ingest, tmp_path):
    rows = "".join(f"{A},GENEA,{ptm},10,20,40\n" for ptm in ("pS10", "pT5", "acK20"))
    ingest(HEAD + rows + f"{B},GENEB,pS10,10,20,40\n{B},GENEB,pT5,10,20,40\n")
    out, manifest = export(tmp_path, row_group_size=3)
    ids = [m["entity_id"] for m in table(out, "measurements")]
    assert ids == sorted(ids)
    meta = pq.ParquetFile(out / "measurements.parquet").metadata
    assert meta.num_row_groups == 5                     # 15 measured values (baselines included), three per group
    bounds = [(meta.row_group(g).column(0).statistics.min, meta.row_group(g).column(0).statistics.max)
              for g in range(meta.num_row_groups)]
    assert all(lo <= hi for lo, hi in bounds) and all(a[1] <= b[0] for a, b in zip(bounds, bounds[1:]))
    entry = {t["table"]: t for t in manifest["tables"]}["measurements"]
    assert (entry["rows"], entry["row_groups"], entry["sorted_by"][0]) == (15, 5, "entity_id")


def test_the_same_database_gives_the_same_bytes(ingest, tmp_path):
    ingest(REPLICATE_DATA, **REPLICATES)
    first, _ = export(tmp_path, "first")
    second, _ = export(tmp_path, "second")
    names = sorted(p.name for p in first.iterdir())
    assert names == ["SHA256SUMS", "conditions.parquet", "entities.parquet", "manifest.json", "measurements.parquet",
                     "studies.parquet"]
    assert all((first / n).read_bytes() == (second / n).read_bytes() for n in names)


def test_the_manifest_names_schema_versions_and_checksums(ingest, tmp_path):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    out, manifest = export(tmp_path)
    from backend.version import API_VERSION

    assert (manifest["format"], manifest["api_version"]) == ("chronosptm-public-export/1", API_VERSION)
    for entry in manifest["tables"]:
        path = out / entry["file"]
        assert hashlib.sha256(path.read_bytes()).hexdigest() == entry["sha256"]
        assert pq.ParquetFile(path).metadata.num_rows == entry["rows"]
        assert [c["name"] for c in entry["columns"]] == pq.read_schema(path).names
    sums = dict(line.split("  ")[::-1] for line in (out / "SHA256SUMS").read_text().splitlines())
    assert all(hashlib.sha256((out / f).read_bytes()).hexdigest() == h for f, h in sums.items())
    assert json.loads((out / "manifest.json").read_text()) == manifest


def test_a_folder_that_is_not_empty_is_refused(ingest, tmp_path):
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "keep.txt").write_text("x")
    with pytest.raises(FileExistsError):
        export(tmp_path)
    assert (tmp_path / "out" / "keep.txt").read_text() == "x"


def test_the_command_writes_the_export(ingest, tmp_path, capsys, monkeypatch):
    from data_pipeline.export_public import main

    monkeypatch.setattr("backend.cli.require_migrated", lambda url: None)   # the test database has no Alembic stamp
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n")
    main([str(tmp_path / "cmd"), "--row-group-size", "2"])
    assert "studies 1" in capsys.readouterr().err
    assert (tmp_path / "cmd" / "manifest.json").is_file()


def test_a_protein_and_its_transcript_share_an_id_but_not_a_kind(ingest, tmp_path):
    ingest("UniProt,Gene,PTM,Entity,t0,t1,t2\n" f"{A},GENEA,,protein,10,20,40\n{A},GENEA,,transcript,10,5,5\n")
    out, _ = export(tmp_path)
    kinds = {(e["entity_id"], e["entity_kind"]) for e in table(out, "entities")}
    assert kinds == {(A, "protein"), (A, "transcript")}
    by_kind = {(m["entity_kind"], m["time"]): m["value"] for m in table(out, "measurements")}
    assert round(by_kind[("protein", 2.0)], 12) == 2.0 and round(by_kind[("transcript", 2.0)], 12) == -1.0


def test_a_citation_is_exported_as_given_and_the_api_is_unchanged(ingest, tmp_path, monkeypatch):
    reference = "Invented, A. & Made-up, B. (2026). An invented article. J. Invented 1, 1."
    ingest(HEAD + f"{A},GENEA,pS10,10,20,40\n", key=OPEN, citation=reference)
    ingest(HEAD + f"{B},GENEB,pS10,10,20,40\n", key="Synthetic2026_nocitation")
    out, _ = export(tmp_path)
    assert {s["study_key"]: s["citation"] for s in table(out, "studies")} == {
        OPEN: reference, "Synthetic2026_nocitation": None}
    from backend.main import app

    study = TestClient(app).get("/api/v1/studies", params={"key": OPEN}).json()
    study = study[0] if isinstance(study, list) else study
    assert "citation" not in study.get("metadata", {})


def test_a_citation_that_is_not_text_is_refused(ingest):
    from data_pipeline.ingest import study_options

    meta = {"column_mapping": {"t0": 0.0}, "citation": ["not", "text"]}
    with pytest.raises(ValueError, match="citation"):
        study_options(meta)
