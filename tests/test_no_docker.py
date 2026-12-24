"""Running without Docker: SQLite in WAL mode, the study folder of the ingest, the `backup` and `archive` commands and the
pixi tasks. Offline, SQLite only, invented values."""
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tomllib
from pathlib import Path

import pandas as pd
import pytest
import sqlalchemy as sa

ROOT = Path(__file__).resolve().parents[1]
METADATA = {"study_name": "Synthetic time course", "disease_doid": "DOID:0000000", "condition": "synthetic",
            "column_mapping": {"t0": 0.0, "t1": 1.0}}
DATA = "UniProt,Gene,PTM,t0,t1\nSYN001,GENEA,pS10,1,2\nSYN002,GENEB,pT20,4,1\n"
TABLES = {"studies", "timepoints", "ptm_targets", "observations", "conditions", "measurements", "alembic_version"}


def write_pack(folder: Path, key: str = "Synthetic2026") -> Path:
    study = folder / key
    study.mkdir(parents=True)
    (study / "metadata.json").write_text(json.dumps(METADATA))
    (study / "data.csv").write_text(DATA)
    return folder


def cli(url, *args, env=None):
    environ = {key: value for key, value in os.environ.items() if key not in ("DATABASE_URL", "CHRONOSPTM_ASSETS")}
    if url:
        environ["DATABASE_URL"] = url
    environ.update(env or {})
    return subprocess.run([sys.executable, "-m", "backend.cli", *args], cwd=ROOT, env=environ, capture_output=True,
                          text=True, timeout=120, check=False)


def ok(result):
    assert result.returncode == 0, result.stdout + result.stderr
    return result


@pytest.fixture
def database(tmp_path):
    """A migrated SQLite database with one ingested study, made with the commands themselves."""
    url = f"sqlite:///{tmp_path / 'db' / 'chronosptm.db'}"
    ok(cli(url, "migrate"))
    ok(cli(url, "ingest", str(write_pack(tmp_path / "packs"))))
    return url, tmp_path / "db" / "chronosptm.db"


def keys(path: Path) -> list:
    with sqlite3.connect(path) as connection:
        return [key for (key,) in connection.execute("SELECT author_year FROM studies ORDER BY id")]


def rows(path: Path, table: str) -> list:
    with sqlite3.connect(path) as connection:
        return connection.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()


# --- SQLite --------------------------------------------------------------------------------------------------------

def test_sqlite_database_runs_in_wal_mode():
    from backend.database import engine

    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"


def test_without_database_url_sqlite_in_data_is_used():
    from backend.settings import database_url

    assert database_url({}) == f"sqlite:///{ROOT / 'data' / 'chronosptm.db'}"
    assert database_url({"DATABASE_URL": "postgresql+psycopg2://u:p@h/d"}) == "postgresql+psycopg2://u:p@h/d"


def test_scripts_run_without_database_url(tmp_path):
    """backend/seed.py and the other scripts import backend.database directly, not through the commands."""
    environ = {key: value for key, value in os.environ.items() if key != "DATABASE_URL"}
    code = "import backend.database as d, backend.settings as s; print(d.DATABASE_URL == s.database_url({}))"
    result = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=environ, capture_output=True, text=True,
                            check=False)
    assert result.stdout.strip() == "True", result.stderr


def test_a_postgresql_password_is_never_printed(tmp_path):
    from backend import cli as commands

    assert "secret" not in commands.describe("postgresql+psycopg2://user:secret@host:5432/name")
    assert str(tmp_path) in commands.describe(f"sqlite:///{tmp_path / 'x.db'}")


# --- ingest folder -------------------------------------------------------------------------------------------------

def test_study_folder_is_the_argument_then_chronosptm_assets_then_assets(monkeypatch, tmp_path):
    from data_pipeline.ingest import assets_dir

    monkeypatch.delenv("CHRONOSPTM_ASSETS", raising=False)
    assert assets_dir() == ROOT / "assets"
    monkeypatch.setenv("CHRONOSPTM_ASSETS", str(tmp_path / "from-env"))
    assert assets_dir() == tmp_path / "from-env"
    assert assets_dir(tmp_path / "given") == tmp_path / "given"


def test_ingest_reads_the_folder_given_as_argument(database):
    _, path = database
    assert keys(path) == ["Synthetic2026"]
    assert sorted(row[3] for row in rows(path, "observations")) == [-2.0, 1.0]  # log2 of 1->2 and 4->1


def test_ingest_reads_chronosptm_assets(tmp_path):
    url = f"sqlite:///{tmp_path / 'env.db'}"
    ok(cli(url, "migrate"))
    ok(cli(url, "ingest", env={"CHRONOSPTM_ASSETS": str(write_pack(tmp_path / "packs", "FromEnv2026"))}))
    assert keys(tmp_path / "env.db") == ["FromEnv2026"]


