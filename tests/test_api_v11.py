"""API 1.1: study identity, version and mode, the new study columns, conditions and errors, and the public mode that
honours the licence flag (C-21). All names and values are invented."""
import json

import pytest
from fastapi.testclient import TestClient

KEY = "Synthetic2026_demo"
CLOSED = "Synthetic2026_closed"
UNFLAGGED = "Synthetic2026_unflagged"
ABSENT = "Synthetic2026_none"


@pytest.fixture
def db():
    from backend.database import Base, SessionLocal, engine
    from backend.models import Condition, Observation, PTMTarget, Study, Timepoint

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as s:
        s.add_all([
            Study(id=1, name=f"{KEY}: invented", author_year=KEY, disease_doid="Unknown", condition="invented",
                  study_metadata=json.dumps({"license": "CC-BY-4.0", "doi": "10.0000/invented"}),
                  baseline_time=0.0, time_unit="hours", redistribute=True, impute=False),
            Study(id=2, name="Synthetic2026_closed: invented", author_year=CLOSED,
                  disease_doid="Unknown", redistribute=False),
            Study(id=3, name="Synthetic2026_unflagged", author_year=UNFLAGGED, disease_doid="Unknown"),
        ])
        s.add_all([Condition(id=1, study_id=1, condition_id="control"),
                   Condition(id=2, study_id=1, condition_id="treated", stimulus="invented stimulus",
                             perturbation="inhibit:GENEX@0.5", dose=0.5, description="invented")])
        s.add(PTMTarget(id=1, uniprot_id="SYN001", gene_name="GENEA", modification_type="Phosphorylation", residue="Y10"))
        s.add_all([Timepoint(id=i, study_id=sid, time_value=1.0, time_unit="hours") for i, sid in ((1, 1), (2, 2), (3, 3))])
        s.add_all([
            Observation(ptm_target_id=1, timepoint_id=1, log2fc=1.0, is_imputed=False, condition_ref=1,
                        error=2.5, error_type="SD", n=3),
            Observation(ptm_target_id=1, timepoint_id=1, log2fc=2.0, is_imputed=False, condition_ref=2),
            Observation(ptm_target_id=1, timepoint_id=2, log2fc=3.0, is_imputed=False),
            Observation(ptm_target_id=1, timepoint_id=3, log2fc=4.0, is_imputed=False),
        ])
        s.commit()


@pytest.fixture
def client(db, monkeypatch):
    from backend.main import app
    monkeypatch.delenv("CHRONOSPTM_MODE", raising=False)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def public(client, monkeypatch):
    monkeypatch.setenv("CHRONOSPTM_MODE", "public")
    return client


def test_health_reports_version_and_mode(client, monkeypatch):
    assert client.get("/health").json() == {"status": "ok", "api_version": "1.3", "mode": "local"}
    monkeypatch.setenv("CHRONOSPTM_MODE", "public")
    assert client.get("/health").json()["mode"] == "public"


def test_unknown_mode_is_refused(client, monkeypatch):
    monkeypatch.setenv("CHRONOSPTM_MODE", "open")
    assert client.get("/health").status_code == 500


def test_study_gains_its_own_columns_and_conditions(client):
    [study] = client.get("/api/v1/studies", params={"key": KEY}).json()
    assert {k: study[k] for k in ("key", "baseline_time", "time_unit", "impute", "redistribute")} == {
        "key": KEY, "baseline_time": 0.0, "time_unit": "hours", "impute": False, "redistribute": True}
    assert study["conditions"] == [
        {"condition_id": "control", "stimulus": None, "perturbation": None, "dose": None, "description": None},
        {"condition_id": "treated", "stimulus": "invented stimulus", "perturbation": "inhibit:GENEX@0.5", "dose": 0.5,
         "description": "invented"}]
    # the fields the kit relies on are unchanged
    assert {k: study[k] for k in ("id", "name", "disease_doid", "condition")} == {
        "id": 1, "name": f"{KEY}: invented", "disease_doid": "Unknown", "condition": "invented"}
    assert set(study["metadata"]) == {"license", "doi", "source", "baseline_time", "units"}


def test_a_study_without_the_new_values_reads_as_null(client):
    study = client.get("/api/v1/studies", params={"key": UNFLAGGED}).json()[0]
    assert [study[k] for k in ("baseline_time", "time_unit", "impute", "redistribute")] == [None] * 4
    assert study["conditions"] == []


def test_visualize_names_study_condition_and_errors(client):
    rows = client.get("/api/v1/visualize", params={"study_id": 1}).json()
    old = {"protein_ptm", "uniprot_id", "gene_name", "modification_type", "residue", "time_value", "time_unit",
           "log2fc", "is_imputed"}
    new = {"study_id", "study_key", "baseline_time", "condition_id", "error", "error_type", "n"}
    added_later = {"aggregate", "n_replicates", "site_id", "id_status", "entity_kind", "accession", "position", "ptm", "value_type", "replicate"}
    assert all(set(r) == old | new | added_later for r in rows)
    assert [(r["condition_id"], r["log2fc"], r["error"], r["error_type"], r["n"]) for r in
            sorted(rows, key=lambda r: r["condition_id"])] == [("control", 1.0, 2.5, "SD", 3),
                                                                ("treated", 2.0, None, None, None)]
    assert {(r["study_id"], r["study_key"], r["baseline_time"]) for r in rows} == {(1, KEY, 0.0)}


def test_visualize_by_key(client):
    assert {r["study_id"] for r in client.get("/api/v1/visualize", params={"key": KEY}).json()} == {1}
    assert client.get("/api/v1/visualize", params={"key": KEY, "study_id": 1}).status_code == 200


@pytest.mark.parametrize("params, status", [
    ({}, 422), ({"key": KEY, "study_id": 2}, 422), ({"key": ABSENT}, 404)])
def test_visualize_needs_exactly_one_study(client, params, status):
    assert client.get("/api/v1/visualize", params=params).status_code == status


def test_a_key_shared_by_two_studies_is_ambiguous(client):
    from backend.database import SessionLocal
    from backend.models import Study
    with SessionLocal() as s:
        s.add(Study(id=9, name=f"{KEY}: second", author_year=KEY, disease_doid="Unknown"))
        s.commit()
    assert client.get("/api/v1/visualize", params={"key": KEY}).status_code == 409


def test_export_keeps_conditions_apart(client):
    assert client.get("/api/v1/export", params={"study_id": 1}).text.splitlines() == [
        "protein_ptm,condition_id,1.0", "GENEA_Y10,control,1.0", "GENEA_Y10,treated,2.0"]
    assert client.get("/api/v1/export", params={"study_id": 2}).text.splitlines() == ["protein_ptm,1.0", "GENEA_Y10,3.0"]


@pytest.mark.parametrize("path", ["/api/v1/visualize", "/api/v1/export"])
def test_local_mode_serves_every_study(client, path):
    assert [client.get(path, params={"study_id": i}).status_code for i in (1, 2, 3)] == [200, 200, 200]


@pytest.mark.parametrize("path", ["/api/v1/visualize", "/api/v1/export"])
def test_public_mode_serves_values_only_where_the_licence_allows(public, path):
    assert [public.get(path, params={"study_id": i}).status_code for i in (1, 2, 3)] == [200, 403, 403]
    assert public.get(path, params={"key": CLOSED}).status_code == 403


def test_public_mode_still_lists_studies(public):
    assert [s["id"] for s in public.get("/api/v1/studies").json()] == [1, 2, 3]
