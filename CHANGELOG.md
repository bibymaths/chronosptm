# Changelog

All notable changes to this project are documented here.

## [Unreleased]

### Added

- Community files: `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md`, `TERMS_OF_USE.md`, `THIRD_PARTY.md`,
  `DATA_LICENSE.md`, `CITATION.cff`, `.zenodo.json`, `KNOWN_ISSUES.md`, `ROADMAP.md`.
- GitHub issue forms, pull-request template, `CODEOWNERS`, Dependabot configuration and a tests workflow.
- Documentation under `docs/`: architecture, data model, API, ETL, interoperability, data licensing, development.
- Unit tests for the pure ETL steps (`tests/`).
- Import smoke tests, an Alembic upgrade/downgrade test and an end-to-end test (study pack to API) on SQLite.
- Ingest stores the licence, source and other provenance from `metadata.json` in `studies.study_metadata` (part of C-12).
- `docs/ingesting_a_study_pack.md`: how to load a `pkt-models` study pack and check what was stored.
- The frontend lists the stored studies and shows the chart, metadata and export of the selected one (C-19). It no longer
  has built-in demo numbers; `backend/seed.py` still loads a demo study.
- `GET /api/v1/studies` lists all studies, `?key=` finds one by its exact key, and `GET /health`.
- `/studies` and `/search` return the licence, DOI, source, baseline time and units of a study.
- `uv.lock`; CI installs from it with `uv sync --locked`.
- `.env.example`, and a local pre-commit check against a private denylist (`tools/check_denylist.py`).
- Brand marks (`tools/build_brand.py`), a documentation site (Zensical) and pages on the first start, the fetch contract,
  a snapshot idea and the maintainer's GitHub settings.
- Public-repository safety check (`tools/check_public_safe.py`), CodeQL, dependency review, a docs build and a frontend build
  in CI, rulesets to apply by hand, and a docs deployment that stays off until Pages is enabled.

### Changed

- `pyproject.toml`: real author, licence, URLs and pytest configuration (no code change).
- The backend image is built from the repository root and `/app` mirrors it: run `uvicorn backend.main:app` and
  `python backend/seed.py`. Rebuild with `docker compose up --build`. Compose mounts `assets/` read-only.

- The frontend runs on Node.js 26, Next.js 16, React 19, Recharts 3, Tailwind CSS 4 and TypeScript 7. Start once with
  `docker compose up -d --build -V` to replace the old `node_modules` volume. Tailwind 4 needs Chrome 111, Safari 16.4 or
  Firefox 128, or later.
- The backend image runs Python 3.14 instead of 3.11; rebuild it with `docker compose up -d --build`. CI tests 3.12 and 3.14,
  and Python 3.12 is now the minimum.
- The README is a short entry point; setup, migrations and ports moved to `docs/running.md`. It shows the new wordmark.
- Compose publishes the API and the frontend on 127.0.0.1 only; see "Access from other machines" in
  `docs/running.md`.
- Compose builds `DATABASE_URL` from the `POSTGRES_*` values; a `DATABASE_URL` line in `.env` is no longer read.

### Fixed

- One import layout for the API, the ETL, ingest and the container (C-02, C-03, C-04).
- `pip install -e .` works again: `dependencies` was placed under `[project.urls]`. `python-multipart` is declared.
- The ETL works on pandas 3 (C-01). The minimum pandas version is now 2.1; CI tests pandas 2 and 3.
- A failed ingest no longer leaves an empty study that blocks the retry (C-16).
- `alembic upgrade head` creates the full schema on an empty database (C-17). A database whose tables the API created
  needs `alembic stamp head` once; see `docs/first_start_runbook.md`.
- The backend waits until PostgreSQL accepts connections (C-18).
- Compose no longer publishes the database port on the host. Use `docker compose exec db` (see `docs/running.md`).
- Next.js 14.2.3 had critical advisories that no 14.x release fixes in full; it is replaced (see Changed).
