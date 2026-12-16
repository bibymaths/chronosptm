# Architecture

```
raw study folder ──ingest──► ETLProcessor ──► PostgreSQL ◄── FastAPI ◄── Next.js frontend
 (metadata.json,             (median, log2,    (studies,       (/api/v1/…)
  data file, files)           baseline, impute) timepoints,
                                                 ptm_targets,
                                                 observations)
```

| component | location | notes |
|---|---|---|
| Database | PostgreSQL (Docker) | schema in `backend/models.py`, baseline migration `backend/migrations/versions/52b5b9f92e83_initial_schema.py`; the API also creates missing tables at startup |
| API | `backend/main.py` (FastAPI) | run as `uvicorn backend.main:app` |
| ETL | `data_pipeline/etl_processor.py` | imports `backend.database` and `backend.models` |
| Ingest | `data_pipeline/ingest.py` | scans `/app/assets/<study key>/`; compose mounts `assets/` there, read-only. [Ingesting a study pack](ingesting_a_study_pack.md) mounts the pack from outside instead |
| Frontend | `frontend/` (Next.js) | one page: pick a study, see its chart and metadata, export it; the search box does nothing yet (KNOWN_ISSUES C-19) |
| Study data | outside this repository, may be versioned with DVC | [curating_studies.md](curating_studies.md) |

**Imports**: everything goes through the `backend` and `data_pipeline` packages, with the repository root on the path.
In the container `/app` mirrors the repository root.

**Verified** (pandas 2 and 3 on SQLite in the tests, and by hand on PostgreSQL 15 under Docker Compose): ETL → tables →
`visualize` / `export`. The frontend's
data handling has unit tests (`npm test`); the page itself was tried by hand with invented studies.

## Versions

A test compares this table with the files that set the versions.

| component | version | set in |
|---|---|---|
| Python in the backend image | 3.14 | `backend/Dockerfile` |
| Python tested in CI | 3.12, 3.14 | `.github/workflows/ci.yml` |
| PostgreSQL | 15 | `docker-compose.yml` |
| Node.js | 26 | `frontend/Dockerfile`, `.github/workflows/ci.yml` |
| Next.js | 16 | `frontend/package.json` |
| React | 19 | `frontend/package.json` |
| Tailwind CSS | 4 | `frontend/package.json` |
| TypeScript | 7 | `frontend/package.json` |

The Python packages are fixed in `uv.lock` for development and CI, not in the image ([Development](development.md)).

## Folders

```
backend/          API, database models, Alembic migrations, seed.py (demo data)
data_pipeline/    ETL engine and ingest script
frontend/         Next.js page
docs/             this site; docs/assets/brand/ holds the logo files
tests/            test suite, invented data only
tools/            brand files, public-safety and denylist checks
assets/           mounted into the backend for ingest; holds no study data in git
```
