"""The drop-folder ingest, on SQLite with synthetic study packs."""
import json

import pytest

METADATA = {
    "study_name": "Synthetic time course",
    "disease_doid": "DOID:0000000",
    "condition": "synthetic",
    "column_mapping": {"t0": 0.0, "t1": 1.0},
}


@pytest.fixture
def pack(tmp_path, monkeypatch):
    from backend.database import Base, engine

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    monkeypatch.setenv("CHRONOSPTM_ASSETS", str(tmp_path))
    folder = tmp_path / "Synthetic2026"
    folder.mkdir()
    (folder / "metadata.json").write_text(json.dumps(METADATA))
    return folder


def stored():
    from backend.database import SessionLocal
    from backend.models import Observation, Study

    with SessionLocal() as session:
        return ([s.author_year for s in session.query(Study)], [o.log2fc for o in session.query(Observation)])


def test_failed_ingest_stores_nothing_and_can_be_retried(pack):
    from data_pipeline.ingest import process_all_folders

    (pack / "data.csv").write_text("Gene,PTM,t0,t1\nGENEA,pS10,1,2\n")  # no UniProt column: the ETL raises
    process_all_folders()
    assert stored() == ([], [])

    (pack / "data.csv").write_text("UniProt,Gene,PTM,t0,t1\nSYN001,GENEA,pS10,1,2\n")
    process_all_folders()
    assert stored() == (["Synthetic2026"], [1.0])


def test_ingested_study_is_not_ingested_twice(pack):
    from data_pipeline.ingest import process_all_folders

    (pack / "data.csv").write_text("UniProt,Gene,PTM,t0,t1\nSYN001,GENEA,pS10,1,2\n")
    process_all_folders()
    process_all_folders()
    assert stored() == (["Synthetic2026"], [1.0])


# A pack in the layout `pkt-models pack` writes: one series, one column per time, provenance in metadata.json, the
# original values in curation/. Python's json module writes missing uncertainties as NaN, which is not valid JSON.
SERIES_METADATA = """{
  "study_name": "Synthetic2026: invented series",
  "disease_doid": "Unknown",
  "condition": "invented series",
  "column_mapping": {"signal_0h": 0.0, "signal_0.5h": 0.5, "signal_1h": 1.0, "signal_2h": 2.0},
  "doi": "10.0000/synthetic",
  "author_year": "Synthetic2026",
  "baseline_time": 0.0,
  "time_unit": "hours",
  "units": "a.u.",
  "data_origin": "synthetic",
  "digitization_uncertainty_abs": [NaN, 1.5, NaN, NaN],
  "source": {"figure": "Fig. 0", "panel": "A", "series_label": "invented series"},
  "license": "CC0",
  "redistribute": false
}"""
SERIES = "UniProt,Gene,PTM,signal_0h,signal_0.5h,signal_1h,signal_2h\nSYN001,GENEA,pY10,50,400,100,25\n"


@pytest.fixture
def series_pack(pack):
    (pack / "metadata.json").write_text(SERIES_METADATA)
    (pack / "data.csv").write_text(SERIES)
    (pack / "curation").mkdir()
    (pack / "curation" / "source_long.csv").write_text("time_h,value\n0,50\n0.5,400\n1,100\n2,25\n")
    return pack


def studies():
    from backend.database import SessionLocal
    from backend.models import Study

    with SessionLocal() as session:
        return [(s.id, s.author_year, s.study_metadata) for s in session.query(Study)]


def not_json(constant):
    raise ValueError(f"{constant} is not valid JSON")


def test_licence_and_source_are_stored_with_the_study(series_pack):
    from data_pipeline.ingest import process_all_folders

    process_all_folders()
    [(_, author_year, stored_metadata)] = studies()
    assert author_year == "Synthetic2026"
    assert stored_metadata is not None
    metadata = json.loads(stored_metadata, parse_constant=not_json)
    assert metadata["license"] == "CC0"
    assert metadata["source"] == {"figure": "Fig. 0", "panel": "A", "series_label": "invented series"}
    assert (metadata["doi"], metadata["baseline_time"], metadata["time_unit"]) == ("10.0000/synthetic", 0.0, "hours")
    assert metadata["digitization_uncertainty_abs"] == [None, 1.5, None, None]


def test_metadata_without_provenance_stores_none(pack):
    from data_pipeline.ingest import process_all_folders

    (pack / "data.csv").write_text("UniProt,Gene,PTM,t0,t1\nSYN001,GENEA,pS10,1,2\n")
    process_all_folders()
    assert [m for _, _, m in studies()] == [None]


def test_api_returns_the_fold_changes_of_the_pack_after_a_failed_first_try(series_pack):
    from fastapi.testclient import TestClient

    from backend.main import app
    from data_pipeline.ingest import process_all_folders

    (series_pack / "data.csv").write_text(SERIES.replace("UniProt", "Accession"))
    process_all_folders()
    assert studies() == []

    (series_pack / "data.csv").write_text(SERIES)
    process_all_folders()
    [(study_id, _, _)] = studies()
    client = TestClient(app)
    rows = client.get("/api/v1/visualize", params={"study_id": study_id}).json()
    fold_changes = {r["time_value"]: 2 ** r["log2fc"] for r in rows}
    assert fold_changes == pytest.approx({0.5: 8.0, 1.0: 2.0, 2.0: 0.5}, rel=1e-12)  # value / 50
    assert {(r["protein_ptm"], r["time_unit"], r["is_imputed"]) for r in rows} == {("GENEA_Y10", "hours", False)}
    header, row = client.get("/api/v1/export", params={"study_id": study_id}).text.splitlines()
    assert header == "protein_ptm,0.5,1.0,2.0"
    name, *log2fc = row.split(",")
    assert name == "GENEA_Y10"
    assert [float(v) for v in log2fc] == pytest.approx([3.0, 1.0, -1.0], rel=1e-12)
