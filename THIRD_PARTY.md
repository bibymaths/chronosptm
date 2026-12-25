# Third-party material

ChronosPTM is MIT-licensed ([LICENSE](LICENSE)). The following are used, not redistributed here; they are installed
from their own distributions under their own licences:

| component | use |
|---|---|
| FastAPI, Uvicorn, Starlette | API server |
| SQLAlchemy, Alembic, psycopg2 | database layer and migrations |
| SQLite | default database (in Python's standard library) |
| PostgreSQL | optional database |
| pyarrow | Parquet files of `archive` |
| pixi, conda-forge | Python and Node.js without Docker or root |
| pandas, NumPy | ETL |
| DVC | versioning of study data folders |
| Next.js, React, Tailwind CSS | frontend |

## Copied into the atlas (`atlas/`)

The atlas copies files from other projects of the ecosystem where that is quicker than writing them again. Each keeps
its notice; the licence texts are in [atlas/LICENSES/](atlas/LICENSES/). Every copied file is listed here with its
origin and the commit it was copied from.

| file here | origin (repository, path) | tag, commit | licence |
|---|---|---|---|
| `atlas/tests/fixtures/study_reference.pkt.zip` | BioVisForge/phoskintime-vis, `tests/fixtures/upstream-1.7/study_reference.pkt.zip` (written by PhosKinTime on its synthetic study; invented values) | v0.6.0, e6263a3b8163899a9e857c7a75c7bf3b79773404 | BSD-3-Clause, © 2026 BioVisForge ([text](atlas/LICENSES/phoskintime-vis.txt)) |
| `atlas/tests/fixtures/example.kinopt.zip` | BioVisForge/kinopt-vis, `tests/fixtures/1.1/example.kinopt.zip` (written by KinOpt on invented data) | v0.12.0, 3d99228b6a05a2cafe4905691efc8b2ab55c4e83 | BSD-3-Clause, © 2026 Abhinav Mishra ([text](atlas/LICENSES/kinopt-vis.txt)) |
| `crates/atlas-core/tests/parity.rs` (the `Rng` SplitMix64 generator) | bibymaths/alignwave, `crates/alignwave-core/tests/kernel_simd.rs` | v0.1.0, 6efffdedec4e36e7e1b41f4ee7a652b83284ed32 | MIT, © 2026 Abhinav Mishra ([text](atlas/LICENSES/alignwave.txt)) |
| `crates/atlas-core/src/lanes/{avx2,neon,wasm}.rs` (adapted: the ISA token and `#[target_feature]` entry pattern) | bibymaths/alignwave, `crates/alignwave-core/src/dp/kernel/{avx2,neon,simd128}.rs` | v0.1.0, 6efffdedec4e36e7e1b41f4ee7a652b83284ed32 | MIT, © 2026 Abhinav Mishra ([text](atlas/LICENSES/alignwave.txt)) |
| `crates/atlas-core/src/wasm_abi.rs` (adapted: the alloc/free exports) | bibymaths/ptmcurve, `ptmcurve-wasm/src/lib.rs` | v0.6.0, fbd3979c074ffd6564ba7d063a6e5496ba0c0e5e | BSD-3-Clause, © 2025 Abhinav Mishra ([text](atlas/LICENSES/ptmcurve.txt)) |
| `atlas/tests/fixtures/synthetic-study.tfopt.zip` | BioVisForge/tfopt-vis, `tests/fixtures/v1.1/synthetic-study.tfopt.zip` (written by TFOpt on invented data) | v0.3.0, ad20baaa6a244b830512a1838f59b5a20520c6af | BSD-3-Clause, © 2026 Abhinav Mishra ([text](atlas/LICENSES/tfopt-vis.txt)) |

The atlas's Python environment ([atlas/pyproject.toml](atlas/pyproject.toml)) installs phoskintime-models 0.2.0
(BSD-3-Clause), ptmcurve 0.6.0 (BSD-3-Clause), ptmweave 0.5.0 and PyYAML from their own distributions; nothing of
them is copied.

## Study data and papers

Publications, supplementary files, figures and the numerical values in the database belong to their authors and
publishers. They are **not** under the MIT licence; see [DATA_LICENSE.md](DATA_LICENSE.md).

Check the exact licence of each dependency in its distribution (`pip show`, `npm ls`) before redistributing a build
or container image.
