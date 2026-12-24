# Development

```bash
pixi run test                                           # Python 3.12, the versions of pixi.lock
uv run --locked --extra dev --python 3.14 pytest        # or with uv, as CI does for 3.12 and 3.14
```

`pixi.lock` and `uv.lock` both come from `pyproject.toml` and are resolved separately. After changing dependencies there,
run `pixi lock` and `uv lock` and commit all three files; CI fails if a lock file does not match.

pandas 2.1 or later is supported, including pandas 3; CI runs both major versions. The Python versions are listed under
[Architecture](architecture.md#versions).

## Tests

`tests/` covers the pure ETL steps, the import of every module, Alembic migrations, and a synthetic study pack
taken through the ETL to `/visualize` and `/export`, the study lookup, and the repository checks. They run on a temporary SQLite file: `tests/conftest.py` sets
`DATABASE_URL` itself. There are no PostgreSQL tests in CI yet (ROADMAP item 8).

The frontend has unit tests for the data behind the chart; they need Node.js 22.18 or later (pixi has 26) and no packages:

```bash
cd frontend && pixi run npm test
```

The migration tests also run on PostgreSQL when `TEST_POSTGRES_URL` points to a throwaway server (never a real one).
conda-forge has PostgreSQL, so this needs neither Docker nor root:

```bash
PG=$(mktemp -d)
pixi exec -s postgresql=15 initdb -D "$PG/data" -U postgres -A trust
pixi exec -s postgresql=15 pg_ctl -D "$PG/data" -o "-p 55432 -k $PG -c listen_addresses=127.0.0.1" -l "$PG/log" -w start
TEST_POSTGRES_URL=postgresql+psycopg2://postgres@127.0.0.1:55432/postgres pixi run pytest tests/test_migrations.py
pixi exec -s postgresql=15 pg_ctl -D "$PG/data" -w stop && rm -rf "$PG"
```

With `PTMCURVE_BIN` pointing to a built `ptmcurve`, one test also feeds the exported long table to it.

## Documentation site

```bash
uv run --locked --only-group docs zensical build --strict     # writes site/, ignored by git
uv run --locked --only-group docs zensical serve              # http://localhost:8000; stop the backend first
python3 tools/build_brand.py                         # logo and icons; needs Inkscape for the PNG files
```

## Running it

See [Running without Docker](running_without_docker.md). To try a change without touching your own database, give it
another file and port:

```bash
export DATABASE_URL=sqlite:////tmp/chronosptm-try.db
pixi run migrate && pixi run serve --port 8001 --reload
```

## Conventions

Branches `fix/ feat/ docs/ ci/`; imperative commit messages; Alembic migration for every schema change;
CHANGELOG entry for visible changes. See [CONTRIBUTING](https://github.com/bibymaths/chronosptm/blob/main/CONTRIBUTING.md).
