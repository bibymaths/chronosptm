"""Run ChronosPTM without Docker or root: ``python -m backend.cli <command>``, or ``pixi run <command>``.

    serve            the API on http://127.0.0.1:8000 (refuses a database that is not migrated)
    migrate          create or update the tables (Alembic)
    ingest [FOLDER]  load new study folders: FOLDER, else $CHRONOSPTM_ASSETS, else assets/
    backup FILE      copy the SQLite database with SQLite's online backup
    archive FOLDER   every table to Parquet, with manifest.json and SHA256SUMS
    copy URL         copy every row of the database at URL (for example your PostgreSQL) into a new one

The database is $DATABASE_URL, else SQLite in data/chronosptm.db. See docs/running_without_docker.md."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from backend.settings import ROOT, database_url


def describe(url: str) -> str:
    """Where the database is, without user name or password."""
    from backend.backup import sqlite_path

    path = sqlite_path(url)
    if path is not None:
        return f"SQLite at {path}"
    import sqlalchemy as sa

    return f"{sa.make_url(url).get_backend_name()} (from the URL; user and password not shown)"


def alembic_config():
    from alembic.config import Config

    return Config(str(ROOT / "backend" / "alembic.ini"))


def head() -> str:
    from alembic.script import ScriptDirectory

    return ScriptDirectory.from_config(alembic_config()).get_current_head()


def require_migrated(url: str) -> None:
    """Stop unless the database is at the newest migration. A new database is not created here."""
    import sqlalchemy as sa

    from backend.backup import current_revision, sqlite_path

    path = sqlite_path(url)
    revision = None
    if path is None or path.is_file():
        engine = sa.create_engine(url, poolclass=sa.NullPool)
        try:
            revision = current_revision(engine)
        finally:
            engine.dispose()
    if revision != head():
        raise SystemExit(f"error: the database is at migration {revision}, not {head()}: back it up, then run "
                         "`pixi run migrate` (python -m backend.cli migrate)")


def migrate() -> None:
    from alembic import command

    from backend.database import engine

    with engine.connect():          # the first connection sets WAL mode on SQLite
        pass
    command.upgrade(alembic_config(), "head")


def parser() -> argparse.ArgumentParser:
    commands = argparse.ArgumentParser(prog="python -m backend.cli", description=__doc__.split("\n")[0])
    sub = commands.add_subparsers(dest="command", required=True)
    serve = sub.add_parser("serve", help="run the API")
    serve.add_argument("--host", default="127.0.0.1", help="default: this machine only")
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--reload", action="store_true", help="restart when a file in backend/ or data_pipeline/ changes")
    sub.add_parser("migrate", help="create or update the tables")
    ingest = sub.add_parser("ingest", help="load new study folders")
    ingest.add_argument("folder", nargs="?", help="default: $CHRONOSPTM_ASSETS, else assets/")
    backup = sub.add_parser("backup", help="copy the SQLite database")
    backup.add_argument("file", type=Path)
    archive = sub.add_parser("archive", help="every table to Parquet with a manifest of SHA-256s")
    archive.add_argument("folder", type=Path)
    copy = sub.add_parser("copy", help="copy every row of another database into this new one")
    copy.add_argument("source", help="the URL of the database to copy, for example postgresql+psycopg2://...")
    return commands


def run(args: argparse.Namespace, url: str) -> None:
    if args.command == "serve":
        require_migrated(url)
        import uvicorn

        uvicorn.run("backend.main:app", host=args.host, port=args.port, reload=args.reload,
                    reload_dirs=[str(ROOT / "backend"), str(ROOT / "data_pipeline")] if args.reload else None)
    elif args.command == "migrate":
        migrate()
        print(f"migrated to {head()}")
    elif args.command == "ingest":
        require_migrated(url)
        from data_pipeline.ingest import process_all_folders

        process_all_folders(args.folder)
    elif args.command == "backup":
        from backend.backup import backup

        print(f"backed up to {backup(url, args.file)}; integrity check ok")
    elif args.command == "archive":
        from backend.backup import archive
        from backend.database import engine

        manifest = archive(engine, args.folder)
        print(f"{len(manifest['tables'])} tables, {sum(t['rows'] for t in manifest['tables'])} rows in {args.folder}")
    elif args.command == "copy":
        import sqlalchemy as sa

        from backend.backup import copy

        print(f"source: {describe(args.source)}")
        source = sa.create_engine(args.source, poolclass=sa.NullPool)
        try:
            with source.connect():
                pass
        except sa.exc.SQLAlchemyError as error:
            reason = str(getattr(error, "orig", None) or type(error).__name__).strip().splitlines()[0]
            raise SystemExit(f"error: cannot open the source: {reason}")     # the driver's message, without the URL
        from backend.backup import current_revision
        from backend.database import engine

        if current_revision(engine) is not None:     # never migrate, or write into, an existing database
            source.dispose()
            raise SystemExit(f"error: the target already holds tables (migration {current_revision(engine)}): copy into "
                             "a new database")
        migrate()
        try:
            counts = copy(source, engine, head())
        finally:
            source.dispose()
        for table, rows in counts.items():
            print(f"  {table}: {rows} rows")
        print("copied; every row equal in both databases")


def main(argv: list[str] | None = None) -> None:
    args = parser().parse_args(argv)
    url = database_url()
    os.environ["DATABASE_URL"] = url            # before backend.database is imported
    from backend.backup import sqlite_path

    path = sqlite_path(url)
    if path is not None and args.command in ("migrate", "copy"):
        path.parent.mkdir(parents=True, exist_ok=True)
    print(f"database: {describe(url)}", file=sys.stderr)
    try:
        run(args, url)
    except (ValueError, FileExistsError, FileNotFoundError, RuntimeError) as error:
        raise SystemExit(f"error: {error}")


if __name__ == "__main__":
    main()
