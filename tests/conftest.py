"""Point the backend at a throwaway SQLite file before any test imports it (``backend.database`` reads
``DATABASE_URL`` on import). Assigned, not defaulted, so the tests can never reach a real database."""
import os
import tempfile
from pathlib import Path

import pytest

_TMP = tempfile.TemporaryDirectory(prefix="chronosptm-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_TMP.name) / 'test.db'}"
# Never the developer's own ptmweave cache or mapping table: ids must not depend on the machine
os.environ["PTMWEAVE_CACHE"] = str(Path(_TMP.name) / "ptmweave-cache")
os.environ.pop("PTMWEAVE_MAPPING", None)


@pytest.fixture(scope="session")
def etl_module():
    from data_pipeline import etl_processor
    return etl_processor
