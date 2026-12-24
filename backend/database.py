"""
Database connection and session management.

This module sets up the SQLAlchemy engine and session factory. It reads the
database connection URL from the ``DATABASE_URL`` environment variable, else
uses SQLite in ``data/chronosptm.db`` (``backend/settings.py``), and exposes a
``SessionLocal`` factory along with a base class for declarative models.

Usage example::

    from .database import SessionLocal, get_db
    from .models import Study

    def create_study(name: str, disease_doid: str, condition: str) -> Study:
        with SessionLocal() as db:
            study = Study(name=name, disease_doid=disease_doid, condition=condition)
            db.add(study)
            db.commit()
            db.refresh(study)
            return study

``get_db`` can be used as a dependency in FastAPI routes to provide a
database session per request.
"""

from typing import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

from backend.settings import DEFAULT_DATABASE, database_url

# sqlite:///<path> or postgresql+psycopg2://...; without DATABASE_URL, SQLite in data/chronosptm.db
DATABASE_URL: str = database_url()
if DATABASE_URL == database_url({}):
    DEFAULT_DATABASE.parent.mkdir(exist_ok=True)        # SQLite creates the file, not its folder

# Create the SQLAlchemy engine. ``pool_pre_ping=True`` will test connections
# before using them, reducing the chance of stale connections.
engine = create_engine(DATABASE_URL, pool_pre_ping=True)

if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def _write_ahead_log(dbapi_connection, _record) -> None:
        """WAL mode: readers do not wait for a writer, so the API keeps answering during an ingest or a backup. The
        mode is stored in the database file; a database in memory answers "memory" and stays as it is."""
        dbapi_connection.execute("PRAGMA journal_mode=WAL")

# Configure the session factory. ``autocommit`` and ``autoflush`` are disabled
# to give explicit control over transactions.
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Base class for all declarative models. Models should inherit from this.
Base = declarative_base()


def get_db() -> Generator:
    """Yield a database session for dependency injection.

    This function can be used with FastAPI's ``Depends`` to get a session per
    request and ensure it is closed afterwards.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
