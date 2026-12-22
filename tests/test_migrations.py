"""Alembic migrations on an empty database and on one whose tables the API created at startup (KNOWN_ISSUES C-17).

Every test runs on SQLite. To run them on PostgreSQL as well, set ``TEST_POSTGRES_URL`` to a throwaway server whose
user may create databases; each test creates and drops its own database there. All values are synthetic."""
import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa

ROOT = Path(__file__).resolve().parents[1]
TABLES = {"studies", "timepoints", "ptm_targets", "observations", "conditions", "measurements"}
BASELINE = "52b5b9f92e83"
HEAD = "c85e2d7a4f13"
REVISION_OF_V12 = "b4d1f0a2c9e7"
REVISION_OF_V11 = "7f3a9c1e2b40"
LOG2FC = 0.1 + 0.2  # not exactly representable: any rounding on the way would show

LATER_MIGRATION = '''
from alembic import op
import sqlalchemy as sa
revision = "later"
down_revision = "{down_revision}"
branch_labels = depends_on = None
def upgrade():
    {upgrade}
def downgrade():
    pass
'''


@pytest.fixture(params=["sqlite", "postgresql"])
def url(request, tmp_path):
    if request.param == "sqlite":
        yield f"sqlite:///{tmp_path / 'migrations.db'}"
        return
    server = os.environ.get("TEST_POSTGRES_URL")
    if not server:
        pytest.skip("TEST_POSTGRES_URL is not set")
    name = f"chronosptm_test_{uuid.uuid4().hex}"
    admin = sa.create_engine(server, isolation_level="AUTOCOMMIT", poolclass=sa.NullPool)
    with admin.connect() as connection:
        connection.execute(sa.text(f"CREATE DATABASE {name}"))
    try:
        yield sa.make_url(server).set(database=name).render_as_string(hide_password=False)
    finally:
        with admin.connect() as connection:
            connection.execute(sa.text(f"DROP DATABASE {name}"))


