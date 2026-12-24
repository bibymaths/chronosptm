"""Where the database is. No side effects on import, so the commands can read it before ``backend.database`` exists."""
from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATABASE = ROOT / "data" / "chronosptm.db"


def database_url(environ: Mapping[str, str] = os.environ) -> str:
    """``DATABASE_URL``, else SQLite in data/chronosptm.db (docs/running_without_docker.md)."""
    return environ.get("DATABASE_URL") or f"sqlite:///{DEFAULT_DATABASE}"
