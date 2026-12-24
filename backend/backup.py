"""Keep and move the database: ``backup`` (SQLite's online backup), ``archive`` (every table to Parquet, with a manifest of
SHA-256s) and ``copy`` (every row of another database into a new one). Run them through ``python -m backend.cli``."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
from pathlib import Path

import sqlalchemy as sa

ARCHIVE_FORMAT = "chronosptm-archive/1"


def sqlite_path(url: str) -> Path | None:
    """The file of a SQLite URL; None for another database or a database in memory."""
    parsed = sa.make_url(url)
    if parsed.get_backend_name() != "sqlite" or parsed.database in (None, "", ":memory:"):
        return None
    return Path(parsed.database).expanduser()


def backup(url: str, target: Path) -> Path:
    """Copy a SQLite database to ``target`` with SQLite's online backup: consistent while the API reads and writes.
    Never overwrites a file, never creates the source, and checks the copy before it takes the target's name."""
    source = sqlite_path(url)
    if source is None:
        raise ValueError("backup copies a SQLite database; for PostgreSQL use pg_dump (docs/running_without_docker.md)")
    if not source.is_file():
        raise FileNotFoundError(f"no database at {source}")
    target = Path(target).expanduser()
    if target.exists():
        raise FileExistsError(f"{target} exists; give a new name")
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(f".{target.name}.partial")
    partial.unlink(missing_ok=True)
    reader, duplicate = sqlite3.connect(source), sqlite3.connect(partial)    # source exists: nothing is created
    try:
        reader.backup(duplicate)
        status = duplicate.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        reader.close()
        duplicate.close()
    if status != "ok":
        partial.unlink()
        raise RuntimeError(f"the copy failed SQLite's integrity check: {status}")
    os.replace(partial, target)
    return target


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def ordered(table: sa.Table) -> sa.Select:
    """All rows in a fixed order (by primary key, else by every column), so the same data gives the same file."""
    key = list(table.primary_key.columns) or list(table.columns)
    return sa.select(table).order_by(*key)


def archive(engine: sa.Engine, out: Path) -> dict:
    """Write every table of the database to ``out/<table>.parquet``, with ``manifest.json`` (rows and SHA-256 of each
    file) and ``SHA256SUMS`` (for ``sha256sum --check``). ``out`` must be new or empty; it appears only when complete.
    The same database, read with the same pandas and pyarrow, gives the same bytes: no time is recorded."""
    import pandas as pd
    import pyarrow

    out = Path(out).expanduser()
    if out.exists() and any(out.iterdir()):
        raise FileExistsError(f"{out} is not empty; give a new folder")
    partial = out.with_name(f".{out.name}.partial")
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir(parents=True)
    metadata = sa.MetaData()
    metadata.reflect(engine)
    tables, revision = [], None
    with engine.connect() as connection:
        for name in sorted(metadata.tables):
            table = metadata.tables[name]
            frame = pd.read_sql(ordered(table), connection)
            if name == "alembic_version" and len(frame):
                revision = str(frame.iloc[0, 0])
            path = partial / f"{name}.parquet"
            frame.to_parquet(path, index=False, engine="pyarrow")
            tables.append({"table": name, "file": path.name, "rows": len(frame), "sha256": sha256(path)})
    from backend.version import API_VERSION

    manifest = {"format": ARCHIVE_FORMAT, "database": engine.dialect.name, "api_version": API_VERSION,
                "alembic_revision": revision, "written_with": {"pandas": pd.__version__, "pyarrow": pyarrow.__version__},
                "tables": tables}
    (partial / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    files = [entry["file"] for entry in tables] + ["manifest.json"]
    (partial / "SHA256SUMS").write_text("".join(f"{sha256(partial / name)}  {name}\n" for name in files))
    if out.exists():
        out.rmdir()
    os.replace(partial, out)
    return manifest


def current_revision(engine: sa.Engine) -> str | None:
    from alembic.runtime.migration import MigrationContext

    with engine.connect() as connection:
        return MigrationContext.configure(connection).get_current_revision()


def copy(source: sa.Engine, target: sa.Engine, head: str) -> dict[str, int]:
    """Copy every row of ``source`` into ``target``, both migrated to ``head``, then compare every row of both.
    ``target`` must be empty. Returns the rows per table."""
    from backend import models  # noqa: F401  (registers the tables in Base.metadata)
    from backend.database import Base

    if current_revision(source) != head:
        raise ValueError(f"the source is at migration {current_revision(source)}, not {head}: migrate the source "
                         "first (back it up before)")
    if current_revision(target) != head:
        raise ValueError(f"the target is not migrated to {head}")
    tables = Base.metadata.sorted_tables        # parents before children
    with target.connect() as connection:
        if any(connection.execute(sa.select(sa.func.count()).select_from(table)).scalar() for table in tables):
            raise FileExistsError("the target already holds data; copy into a new database")
    counts = {}
    with source.connect() as reader, target.begin() as writer:
        for table in tables:
            batch = []
            for row in reader.execute(ordered(table)).mappings():
                batch.append(dict(row))
                if len(batch) == 5000:
                    writer.execute(table.insert(), batch)
                    batch = []
            if batch:
                writer.execute(table.insert(), batch)
        if target.dialect.name == "postgresql":     # the ids were copied: let the next insert continue after them
            for table in tables:
                key = list(table.primary_key.columns)
                if len(key) == 1 and isinstance(key[0].type, sa.Integer):
                    writer.execute(sa.text(f"SELECT setval(pg_get_serial_sequence('{table.name}', '{key[0].name}'), "
                                           f"max({key[0].name})) FROM {table.name} HAVING max({key[0].name}) IS NOT NULL"))
    with source.connect() as reader, target.connect() as written:
        for table in tables:
            expected = reader.execute(ordered(table)).all()
            if written.execute(ordered(table)).all() != expected:
                raise RuntimeError(f"table {table.name} differs after the copy")
            counts[table.name] = len(expected)
    return counts