def test_ingest_of_a_missing_folder_fails_and_stores_nothing(tmp_path):
    url = f"sqlite:///{tmp_path / 'missing.db'}"
    ok(cli(url, "migrate"))
    result = cli(url, "ingest", str(tmp_path / "no-such-folder"))
    assert result.returncode != 0
    assert "no-such-folder" in result.stderr
    assert rows(tmp_path / "missing.db", "studies") == []


# --- backup --------------------------------------------------------------------------------------------------------

def test_backup_is_a_complete_sqlite_copy(database, tmp_path):
    url, path = database
    copy = tmp_path / "backups" / "copy.db"
    ok(cli(url, "backup", str(copy)))
    with sqlite3.connect(copy) as connection:
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    for table in TABLES:
        assert rows(copy, table) == rows(path, table), table


def test_backup_never_overwrites_a_file(database, tmp_path):
    url, _ = database
    target = tmp_path / "taken.db"
    target.write_text("keep me")
    result = cli(url, "backup", str(target))
    assert result.returncode != 0
    assert target.read_text() == "keep me"


def test_backup_of_a_missing_database_creates_nothing(tmp_path):
    result = cli(f"sqlite:///{tmp_path / 'absent.db'}", "backup", str(tmp_path / "copy.db"))
    assert result.returncode != 0
    assert not (tmp_path / "absent.db").exists() and not (tmp_path / "copy.db").exists()


def test_backup_of_postgresql_points_to_pg_dump(tmp_path):
    from backend.backup import backup

    with pytest.raises(ValueError, match="pg_dump"):
        backup("postgresql+psycopg2://user:pw@127.0.0.1:9/none", tmp_path / "copy.db")


# --- archive -------------------------------------------------------------------------------------------------------

def test_archive_writes_every_table_with_its_sha256(database, tmp_path):
    url, path = database
    out = tmp_path / "archive"
    ok(cli(url, "archive", str(out)))
    manifest = json.loads((out / "manifest.json").read_text())
    assert {entry["table"] for entry in manifest["tables"]} == TABLES
    assert manifest["database"] == "sqlite"
    for entry in manifest["tables"]:
        data = (out / entry["file"]).read_bytes()
        assert hashlib.sha256(data).hexdigest() == entry["sha256"]
        frame = pd.read_parquet(out / entry["file"])
        assert len(frame) == entry["rows"] == len(rows(path, entry["table"]))
    observations = pd.read_parquet(out / "observations.parquet")
    assert sorted(observations["log2fc"]) == sorted(row for (row,) in sqlite3.connect(path).execute(
        "SELECT log2fc FROM observations"))
    assert manifest["alembic_revision"] == rows(path, "alembic_version")[0][0]
    sums = (out / "SHA256SUMS").read_text()
    assert subprocess.run(["sha256sum", "--check", "--quiet", "-"], input=sums, cwd=out, text=True,
                          check=False).returncode == 0


def test_archive_of_the_same_database_has_the_same_bytes(database, tmp_path):
    url, _ = database
    ok(cli(url, "archive", str(tmp_path / "a")))
    ok(cli(url, "archive", str(tmp_path / "b")))
    assert (tmp_path / "a" / "SHA256SUMS").read_text() == (tmp_path / "b" / "SHA256SUMS").read_text()


def test_archive_never_writes_into_a_folder_with_files(database, tmp_path):
    url, _ = database
    out = tmp_path / "used"
    out.mkdir()
    (out / "note.txt").write_text("keep me")
    assert cli(url, "archive", str(out)).returncode != 0
    assert [p.name for p in out.iterdir()] == ["note.txt"]


def test_archive_needs_no_sqlite_specific_code():
    """archive reads through SQLAlchemy, so the same command covers PostgreSQL."""
    from backend.backup import archive

    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)")
        connection.exec_driver_sql("INSERT INTO t VALUES (2, 'b'), (1, 'a')")
    import tempfile
    with tempfile.TemporaryDirectory() as folder:
        manifest = archive(engine, Path(folder) / "out")
        assert manifest["tables"] == [{"table": "t", "file": "t.parquet", "rows": 2,
                                       "sha256": manifest["tables"][0]["sha256"]}]
        assert list(pd.read_parquet(Path(folder) / "out" / "t.parquet")["v"]) == ["a", "b"]  # ordered by key


# --- copy ----------------------------------------------------------------------------------------------------------

def test_copy_moves_every_row_into_a_new_database(database, tmp_path):
    source_url, source = database
    target = tmp_path / "moved" / "chronosptm.db"
    result = ok(cli(f"sqlite:///{target}", "copy", source_url))
    assert "every row equal" in result.stdout
    for table in TABLES:
        assert rows(target, table) == rows(source, table), table


