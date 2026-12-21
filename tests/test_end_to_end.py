"""Study pack -> ETLProcessor.process_file -> API, on SQLite. All values are synthetic (invented for this test)."""
import json

import pytest
from fastapi.testclient import TestClient

METADATA = {
    "study_name": "Synthetic time course",
    "disease_doid": "DOID:0000000",
    "condition": "synthetic",
    "column_mapping": {"t0_r1": 0.0, "t0_r2": 0.0, "t1": 1.0, "t2": 2.0, "t4": 4.0},
}
# GENEA: baseline = median(1, 3) = 2. GENEB: baseline = 4, and the 2 h value is missing.
DATA = """UniProt,Gene,PTM,t0_r1,t0_r2,t1,t2,t4
SYN001,GENEA,pS10,1,3,4,8,1
SYN002,GENEB,Acetyl (K) K20,4,4,8,,32
"""


@pytest.fixture
def client(tmp_path):
    from backend.database import Base, SessionLocal, engine
    from backend.main import app
    from backend.models import Study
    from data_pipeline.etl_processor import ETLProcessor

    pack = tmp_path / "Synthetic2026"
    pack.mkdir()
    (pack / "metadata.json").write_text(json.dumps(METADATA))
    (pack / "data.csv").write_text(DATA)

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    meta = json.loads((pack / "metadata.json").read_text())
    with SessionLocal() as session:
        study = Study(name=meta["study_name"], author_year=pack.name,
                      disease_doid=meta["disease_doid"], condition=meta["condition"])
        session.add(study)
        session.commit()
        ETLProcessor(meta["column_mapping"], "hours").process_file(
            path=str(pack / "data.csv"), study_id=study.id, disease_doid=study.disease_doid,
            condition=study.condition, session=session,
        )
        study_id = study.id
    with TestClient(app) as test_client:
        test_client.study_id = study_id
        yield test_client


def test_visualize_returns_the_ingested_series(client):
    response = client.get("/api/v1/visualize", params={"study_id": client.study_id})
    assert response.status_code == 200
    rows = response.json()
    got = {(r["protein_ptm"], r["time_value"]): (r["log2fc"], r["is_imputed"]) for r in rows}
    assert len(rows) == 6
    assert got == {
        ("GENEA_S10", 1.0): (1.0, False), ("GENEA_S10", 2.0): (2.0, False), ("GENEA_S10", 4.0): (-1.0, False),
        ("GENEB_K20", 1.0): (1.0, False), ("GENEB_K20", 2.0): (2.0, True), ("GENEB_K20", 4.0): (3.0, False),
    }
    gene_b = next(r for r in rows if r["gene_name"] == "GENEB")
    assert (gene_b["uniprot_id"], gene_b["modification_type"], gene_b["residue"], gene_b["time_unit"]) == (
        "SYN002", "Acetylation", "K20", "hours")


def test_export_returns_the_wide_matrix(client):
    response = client.get("/api/v1/export", params={"study_id": client.study_id})
    assert response.status_code == 200
    # GENEB's 2 h value was imputed: it is left empty unless asked for
    assert response.text.splitlines() == [
        "protein_ptm,1.0,2.0,4.0",
        "GENEA_S10,1.0,2.0,-1.0",
        "GENEB_K20,1.0,,3.0",
    ]
    filled = client.get("/api/v1/export", params={"study_id": client.study_id, "include_imputed": True})
    assert filled.text.splitlines()[2] == "GENEB_K20,1.0,2.0,3.0"
