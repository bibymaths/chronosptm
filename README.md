<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/wordmark-dark.svg">
  <img src="docs/assets/brand/wordmark-light.svg" alt="ChronosPTM" width="480">
</picture>

ChronosPTM is a database and API for time-resolved post-translational modification (PTM) data. It loads quantitative
series, converts them to log2 fold change over time, and serves them over REST. This repository holds the API (FastAPI and
PostgreSQL), the ETL engine and a Next.js frontend.

[![ci](https://github.com/bibymaths/chronosptm/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/bibymaths/chronosptm/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-bibymaths.github.io%2Fchronosptm-1f2a44)](https://bibymaths.github.io/chronosptm/)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-1f2a44)](https://github.com/bibymaths/chronosptm/blob/main/LICENSE)

**Documentation: <https://bibymaths.github.io/chronosptm/>**

<!-- --8<-- [start:status] -->
**Status: functional but untested. This is a research prototype.** It runs, and automated tests cover the ETL, ingest, the
API and the migrations with invented data. Nobody has checked its results independently. What is known to be wrong is
listed in
[KNOWN_ISSUES](https://github.com/bibymaths/chronosptm/blob/main/KNOWN_ISSUES.md).

**Data statement.** This repository redistributes no study data; curated data stay under their publishers' licences. See
[data licensing](https://github.com/bibymaths/chronosptm/blob/main/docs/data-licensing.md) (not legal advice).
<!-- --8<-- [end:status] -->

## Quick start

You need [pixi](https://pixi.sh), which installs Python 3.12 and Node.js 26 for this folder only: no Docker, no root. The
database is one SQLite file, `data/chronosptm.db`.

```bash
git clone https://github.com/bibymaths/chronosptm.git && cd chronosptm
pixi install
pixi run migrate                            # create the tables
pixi run serve                              # the API; the next lines in a second terminal
curl http://127.0.0.1:8000/health           # {"status":"ok",...}
pixi run python backend/seed.py             # optional: invented demo data
pixi run frontend                           # the page
```

The API is at <http://127.0.0.1:8000> (interactive docs at `/docs`) and the frontend at <http://127.0.0.1:3000>. Both are
reachable from this machine only, and the API has no login. `pixi run backup FILE` and `pixi run archive FOLDER` keep
copies of the database.

| to do | read |
|---|---|
| install, start and stop, migrate, back up, archive, move from the Docker setup | [Running without Docker](docs/running_without_docker.md) |
| load a study | [Ingesting a study pack](docs/ingesting_a_study_pack.md) |
| use the endpoints (`/studies`, `/search`, `/visualize`, `/export`) | [API](docs/api.md) |
| see the components, versions and folders | [Architecture](docs/architecture.md) |
| run the tests, change the code | [Development](docs/development.md) |

<!-- --8<-- [start:ecosystem] -->
## Ecosystem

These repositories take a published time course to a fitted model that can be opened and checked:

| repository | role |
|---|---|
| [chronosptm](https://github.com/bibymaths/chronosptm) | data service: stores curated PTM time series with their source and licence, and serves them over an API |
| [phoskintime](https://github.com/bibymaths/phoskintime) | modelling library: builds a model, fits it and writes a run bundle |
| [phoskintime-ude](https://github.com/bibymaths/phoskintime-ude) ([doi](https://doi.org/10.5281/zenodo.25448816)) | finds what a fitted model misses, with its parameters frozen |
| [phoskintime-models](https://github.com/bibymaths/phoskintime-models) | the `pkt-models` kit that connects the others, and the register of fitted models |
| [phoskintime-vis](https://github.com/BioVisForge/phoskintime-vis) | offline viewer for run bundles |

The order of work: curated series → study pack → chronosptm → fetch → phoskintime fit → run bundle → registration and viewer.
Study data stay under their publishers' licences; the code licence of a repository does not cover them.
<!-- --8<-- [end:ecosystem] -->

## Contributing, citing, licence

- [CONTRIBUTING](CONTRIBUTING.md): no real or paper-derived data, ever. Also [CODE_OF_CONDUCT](CODE_OF_CONDUCT.md),
  [CHANGELOG](CHANGELOG.md) and [ROADMAP](ROADMAP.md).
- [SECURITY](SECURITY.md): report vulnerabilities privately.
- [CITATION.cff](CITATION.cff): cite the original studies too.
- Code is MIT ([LICENSE](LICENSE)). Study data keeps the licence of its source: [DATA_LICENSE](DATA_LICENSE.md),
  [TERMS_OF_USE](TERMS_OF_USE.md), [THIRD_PARTY](THIRD_PARTY.md).
