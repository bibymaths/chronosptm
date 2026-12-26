# Changelog

All notable changes to this project are documented here.

## [Unreleased]

### Added

- The site at <https://bibymaths.github.io/chronosptm/atlas/> shows the invented snapshot `atlas-2026-12-26`
  (`atlas/RELEASE`), built from `atlas/tests/invented.py`: every study, value and record in it is invented.
- A gather configuration takes `invented = true`; `atlas.json` then has `"invented": true`, and the site says so on
  every page and in every export, and the release's notes, `CITATION.cff` and `zenodo.json` say so first.
- `atlas/tests/invented.py OUT [atlas-YYYY-MM-DD]` takes the snapshot's name.
- The atlas's Model Explorer (`#/model/<run_id>`): a run's fitted model simulated in the browser by sbmlsim-core
  0.106.0, each value labelled so. It has:
  - knobs: experiments (inhibit, knock out, knock down, remove an interaction, withdraw a stimulus), the run's
    parameters, and Preset D5; Changes lists them, with resets;
  - the dose response of an inhibition or a knockdown, and its Δ view (each dose as change from as fitted);
  - fold change, with log2 fold change as an option, for the curves, the network band and the CSV;
  - "Show where the dynamics change": change points of every curve, found by cpdust;
  - Similar: off | top k, the curves nearest a card's, from the snapshot's similarity index;
  - the distance to measured of each model (`runs/distances.json`), and of your change, computed in the browser;
  - the Model card and Data sources drawers;
  - the run's published `model.xml`, PEtab and engine files, with links that open them in sbml4humans and petab.de;
  - a network band, curves and a knobs panel that each hide and resize.
- Zen mode in the Model Explorer (the Zen mode button, or `zen=1`): the model's network alone, in Orbit, the orbital
  view of livegraph 1.0.0 (MIT, Copyright (c) 2026 Aditya Mishra), vendored with its licence and patched for the
  atlas (`atlas/web/src/vendor/livegraph/CHANGES.md`), always dark, with the Explorer's knobs beside it. Each node is
  drawn in three layers against its own as-fitted peak, "ring: as fitted · fill: your change · dashed: measured", the
  fill capped at 1.5×; livegraph's own time bar, node labels and node card; its layout is atlas-core's force-layout
  kernel, in a worker.
- Zen's Flow (livegraph's Orbit | Flow switch, `zen=flow`): the entropy production rate σ, "σ, opposite reactions
  paired (computed by the atlas)", of your change (as fitted when nothing is changed), from the engine's reaction
  rates by atlas-core's σ kernels, or as fitted from `engine/sigma.json` where the model does not run here. Dots
  around each node follow its σ term (none where it is missing), the heartbeat total σ, and σ(t) with its readout
  ("σ = …", "σ ≥ …" for a lower bound, "missing") sits at the top right; a node's card gives its σ term.
- One theme, Muted Pastels on dark grey (#2C2C2C, ink #E4E4E4): measured #A8DADC, as fitted #FFC1CC, network edges and
  highlights #B39CD0, your change peach #FFD6A5; greys for borders and axes. It replaces Slate and Midnight and the toggle.
- The Explorer's header is one row: crumbs, the run, its switcher, who fitted it under ⓘ, and Zen mode, Model card,
  Share, Export, with the external viewers in ⋯. The band's legend row becomes a short key on its bar (the full legend
  under ⓘ); the curves' toggles join the entity row. The invented-data banner is one line, dismissed for the session,
  and the top bar keeps an "invented data" chip.