def test_copy_never_writes_into_a_database_with_studies(database, tmp_path):
    source_url, source = database
    result = cli(source_url, "copy", source_url)
    assert result.returncode != 0
    assert "already holds" in result.stderr
    assert keys(source) == ["Synthetic2026"]


def test_copy_leaves_an_older_target_unmigrated(database, tmp_path):
    source_url, _ = database
    old = tmp_path / "old-target.db"
    subprocess.run([sys.executable, "-m", "alembic", "-c", "backend/alembic.ini", "upgrade", "52b5b9f92e83"], cwd=ROOT,
                   env={**os.environ, "DATABASE_URL": f"sqlite:///{old}"}, check=True, capture_output=True)
    result = cli(f"sqlite:///{old}", "copy", source_url)
    assert result.returncode != 0
    assert "new database" in result.stderr
    assert rows(old, "alembic_version") == [("52b5b9f92e83",)]


def test_copy_needs_a_source_at_the_current_migration(tmp_path):
    old = tmp_path / "old.db"
    subprocess.run([sys.executable, "-m", "alembic", "-c", "backend/alembic.ini", "upgrade", "52b5b9f92e83"], cwd=ROOT,
                   env={**os.environ, "DATABASE_URL": f"sqlite:///{old}"}, check=True, capture_output=True)
    result = cli(f"sqlite:///{tmp_path / 'new.db'}", "copy", f"sqlite:///{old}")
    assert result.returncode != 0
    assert "migrate the source first" in result.stderr


def test_copy_never_prints_the_source_password(tmp_path):
    result = cli(f"sqlite:///{tmp_path / 'new.db'}", "copy", "postgresql+psycopg2://user:hidden-pw@127.0.0.1:9/none")
    assert result.returncode != 0
    assert "hidden-pw" not in result.stdout + result.stderr


# --- serve ---------------------------------------------------------------------------------------------------------

def test_serve_listens_on_this_machine_only(database, monkeypatch):
    import uvicorn

    from backend import cli as commands

    monkeypatch.setenv("DATABASE_URL", database[0])
    calls = []
    monkeypatch.setattr(uvicorn, "run", lambda app, **kwargs: calls.append((app, kwargs)))
    commands.main(["serve"])
    [(app, kwargs)] = calls
    assert app == "backend.main:app"
    assert (kwargs["host"], kwargs["port"], kwargs["reload"]) == ("127.0.0.1", 8000, False)


def test_serve_refuses_a_database_that_is_not_migrated(tmp_path):
    """Otherwise the API would create the tables itself, without Alembic (KNOWN_ISSUES C-17)."""
    result = cli(f"sqlite:///{tmp_path / 'new.db'}", "serve")
    assert result.returncode != 0
    assert "pixi run migrate" in result.stderr
    with sqlite3.connect(tmp_path / "new.db") as connection:
        assert connection.execute("SELECT name FROM sqlite_master").fetchall() == []


# --- upload route --------------------------------------------------------------------------------------------------

def test_upload_route_is_disabled_and_writes_nothing(monkeypatch, tmp_path):
    """It never loaded data and put unchecked names into a path (KNOWN_ISSUES C-05 to C-07). Docker mounted the folder
    read-only; without Docker it would be writable, so the route answers 501 before reading anything."""
    from fastapi.testclient import TestClient

    from backend.main import app

    monkeypatch.setenv("CHRONOSPTM_ASSETS", str(tmp_path))
    response = TestClient(app).request("GET", "/api/v1/studies/1/upload",
                                       data={"asset_category": "figure", "identifier": "../escaped"},
                                       files={"file": ("x.csv", b"a,b\n", "text/csv")})
    assert response.status_code == 501
    assert "ingest" in response.json()["detail"]
    assert list(tmp_path.iterdir()) == [] and not (tmp_path.parent / "escaped").exists()


# --- pixi ----------------------------------------------------------------------------------------------------------

def pixi():
    return tomllib.loads((ROOT / "pyproject.toml").read_text())["tool"]["pixi"]


def test_pixi_tasks_run_the_commands():
    tasks = pixi()["tasks"]
    for name in ("serve", "migrate", "ingest", "backup", "archive", "copy"):
        assert tasks[name] == f"python -m backend.cli {name}", name
    assert tasks["test"].startswith("pytest")
    assert "npm run dev" in tasks["frontend"]["cmd"]


def test_pixi_uses_python_312_and_the_node_of_ci():
    import re

    dependencies = pixi()["dependencies"]
    assert dependencies["python"] == "3.12.*"
    node = re.search(r'node-version: "(\d+)"', (ROOT / ".github" / "workflows" / "ci.yml").read_text())[1]
    assert dependencies["nodejs"] == f"{node}.*"
