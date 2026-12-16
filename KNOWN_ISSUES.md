# Known issues

Found by reading the code and running its pure steps at commit `744fbeb` (2026-12-16 audit, offline); C-16 to C-18 were
found while fixing C-02 to C-04. This repository is public, so this page says plainly what is broken. Fixed items
are marked with their commit; each remaining fix changes behaviour and needs its own reviewed change.

**Check** column: **ran** = reproduced by running the code (SQLite, pandas 2.x and 3.1.2); **read** = from reading the
cited lines, not reproduced. **Not run in the audit**: PostgreSQL, `alembic upgrade`, `docker compose`, DVC, the
frontend, the `/search` and `/upload` endpoints. (The C-04 fix was checked with `docker compose` on PostgreSQL 15.)

**Severity**: H (blocks use), M (wrong or lossy results), L (cosmetic or hygiene).

| ID | Sev | Check | Issue | Where |
|---|---|---|---|---|
| C-01 | H | ran | **Fixed in `393b7e5`.** ETL fails on pandas 3: `DataFrame.applymap` was removed (`AttributeError`). `pandas>=2.0` is allowed by the dependency pins. Use `DataFrame.map` or pin `<3`. | `data_pipeline/etl_processor.py` `_baseline_normalize` |
| C-02 | H | ran | **Fixed in `fb25959`.** `data_pipeline/ingest.py` cannot be imported: it does `from backend.models import Study` while `backend/__init__.py` already imports `models` as a top-level module, so the `studies` table is defined twice (`InvalidRequestError`). No import arrangement tried makes both work. | `backend/__init__.py`, `ingest.py`, `etl_processor.py` |
| C-03 | H | ran | **Fixed in `fb25959`.** `data_pipeline/__init__.py` uses `from etl_processor import …` (implicit relative import), so `import data_pipeline` fails unless the folder itself is on `sys.path`. | `data_pipeline/__init__.py` |
| C-04 | M | read | **Fixed in `fb25959`.** In the container the backend folder is mounted as `/app` (`COPY . /app`, compose volume), so the package name `backend` used by the ETL and ingest imports does not exist there, while `main.py` uses top-level `database`/`models`. Two import conventions in one codebase. | `backend/Dockerfile`, `docker-compose.yml`, `main.py` |
| C-05 | M | read | `main.py` sets `study.paper_pdf_path`, `raw_data_path`, `supplementary_path`, which are not columns in `Study`; `ingest.py` computes the same three paths and never stores them. | `main.py`, `models.py`, `ingest.py` |
| C-06 | M | ran | The upload route is registered with `@app.get` but takes a file and form fields: POST returns 405. A GET with a form body reaches the code and fails with 500 under compose, where `/app/assets` is read-only. The route never loads data. | `main.py` |
| C-07 | M | read | Upload path safety and access: the `identifier` form field and the upload's file extension are placed into the target file name without checks (`/app/assets/{name}`), so a value such as `../x` can leave the assets folder; the route has no authentication. Not reproduced. | `main.py` `upload_study_asset` |
| C-08 | M | ran | PTM type parsing matches short keywords by substring (`'p'`, `'ac'`, `'me'`, `'ub'`): `"Palmitoyl C12"` is stored as `Phosphorylation`. Unknown types should be `Unknown`, not guessed. | `etl_processor.py` `_standardize_ptm` |
| C-09 | M | ran | The baseline time point is dropped after normalisation and not stored, so a consumer cannot tell which time a fold change of 1 refers to. A baseline value that is zero or negative makes its whole row `NaN`, and the row is dropped without a message. | `etl_processor.py` |
| C-10 | M | read | Missing values are linearly interpolated, with edge values filled from the nearest valid value (`limit_direction='both'`); rows with more than 50 % missing are dropped. Flagged `is_imputed`, but imputation cannot be turned off, and dropped rows are not reported. | `etl_processor.py` `_impute_missing` |
| C-11 | M | read | `time_unit` is fixed to `"hours"` in the ingest script (the class default is `"hour"`); the unit cannot come from `metadata.json`. | `ingest.py`, `etl_processor.py` |
| C-12 | M | read | **Partly fixed in `b640970`**: ingest stores all provenance from `metadata.json` as JSON in `Study.study_metadata`. Still open: no columns of their own for DOI, units/readout type, data origin (exact, table, digitized), uncertainty, source figure, licence. `/studies` and `/search` return five of these fields from the JSON; `/visualize` returns none. | `models.py`, `ingest.py`, `main.py` |
| C-13 | L | read | `condition` is a single string; no structure for experimental design (stimulus, dose, mode). Non-PTM readouts (total protein, receptor levels) have no place. | `models.py` |
| C-14 | L | read | `PTMTarget` rows are global, not per study; there is no uniqueness constraint on (UniProt, gene, type, residue). | `models.py` |
| C-15 | L | read | **Fixed in `01a3367`.** The package author is a placeholder (`support@example.com`). | `pyproject.toml` |
| C-16 | M | ran | **Fixed in `8644d4a`.** A failed ingest blocks its own retry: the study row is committed before the ETL runs, so after an ETL error the next run reports the study as "Already exists" and skips it, with no time points stored. A study left over from a failed run before the fix still has to be removed by hand (delete its `studies` row). This read-only query lists candidates, that is studies with no observations: `SELECT s.id, s.name FROM studies s WHERE NOT EXISTS (SELECT 1 FROM timepoints t JOIN observations o ON o.timepoint_id = t.id WHERE t.study_id = s.id) ORDER BY s.id;` | `ingest.py` |
| C-17 | H | ran | **Fixed in `e009169`.** The initial Alembic migration is empty: `alembic upgrade head` on a fresh database creates only `alembic_version`. The tables come from `create_all` when the API starts, so a later migration that alters `studies` fails on a fresh database. | `migrations/versions/52b5b9f92e83_initial_schema.py`, `main.py` |
| C-18 | M | ran | **Fixed in `17ab2fb`.** The backend can crash on first start: compose does not wait until PostgreSQL accepts connections (`depends_on` without a health check) and `main.py` connects on import. Restarting the backend gets past it. | `docker-compose.yml` |
| C-19 | L | ran | **Mostly fixed**: the study list, chart, metadata panel and export now use the API; the built-in demo series is gone. Still open: the chart draws only the first 10 sites of a study; for the search box see C-20. | `frontend/src/app/page.tsx` |
| C-20 | L | read | The gene search box and its button do nothing. Fix: filter the sites of the selected study by gene before the 10-site limit applies, so that every site can be reached. | `frontend/src/app/page.tsx` |
| C-21 | H | read | `/export` returns a study's values whatever its licence says: the stored flag `redistribute` (`redistribute_data` in `phoskintime-models`) is never checked, and `/visualize` returns the same values. Harmless on 127.0.0.1; **a hosted instance must gate both.** Fix: a public mode that answers 403 unless the flag is `true`, with a missing flag counting as `false`. | `backend/main.py` |

What **was** verified to work (SQLite, pandas 2.x): `ETLProcessor.process_file` writes studies, time points, PTM
targets and observations; `GET /api/v1/visualize` and `GET /api/v1/export` return them (long and wide format). See
`tests/` and [docs/etl.md](https://github.com/bibymaths/chronosptm/blob/main/docs/etl.md).