@pytest.fixture
def project(tmp_path):
    """A copy of the Alembic folder, so that a test can add a later migration."""
    shutil.copytree(ROOT / "backend" / "migrations", tmp_path / "backend" / "migrations",
                    ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy(ROOT / "backend" / "alembic.ini", tmp_path / "backend")
    return tmp_path


def run(url, *args, cwd=ROOT):
    env = {**os.environ, "DATABASE_URL": url, "PYTHONPATH": str(ROOT)}
    return subprocess.run([sys.executable, *args], cwd=cwd, env=env, capture_output=True, text=True)


def alembic(url, *args, cwd=ROOT):
    result = run(url, "-m", "alembic", "-c", "backend/alembic.ini", *args, cwd=cwd)
    assert result.returncode == 0, result.stdout + result.stderr


def add_migration(project, upgrade):
    path = project / "backend" / "migrations" / "versions" / "later.py"
    path.write_text(LATER_MIGRATION.format(down_revision=HEAD, upgrade=upgrade))


def execute(url, *statements):
    engine = sa.create_engine(url, poolclass=sa.NullPool)
    with engine.begin() as connection:
        for statement in statements:
            result = connection.execute(sa.text(statement))
        return result.fetchall() if result.returns_rows else None


def tables(url):
    return set(sa.inspect(sa.create_engine(url, poolclass=sa.NullPool)).get_table_names())


def start_api_once(url):
    """The old startup path: importing the API creates the tables with ``create_all``."""
    result = run(url, "-c", "import backend.main")
    assert result.returncode == 0, result.stderr


def add_observation(url):
    execute(
        url,
        "INSERT INTO studies (id, name, disease_doid) VALUES (1, 'Synthetic', 'DOID:0000000')",
        "INSERT INTO timepoints (id, study_id, time_value, time_unit) VALUES (1, 1, 0.25, 'hours')",
        "INSERT INTO ptm_targets (id, uniprot_id, gene_name, modification_type, residue) "
        "VALUES (1, 'SYN001', 'GENEA', 'Phosphorylation', 'S10')",
        f"INSERT INTO observations (ptm_target_id, timepoint_id, log2fc, is_imputed) VALUES (1, 1, {LOG2FC!r}, false)",
    )


def observations(url):
    return [tuple(row) for row in execute(url, "SELECT log2fc, is_imputed FROM observations")]


def test_upgrade_creates_the_full_schema_on_an_empty_database(url):
    alembic(url, "upgrade", "head")
    assert tables(url) == TABLES | {"alembic_version"}
    alembic(url, "check")  # fails if the migrated schema differs from the models


def test_downgrade_removes_the_schema_and_upgrade_restores_it(url):
    alembic(url, "upgrade", "head")
    assert TABLES <= tables(url)
    alembic(url, "downgrade", "base")
    assert tables(url) == {"alembic_version"}
    alembic(url, "upgrade", "head")
    assert TABLES <= tables(url)


def test_upgrade_without_stamp_stops_on_a_startup_database(url):
    start_api_once(url)
    add_observation(url)
    result = run(url, "-m", "alembic", "-c", "backend/alembic.ini", "upgrade", "head")
    assert result.returncode != 0
    assert "already exists" in result.stderr
    assert observations(url) == [(LOG2FC, False)]


def test_startup_database_can_be_stamped_and_takes_a_later_noop_migration(url, project):
    start_api_once(url)
    add_observation(url)
    alembic(url, "stamp", "head")
    alembic(url, "check")
    add_migration(project, upgrade="pass")
    alembic(url, "upgrade", "head", cwd=project)
    assert [tuple(r) for r in execute(url, "SELECT version_num FROM alembic_version")] == [("later",)]
    assert observations(url) == [(LOG2FC, False)]


def test_stamped_database_takes_a_migration_that_alters_studies(url, project):
    start_api_once(url)
    add_observation(url)
    alembic(url, "stamp", "head")
    add_migration(project, upgrade='op.add_column("studies", sa.Column("note", sa.String(), nullable=True))')
    alembic(url, "upgrade", "head", cwd=project)
    assert [tuple(r) for r in execute(url, "SELECT id, name, note FROM studies")] == [(1, "Synthetic", None)]
    assert observations(url) == [(LOG2FC, False)]


def test_empty_database_takes_a_migration_that_alters_studies(url, project):
    add_migration(project, upgrade='op.add_column("studies", sa.Column("note", sa.String(), nullable=True))')
    alembic(url, "upgrade", "head", cwd=project)
    assert "note" in {c["name"] for c in sa.inspect(sa.create_engine(url, poolclass=sa.NullPool)).get_columns("studies")}


def test_check_reveals_a_startup_database_older_than_author_year(url):
    """``create_all`` never alters a table, so a database from before ``author_year`` was added still lacks it."""
    start_api_once(url)
    add_observation(url)
    execute(url, "ALTER TABLE studies DROP COLUMN author_year")
    alembic(url, "stamp", "head")
    result = run(url, "-m", "alembic", "-c", "backend/alembic.ini", "check")
    assert result.returncode != 0
    assert "author_year" in result.stdout + result.stderr
    execute(url, "ALTER TABLE studies ADD COLUMN author_year VARCHAR(64)")  # the documented repair
    alembic(url, "check")
    assert observations(url) == [(LOG2FC, False)]


OLD_TABLES = {"studies", "timepoints", "ptm_targets", "observations"}
OLD_SCHEMA = [  # the four tables as the API before 1.1 created them, with study_metadata as ingest stored it
    "CREATE TABLE studies (id INTEGER PRIMARY KEY, name VARCHAR(255), author_year VARCHAR(64), study_metadata VARCHAR, "
    "disease_doid VARCHAR(64) NOT NULL, condition VARCHAR(255))",
    "CREATE TABLE timepoints (id INTEGER PRIMARY KEY, study_id INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE, "
    "time_value FLOAT NOT NULL, time_unit VARCHAR(32) NOT NULL)",
    "CREATE TABLE ptm_targets (id INTEGER PRIMARY KEY, uniprot_id VARCHAR(32) NOT NULL, gene_name VARCHAR(64) NOT NULL, "
    "modification_type VARCHAR(64) NOT NULL, residue VARCHAR(8) NOT NULL)",
    "CREATE TABLE observations (id INTEGER PRIMARY KEY, ptm_target_id INTEGER NOT NULL REFERENCES ptm_targets(id) "
    "ON DELETE CASCADE, timepoint_id INTEGER NOT NULL REFERENCES timepoints(id) ON DELETE CASCADE, "
    "log2fc FLOAT NOT NULL, is_imputed BOOLEAN NOT NULL)",
]


def old_database(url):
    """A database at the baseline revision, with two invented studies: one with provenance, one without."""
    alembic(url, "upgrade", BASELINE)
    execute(
        url,
        "INSERT INTO studies (id, name, author_year, study_metadata, disease_doid) VALUES (1, 'A: invented', 'A', "
        "'{\"baseline_time\": 0.0, \"time_unit\": \"hours\", \"redistribute\": false, \"doi\": \"10.0000/x\"}', 'Unknown')",
        "INSERT INTO studies (id, name, disease_doid) VALUES (2, 'B', 'Unknown')",
        "INSERT INTO timepoints (id, study_id, time_value, time_unit) VALUES (1, 1, 0.25, 'hours'), (2, 2, 2.0, 'minutes')",
        "INSERT INTO ptm_targets (id, uniprot_id, gene_name, modification_type, residue) "
        "VALUES (1, 'SYN001', 'GENEA', 'Phosphorylation', 'S10')",
        f"INSERT INTO observations (ptm_target_id, timepoint_id, log2fc, is_imputed) VALUES (1, 1, {LOG2FC!r}, false), "
        f"(1, 2, {-LOG2FC!r}, true)",
    )


def studies_v11(url):
    return [tuple(r) for r in execute(url, "SELECT id, baseline_time, time_unit, redistribute, impute FROM studies ORDER BY id")]


def test_upgrade_to_1_1_keeps_values_and_fills_the_new_study_columns(url):
    old_database(url)
    alembic(url, "upgrade", "head")
    alembic(url, "check")
    assert studies_v11(url) == [(1, 0.0, "hours", False, True), (2, None, "minutes", None, True)]
    assert sorted(observations(url)) == sorted([(LOG2FC, False), (-LOG2FC, True)])
    assert [tuple(r) for r in execute(url, "SELECT condition_ref, error, error_type, n FROM observations")] == [
        (None, None, None, None)] * 2


def test_upgrade_to_1_1_after_the_new_api_created_the_conditions_table(url):
    """The API creates missing tables at startup, so a database can have `conditions` before the migration runs."""
    old_database(url)
    start_api_once(url)            # the API of 1.1 creates the missing table, and no column
    assert "conditions" in tables(url)
    alembic(url, "upgrade", "head")
    alembic(url, "check")
    assert studies_v11(url)[0] == (1, 0.0, "hours", False, True)


def test_downgrade_from_1_1_keeps_the_values(url):
    old_database(url)
    alembic(url, "upgrade", "head")
    alembic(url, "downgrade", BASELINE)
    assert tables(url) == OLD_TABLES | {"alembic_version"}
    assert sorted(observations(url)) == sorted([(LOG2FC, False), (-LOG2FC, True)])
    alembic(url, "upgrade", "head")
    assert studies_v11(url)[0] == (1, 0.0, "hours", False, True)


def test_a_database_the_new_api_created_takes_the_documented_stamp_and_upgrade(url):
    """First-start runbook, step 5: stamp the baseline, then upgrade. Works whichever API version created the tables."""
    start_api_once(url)
    add_observation(url)
    alembic(url, "stamp", BASELINE)
    alembic(url, "upgrade", "head")
    alembic(url, "check")
    assert observations(url) == [(LOG2FC, False)]


def test_upgrade_from_1_1_keeps_values_and_adds_ids(url):
    alembic(url, "upgrade", REVISION_OF_V11)
    execute(
        url,
        "INSERT INTO studies (id, name, disease_doid) VALUES (1, 'A: invented', 'Unknown')",
        "INSERT INTO timepoints (id, study_id, time_value, time_unit) VALUES (1, 1, 1.0, 'hours')",
        "INSERT INTO ptm_targets (id, uniprot_id, gene_name, modification_type, residue) VALUES "
        "(1, 'Q9ZZZ1', 'GENEA', 'Phosphorylation', 'S10'), (2, 'SYN001', 'GENEB', 'Unknown', 'X9')",
        f"INSERT INTO observations (ptm_target_id, timepoint_id, log2fc, is_imputed) VALUES (1, 1, {LOG2FC!r}, false)",
    )
    alembic(url, "upgrade", "head")
    alembic(url, "check")
    assert observations(url) == [(LOG2FC, False)]
    targets = [tuple(r) for r in execute(url, "SELECT canonical_id, entity_kind FROM ptm_targets ORDER BY id")]
    assert targets == [(None, "ptm_site"), (None, "ptm_site")]      # no mapping table: nothing is canonical
    stored = [tuple(r) for r in execute(url, "SELECT id_status, ptm, id_reason IS NOT NULL FROM ptm_targets ORDER BY id")]
    assert [(status, ptm) for status, ptm, _ in stored] == [("unresolved", "phospho"), ("unresolved", None)]
    assert all(bool(reason) for _, _, reason in stored)
    [study] = execute(url, "SELECT input_value_type, value_type_declared, replicates_kept FROM studies")
    assert (study[0], bool(study[1]), study[2]) == ("intensity", False, None)
    alembic(url, "downgrade", REVISION_OF_V11)
    assert "measurements" not in tables(url)
    assert observations(url) == [(LOG2FC, False)]
    alembic(url, "upgrade", "head")
    alembic(url, "check")


def test_upgrade_from_1_2_takes_ids_off_isoform_sites_and_marks_old_studies(url):
    """The rows are what chronosptm 0.1.1 stored with ptmweave 0.2.x: a site on ACC-1 had ACC's id. All invented."""
    from importlib.metadata import version

    alembic(url, "upgrade", REVISION_OF_V12)
    execute(
        url,
        "INSERT INTO studies (id, name, disease_doid, replicates_kept) VALUES (1, 'A', 'Unknown', NULL), "
        "(2, 'B', 'Unknown', true)",
        "INSERT INTO timepoints (id, study_id, time_value, time_unit) VALUES (1, 1, 1.0, 'hours')",
        "INSERT INTO ptm_targets (id, uniprot_id, gene_name, modification_type, residue, entity_kind, canonical_id, "
        "id_status) VALUES (1, 'Q9ZZZ1-1', 'GENEA', 'Phosphorylation', 'S10', 'ptm_site', 'Q9ZZZ1-S-10-phospho', 'ok'), "
        "(2, 'Q9ZZZ2', 'GENEB', 'Phosphorylation', 'S10', 'ptm_site', 'Q9ZZZ2-S-10-phospho', 'ok'), "
        "(3, 'Q9ZZZ1-1', 'GENEA', '', '', 'protein', 'Q9ZZZ1', 'ok')",
        f"INSERT INTO observations (ptm_target_id, timepoint_id, log2fc, is_imputed) VALUES (1, 1, {LOG2FC!r}, false)",
    )
    alembic(url, "upgrade", "head")
    alembic(url, "check")
    assert observations(url) == [(LOG2FC, False)]
    query = "SELECT canonical_id, id_status, ptmweave_version FROM ptm_targets ORDER BY id"
    assert [tuple(r) for r in execute(url, query)] == [
        (None, "isoform", version("ptmweave")), ("Q9ZZZ2-S-10-phospho", "ok", None), ("Q9ZZZ1", "ok", None)]
    assert "isoform Q9ZZZ1-1" in execute(url, "SELECT id_reason FROM ptm_targets WHERE id = 1")[0][0]
    assert [tuple(r) for r in execute(url, "SELECT stored_by_api FROM studies ORDER BY id")] == [("<1.2",), ("1.2",)]
    alembic(url, "downgrade", REVISION_OF_V12)
    assert observations(url) == [(LOG2FC, False)]
    alembic(url, "upgrade", "head")
    alembic(url, "check")
