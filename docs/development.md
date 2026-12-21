# Development

```bash
uv sync --locked --extra dev --python 3.14
uv run --locked --extra dev pytest
```

`uv.lock` fixes the package versions. After changing dependencies in `pyproject.toml`, run `uv lock` and commit both files;
CI fails if they do not match.

> **Two dependency sources:** `uv.lock` covers development and CI; the backend Docker image installs from
> `backend/requirements.txt`, which sets only minimum versions. Nothing keeps the two in step, so they can drift: a green CI
> run does not test the versions in the image. When you change a runtime dependency, update both.

pandas 2.1 or later is supported, including pandas 3; CI runs both major versions. The Python versions are listed under
[Architecture](architecture.md#versions).

## Tests

`tests/` covers the pure ETL steps, the import of every module, Alembic migrations, and a synthetic study pack
taken through the ETL to `/visualize` and `/export`, the study lookup, and the repository checks. They run on a temporary SQLite file: `tests/conftest.py` sets
`DATABASE_URL` itself. There are no PostgreSQL tests in CI yet (ROADMAP item 8).

The frontend has unit tests for the data behind the chart; they need Node.js 22.18 or later and no packages:

```bash
cd frontend && npm test
```

The migration tests also run on PostgreSQL when `TEST_POSTGRES_URL` points to a throwaway server (never a real one):

```bash
docker run -d --rm --name chronos-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:15
TEST_POSTGRES_URL=postgresql+psycopg2://postgres:test@127.0.0.1:55432/postgres uv run --locked --extra dev pytest tests/test_migrations.py
docker stop chronos-test-pg
```

With `PTMCURVE_BIN` pointing to a built `ptmcurve`, one test also feeds the exported long table to it.

## Documentation site

```bash
uv run --locked --only-group docs zensical build --strict     # writes site/, ignored by git
uv run --locked --only-group docs zensical serve              # http://localhost:8000; stop the backend first
python3 tools/build_brand.py                         # logo and icons; needs Inkscape for the PNG files
```

## Full stack

See [Running the stack](running.md). To try a change without touching your own database, use a second project with other
ports, its own volume and its own `.env` file: `docker compose -p ctest --env-file <file> -f docker-compose.yml -f <ports>.yml …`.

## Conventions

Branches `fix/ feat/ docs/ ci/`; imperative commit messages; Alembic migration for every schema change;
CHANGELOG entry for visible changes. See [CONTRIBUTING](https://github.com/bibymaths/chronosptm/blob/main/CONTRIBUTING.md).