- Plot cards carry less text: a one-row legend ("measured · as fitted (model) · your change (model)"), the scale as the
  y axis's title, and the full legend, how the card is drawn and its notes under an ⓘ (marked when it holds notes).
  One "Show where the dynamics change" tickbox (the band's only while the curves are hidden); k and pool only while
  top k is on; the entity bar's "your change: simulated by…" line goes. The footer's status reads "sbmlsim-core
  0.106.0 · 17 ms" (in full in its title and to a screen reader); the scrubber's "ticks:" words are read, not shown.
- Log x and log y tickboxes under Scale (`lx=1`, `ly=1`); log x replaces the transport's Linear/Log time.
- The atlas's Home and Study pages, rebuilt: Home's one search over studies, models and entities, the snapshot's
  studies and how to cite it; a study's design, its models with their distance to measured, and the entities it
  measured.

### Changed

- The docs workflow no longer runs when a release is published: the `github-pages` environment takes deployments
  from `main` only, so that run could not deploy. An atlas release is deployed by naming it in `atlas/RELEASE`.
- A failed atlas site job uploads its Playwright traces (`playwright-<browser>`).

### Removed

- The atlas's pages About, Files, Network, Protein, Regulator, Run, Similar, Site, Source and Sql: the site now has
  three, Home, Study and the Model Explorer.
- DuckDB-WASM and the read-only SQL page.
- The KinOpt and TFOpt companions: they are no longer gathered into a snapshot.
- The in-browser ptmcurve module.
- The Living network style.
- Phone layouts: the site is built for windows 1024 px and wider.

### Fixed

- Docs → Atlas rendered only after a reload: the docs page "The atlas" sat at `/atlas/`, where the app is deployed, so the
  docs' instant navigation swapped the app into a docs page. It moved to `atlas/guide/`; the Atlas tab now opens the app.
- The atlas on a server without COOP/COEP (GitHub Pages): Chromium's first visit stayed unisolated, in limited mode,
  until a manual reload. The page reloaded as the service worker's install began, before the worker could answer
  it; it now reloads once the worker controls the page, at most once per tab session. A browser test covers the first
  visit in all three browsers.

## [0.1.4] - 2026-12-25

API version 1.3, unchanged.

### Added

- **The atlas** (`docs/atlas/`): a static, read-only site for GitHub Pages that joins every public study with its
  measured values, ptmcurve curves, networks, KinOpt and TFOpt weights, model runs, files and plots, built from a
  snapshot that is a GitHub release `atlas-YYYY-MM-DD` with a manifest, `CITATION.cff` and `.zenodo.json`.
- `python -m data_pipeline.export_public OUT` (pixi task `export-public`): the studies that public mode serves, as
  Parquet with a manifest of sha256, the same bytes for the same database.
- `atlas/build` (`gather`, `seal`, `verify`, `pack`), the pinned sources in `atlas/sources.toml` and the snapshot
  format in `atlas/FORMAT.md`. A study, run, network or page whose licence does not allow publication is left out and
  counted, never named.
- `crates/atlas-core` and `crates/atlas-build`: the similarity kernels (scalar, AVX2, NEON, wasm simd128 and relaxed
  SIMD, bit for bit equal) and the precompute; `scripts/build-atlas-wasm.sh`, `scripts/test-atlas-wasm.sh`.
- `atlas/web`: the site (Svelte 5): pages for studies, sites, proteins, kinases, TFs, runs, networks, ptmcurve
  sources, similar curves, files and read-only SQL; exports with a provenance footer; works offline once loaded.
- `metadata.json` takes an optional `citation` (the source article's reference as text); the public export and the
  atlas show it. The API's study `metadata` keys are unchanged.
- CI workflow `atlas`; the docs workflow builds the atlas from a release when one is named in `atlas/RELEASE`.

### Fixed

- Moving from the Docker setup: the check that the PostgreSQL dump is complete. `tail -n 3` misses the line, because newer
  `pg_dump` writes `\unrestrict` after it; the docs and the 0.1.3 release notes now look for the line itself.

## [0.1.3] - 2026-12-25

API version 1.3, unchanged. ChronosPTM runs without Docker or root. **Coming from the Docker setup: copy your PostgreSQL data first**
(`docs/running_without_docker.md`, "Moving from the Docker setup"); your volume stays untouched until you remove it.

### Added

- pixi (`pyproject.toml`, `pixi.lock`): Python 3.12 and Node.js 26 from conda-forge; tasks `serve`, `migrate`, `ingest`,
  `backup`, `archive`, `copy`, `test`, `frontend`. CI job `pixi` runs the tests in it, with the lock file checked.
- `python -m backend.cli` with the same commands. `backup FILE` copies the SQLite database with SQLite's online backup and
  checks it; `archive FOLDER` writes every table to Parquet with `manifest.json` and `SHA256SUMS`, the same bytes for the
  same data; `copy URL` copies every row of another database (such as PostgreSQL) into a new one and compares them all.
- Docs page "Running without Docker".

### Changed

- **SQLite is the default database**: without `DATABASE_URL`, `data/chronosptm.db`, in WAL mode. PostgreSQL still works
  through `DATABASE_URL`.
- `data_pipeline/ingest.py` takes the folder of study folders as an argument, else `CHRONOSPTM_ASSETS`, else `assets/`,
  instead of the fixed `/app/assets`; a missing folder is an error.
- `serve` and `ingest` refuse a database that is not at the newest migration, so the API no longer creates the tables
  without Alembic on a new database.
- The upload route answers 501 and writes nothing (KNOWN_ISSUES C-06, C-07): it never loaded data, and without Docker's
  read-only folder its unchecked file names could write anywhere.
- Importing `backend` no longer connects to the database.
- The public-safety check refuses database files (`*.db`, `*.sqlite`, with `-wal`, `-shm`) and archives (`*.parquet`).
- New dependency: `pyarrow`.

### Removed

- Docker: `docker-compose.yml`, both Dockerfiles, `.dockerignore`, `backend/requirements.txt`, `.env.example`, the compose
  test and the Docker entries of Dependabot. "Running the stack" and the "First-start runbook" are replaced by "Running
  without Docker".

## [0.1.2] - 2026-12-23

API version 1.3 (`/health`). Checked against phoskintime 0.7.2, ptmweave 0.3.0 and ptmcurve 0.5.0.

### Changed

- **A site on `ACC-1` no longer has a canonical id** (ptmweave 0.3.0, now the minimum). 0.1.1 gave it the id of `ACC`. It is
  stored with status `isoform` and the reason, as for any numbered isoform. See the migration note in
  `release-notes/v0.1.2.md` if you hold ids from 0.1.1.
- `python -m data_pipeline.resolve_ids` prints the counts by status before and after, and refuses to run without a
  mapping table (it used to drop every id).
- `/export` gives each replicate its own row, with a `replicate` column, if a study has replicates.
- `accession` and `protein` of a row with an id are the id's accession; without an id they stay as given.

### Added

- `ptmweave_version` on every entity and record: which version mapped the id.
- `uniprot_id` in `/records`: the accession exactly as given.
- `stored_by_api` on studies; `aggregate` and `n_replicates` in `/visualize`, which serves medians.
- ids by status and by ptmweave version in the ptmcurve metadata.
- Migration `c85e2d7a4f13`.

### Fixed

- The ptmcurve export merged two entities with one canonical id without a message; it now refuses (C-25).
- An entity refused with a mapping table no longer turns `unresolved` when a later ingest has none.
- ptmweave's answers are joined on a key, not on row order, and an unknown status is an error.

## [0.1.1] - 2026-12-22

API version 1.2 (`/health`).

### Added

- **API 1.2**, following the ecosystem contracts (additions; the fields of 1.0 and 1.1 keep their names and meanings):
  - canonical ids from `ptmweave map` (0.2.0) (`site_id`), only where a mapping table confirms them; otherwise
    `id_status` says `unresolved` (syntax checks only) or why the row was refused;
  - `value_type`, `time_unit` and baseline declared on every record; packs may declare `value_type`;
  - `/records`: every replicate and condition; protein and transcript series (`Entity` column);
  - `/export/ptmcurve` with its metadata, and `python -m data_pipeline.export_ptmcurve`;
  - `python -m data_pipeline.resolve_ids`, to check stored ids against a UniProt table.
- Migration `b4d1f0a2c9e7`. **Rebuild (`ptmweave` is a new dependency), then `alembic upgrade head` before starting the
  new API** (`docs/running.md`, "Updating").

### Changed

- Ingest is strict: an unknown key in `metadata.json`, an unknown column in the data file, or a missing mapped column
  stores nothing.
- `/export` leaves imputed cells empty unless `include_imputed=true`.
- Replicate columns are kept one by one; `/visualize` still serves their median.

## [0.1.0] - 2026-12-19

First release. API version 1.1 (`/health`).

### Added

- Community files: `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md`, `TERMS_OF_USE.md`, `THIRD_PARTY.md`,
  `DATA_LICENSE.md`, `CITATION.cff`, `.zenodo.json`, `KNOWN_ISSUES.md`, `ROADMAP.md`.
- GitHub issue forms, pull-request template, `CODEOWNERS`, Dependabot configuration and a tests workflow.
- Documentation under `docs/`: architecture, data model, API, ETL, interoperability, data licensing, development.
- Unit tests for the pure ETL steps (`tests/`).
- Import smoke tests, an Alembic upgrade/downgrade test and an end-to-end test (study pack to API) on SQLite.
- Ingest stores the licence, source and other provenance from `metadata.json` in `studies.study_metadata` (part of C-12).
- `docs/ingesting_a_study_pack.md`: how to load a `pkt-models` study pack and check what was stored.
- **API 1.1** (all additions; the fields of 1.0 are unchanged):
  - `/health` returns `api_version` and `mode`; `CHRONOSPTM_MODE=public` serves values only for studies whose licence
    flag `redistribute` is `true` (C-21).
  - `/visualize` and `/export` take `key=` instead of `study_id=`. Every `/visualize` record names `study_id`, `study_key`,
    `baseline_time`, `condition_id`, and `error`, `error_type` and `n` where stored.
  - `/studies` and `/search` return `key`, `baseline_time`, `time_unit`, `impute`, `redistribute` and `conditions`.
  - Ingest reads `time_unit`, `impute`, `error_mapping`, `n_mapping`, `error_type` and `conditions` from `metadata.json`,
    checks `baseline_time`, and reports every dropped row with its reason (C-09, C-10, C-11, C-13 in part).
  - Migration `7f3a9c1e2b40` adds the columns and the `conditions` table and fills them from the stored metadata. **Run
    `alembic upgrade head` before starting the new API** (`docs/running.md`, "Updating").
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

- Unknown modification types are stored as `Unknown`; `Palmitoyl` was stored as phosphorylation (C-08).

- One import layout for the API, the ETL, ingest and the container (C-02, C-03, C-04).
- `pip install -e .` works again: `dependencies` was placed under `[project.urls]`. `python-multipart` is declared.
- The ETL works on pandas 3 (C-01). The minimum pandas version is now 2.1; CI tests pandas 2 and 3.
- A failed ingest no longer leaves an empty study that blocks the retry (C-16).
- `alembic upgrade head` creates the full schema on an empty database (C-17). A database whose tables the API created
  needs `alembic stamp head` once; see `docs/first_start_runbook.md`.
- The backend waits until PostgreSQL accepts connections (C-18).
- Compose no longer publishes the database port on the host. Use `docker compose exec db` (see `docs/running.md`).
- Next.js 14.2.3 had critical advisories that no 14.x release fixes in full; it is replaced (see Changed).

[Unreleased]: https://github.com/bibymaths/chronosptm/compare/v0.1.4...HEAD
[0.1.4]: https://github.com/bibymaths/chronosptm/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/bibymaths/chronosptm/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/bibymaths/chronosptm/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/bibymaths/chronosptm/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/bibymaths/chronosptm/releases/tag/v0.1.0
