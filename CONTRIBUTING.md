# Contributing to ChronosPTM

Thank you for your interest in contributing. ChronosPTM is research software: a curated database of time-resolved
post-translational-modification (PTM) series, an ETL engine that normalises them, and an API. This guide covers
setup, the change process, and what is expected of both code and data contributions.

---

## The one rule without exceptions: no real or paper-derived data

Never put real, private or paper-derived data in a commit, an issue, a pull request or a comment. That covers values, tables,
figures, digitized points and rounded readings ("about 40"), whatever the licence of the paper. Use invented numbers and label
them as invented. Everything in a public repository stays in its history.

## What is welcome

- Documentation, tests and bug fixes: open a pull request.
- Changes to ETL, schema or API code, or to how values are computed, are reviewed by the owner. Open an issue first.

One person maintains this project, so a review can take a while.

---

## Getting started

```bash
git clone https://github.com/bibymaths/chronosptm.git
cd chronosptm
uv sync --locked --extra dev --python 3.14     # Python 3.12+ is required
uv run --locked --extra dev pytest
```

The unit tests need no database; `pixi run test` runs them too. To run ChronosPTM see
[docs/running_without_docker.md](docs/running_without_docker.md); for more on development see
[docs/development.md](docs/development.md).

> **pandas:** version 2.1 or later, including 3; CI runs the suite on both major versions.

## Private values (maintainer)

Values that must never be committed go into `~/.config/pkt/denylist.txt` (mode 600), one per line. A pre-commit hook
refuses staged files that contain one of them. Without that file the hook says it was skipped. To keep the list elsewhere
outside the repository, set `CHRONOSPTM_DENYLIST` to its path. Install the hooks once per clone:

```bash
uvx pre-commit install
```

## Branch naming

`fix/…`, `feat/…`, `docs/…`, `refactor/…`, `ci/…`.

## Commit style

Concise, imperative: `fix: …`, `feat: …`, `docs: …`, `test: …`.

## Pull requests

1. Fork and branch from `main`.
2. `pytest` passes; add or update tests for changed behaviour.
3. Update `docs/` and `CHANGELOG.md` when behaviour visible to users changes.
4. Fill in the PR template and link the issue.

### Checklist

- [ ] Tests pass
- [ ] No secrets, `.env` files, credentials or local absolute paths are committed
- [ ] No papers, supplements or figure images are committed (see below)
- [ ] Schema changes come with an Alembic migration
- [ ] Docs and changelog updated if behaviour changed

---

## Scientific-code expectations

- **Deterministic**: tests and examples give the same output on every run.
- **Units and shapes are stated**: time values are in the study's `time_unit` (the ingest script currently fixes
  `hours`); stored values are **log2 fold change relative to the earliest time point, which is not stored**.
- **No silent data changes**: imputation, filtering and renaming must be flagged in the output or documented, never
  hidden. Imputed values are flagged `is_imputed`; consumers decide whether to use them.
- **No hard-coded absolute paths** (the ingest script's `/app/assets` is a known exception, see KNOWN_ISSUES).

## New or corrected studies

Study data are **not** contributed through this repository. They are kept in a private database, with the provenance and
licence of each study, under the rules in [docs/data-licensing.md](docs/data-licensing.md).

To propose a study or report a wrong value, use the data issue form: give the DOI and say where the problem is, without
quoting values. Corrections of stored values are made by the owner.

## Dependency policy

Declare runtime dependencies in `pyproject.toml` intentionally, then run `uv lock` and `pixi lock`; avoid adding unpinned
or unused packages.

## Documentation

Public functions get NumPy-style docstrings. Update the relevant page under `docs/` when behaviour changes.

## Reporting issues

Use the issue templates: bug report, feature request, documentation, or data correction. For security problems see
[SECURITY.md](SECURITY.md); do not open a public issue.
