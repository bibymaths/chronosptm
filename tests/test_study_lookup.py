"""Study lookup by key, study metadata in the response, and /health, on SQLite. All names and values are invented."""
import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

KEY = "Synthetic2026_demo"
PROVENANCE = {
    "license": "CC-BY-4.0", "doi": "10.0000/invented", "baseline_time": 0.0, "units": "invented units",
    "source": {"figure": "Fig. 0", "panel": "Z", "series_label": "invented series"},
}


@pytest.fixture
def client():
    from backend.database import Base, SessionLocal, engine
    from backend.main import app
    from backend.models import Study

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    studies = [
        (f"{KEY}: invented series", json.dumps({**PROVENANCE, "data_origin": "invented"})),
        (f"{KEY}_longer: key continues", None),
        ("Synthetic2026Xdemo: differs where the key has an underscore", "free text, not JSON"),
        (f"{KEY.lower()}: other case", "[1, 2]"),
        (f"About {KEY}: key not at the start", '{"baseline_time": NaN}'),
        ("Synthetic2026_bare", None),
        (None, None),
    ]
    with SessionLocal() as session:
        session.add_all(Study(id=i, name=name, study_metadata=meta, disease_doid="DOID:0000000", condition="invented")
                        for i, (name, meta) in enumerate(studies, 1))
        session.commit()
    with TestClient(app) as test_client:
        yield test_client


def lookup(client, key):
    response = client.get("/api/v1/studies", params={"key": key})
    assert response.status_code == 200
    return [study["id"] for study in response.json()]


@pytest.mark.parametrize("key, ids", [
    (KEY, [1]),                                     # "<KEY>:" only: no longer key, wildcard, other case or inner match
    (f"{KEY}_longer", [2]),
    ("Synthetic2026_bare", [6]),                    # the name equals the key
    ("Synthetic2026", []),
    ("Synthetic2026%", []),
    ("not_stored", []),
])
def test_key_matches_only_the_whole_key(client, key, ids):
    assert lookup(client, key) == ids


def test_two_studies_with_the_same_key_are_both_returned(client):
    from backend.database import SessionLocal
    from backend.models import Study
    with SessionLocal() as session:
        session.add(Study(id=99, name=f"{KEY}: second", disease_doid="DOID:0000000"))
        session.commit()
    assert lookup(client, KEY) == [1, 99]


def test_without_a_key_all_studies_are_listed(client):
    response = client.get("/api/v1/studies")
    assert response.status_code == 200
    assert [study["id"] for study in response.json()] == [1, 2, 3, 4, 5, 6, 7]
    assert response.json()[0]["metadata"] == PROVENANCE


def test_an_empty_key_is_refused_and_does_not_list_everything(client):
    assert client.get("/api/v1/studies", params={"key": ""}).status_code == 422


@pytest.mark.parametrize("origin, allowed", [
    ("http://localhost:3000", True), ("http://127.0.0.1:3000", True), ("http://example.com", False)])
def test_only_the_local_frontend_may_read_the_api(client, origin, allowed):
    headers = client.get("/api/v1/studies", headers={"Origin": origin}).headers
    assert headers.get("access-control-allow-origin") == (origin if allowed else None)


def test_lookup_and_search_return_the_metadata(client):
    found = client.get("/api/v1/studies", params={"key": KEY}).json()
    assert found == [{"id": 1, "name": f"{KEY}: invented series", "disease_doid": "DOID:0000000",
                      "condition": "invented", "metadata": PROVENANCE}]
    for category, q in [("study", "invented series"), ("disease", "DOID:0000000")]:
        results = client.get("/api/v1/search", params={"category": category, "q": q}).json()
        assert next(s for s in results if s["id"] == 1) == found[0]


def test_missing_or_unreadable_metadata_is_null_not_an_error(client):
    response = client.get("/api/v1/search", params={"category": "disease", "q": "DOID"})
    assert response.status_code == 200
    others = [s["metadata"] for s in response.json() if s["id"] != 1]
    assert others == [dict.fromkeys(PROVENANCE)] * 6


def test_health(client):
    response = client.get("/health")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})


def test_health_reports_an_unreachable_database_without_details(client):
    from backend.database import get_db
    from backend.main import app

    class Broken:
        def execute(self, *_):
            raise OperationalError("SELECT 1", {}, Exception("password=invented"))

    app.dependency_overrides[get_db] = lambda: Broken()
    try:
        response = client.get("/health")
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 503
    assert "invented" not in response.text
