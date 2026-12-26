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
| `atlas/build/engine.py` (the function `sid`, unchanged: the SBML ids PhosKinTime writes for a gene, kinase or site) | bibymaths/phoskintime, `phoskintime/networkmodel/exchange/sbml.py` | v0.8.0, 64c8f8664c6968a1486483a719035a92fdac0126 | BSD-3-Clause, © 2025 Abhinav Mishra ([text](atlas/LICENSES/phoskintime.txt)) |
| `crates/atlas-core/src/changepoint/{mod,lanes}.rs` (adapted: the change-point detector `cpdust` without its C ABI, its candidate loops recast for SIMD lanes); in `crates/atlas-core/tests/changepoint.rs`, its tests `ramps_merge_plateaus_do_not` and `solvers_agree` and the module `e1` (the solvers as first adapted); in `crates/atlas-build/src/bench.rs`, its test generators `lcg` and `normal` | bibymaths/phoskintime, `rust/cpdust/src/lib.rs` | v0.8.0, 64c8f8664c6968a1486483a719035a92fdac0126 | BSD-3-Clause, © 2025 Abhinav Mishra ([text](atlas/LICENSES/phoskintime.txt), [the crate's copy](crates/atlas-core/LICENSES/BSD-3-Clause-phoskintime.txt)) |
| `crates/atlas-core/src/ln.rs` (adapted: the function `log` and its constants, every NaN written as one, and the same computation recast on SIMD lanes; the series of its R for the σ kernel); in `crates/atlas-core/tests/ln.rs`, the module `origin` (`log` unchanged but for its `no_panic` attribute) | rust-lang/compiler-builtins, `libm/src/math/log.rs` (the crate libm 0.2.16 from crates.io; from musl's `log.c` and FreeBSD msun's `e_log.c`, the fdlibm of Sun Microsystems) | libm 0.2.16, dfd2203a4d6110820ad7bb65cafe1bf331a03a3d | MIT, © 2018 Jorge Aparicio, portions © 2005-2020 Rich Felker, et al. ([text](atlas/LICENSES/libm.txt)); the file keeps Sun Microsystems' notice (© 1993, "Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved") |
| `atlas/web/src/vendor/livegraph/{viewer.js,viewer.css}` (viewer.js patched for Zen mode, every patch listed in `CHANGES.md` beside it with the sha256 it leaves; viewer.css unchanged) | livegraph 1.0.0 by Aditya Mishra, a zip supplied by the user on 2026-12-25 (`livegraph.zip`), `livegraph/viewer/{viewer.js,viewer.css}` | no repository: the zip, sha256 c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51 | MIT, © 2026 Aditya Mishra ([text](atlas/web/src/vendor/livegraph/LICENSE)) |
| `crates/atlas-core/src/force.rs` (adapted: the iterations of the function `relayout`, as the force-layout kernel of Zen mode; the viewer keeps the seeding, the camera and the drawing) | livegraph 1.0.0 by Aditya Mishra, the same zip (sha256 `c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51`), `livegraph/viewer/viewer.js`, the function `relayout` | no repository: the zip | MIT, © 2026 Aditya Mishra ([text](atlas/web/src/vendor/livegraph/LICENSE)) |
| `docs/superpowers/mockups/2026-12-25-explore-the-model-v4-livegraph/{viewer.js,viewer.css}` (patched for the mockup; the atlas site does not ship it, the docs site publishes it) | livegraph 1.0.0 by Aditya Mishra, the same zip (sha256 `c619132138e3a9ade9527c8f3a037753169977d37338a3fe0e2a4ff1897cdd51`), `livegraph/viewer/{viewer.js,viewer.css}` | no repository: the zip | MIT, © 2026 Aditya Mishra ([text](docs/superpowers/mockups/2026-12-25-explore-the-model-v4-livegraph/LICENSE), beside the copy) |
| every file under `atlas/web/src/vendor/pkv/` (196 files: listed one by one, with whether each changed, in [atlas/web/COPIED.md](atlas/web/COPIED.md)) | BioVisForge/phoskintime-vis, the same paths under `src/` (and `contracts/`, `THIRD_PARTY.md`, `LICENSE`) | v0.6.0, e6263a3b8163899a9e857c7a75c7bf3b79773404 | BSD-3-Clause, © 2026 BioVisForge ([text](atlas/LICENSES/phoskintime-vis.txt)); its two fonts SIL Open Font License 1.1, © 2022 The Noto Project Authors (see `atlas/web/src/vendor/pkv/THIRD_PARTY.md`) |
| `atlas/web/scripts/build-validators.mjs`, `atlas/web/src/lib/ui/Palette.svelte` (adapted; listed in [atlas/web/COPIED.md](atlas/web/COPIED.md)) | BioVisForge/phoskintime-vis, `scripts/build-validators.mjs`, `src/lib/ui/CommandPalette.svelte` | v0.6.0, e6263a3b8163899a9e857c7a75c7bf3b79773404 | BSD-3-Clause, © 2026 BioVisForge ([text](atlas/LICENSES/phoskintime-vis.txt)) |
| `atlas/web/src/lib/data/opfs.ts`, `atlas/web/src/lib/platform/caps.ts`, `atlas/web/src/lib/similarity/pool.ts`, `atlas/web/tests/e2e/fixtures.ts` (adapted; listed in [atlas/web/COPIED.md](atlas/web/COPIED.md)) | bibymaths/alignwave, `web/src/lib/{opfs,isolation,pool}.ts`, `web/tests/fixtures.ts` | v0.1.0, 6efffdedec4e36e7e1b41f4ee7a652b83284ed32 | MIT, © 2026 Abhinav Mishra ([text](atlas/LICENSES/alignwave.txt)) |
| `atlas/web/public/sw.js`, `atlas/web/src/lib/platform/sw-register.ts`, `atlas/web/tests/unit/fixtures/sw-v0.1.4.js` (adapted; listed in [atlas/web/COPIED.md](atlas/web/COPIED.md)) | bibymaths/alignwave, `web/public/coi-serviceworker.js` (coi-serviceworker v0.1.7, as vendored there) | v0.1.0, 6efffdedec4e36e7e1b41f4ee7a652b83284ed32 | MIT, © 2021 Guido Zuidhof and contributors (notice kept in each file) |

The atlas's Python environment ([atlas/pyproject.toml](atlas/pyproject.toml)) installs phoskintime-models 0.2.0
(BSD-3-Clause), ptmcurve 0.6.0 (BSD-3-Clause), ptmweave 0.5.0, PyYAML, lxml and NumPy from their own distributions;
nothing of them is copied.

The atlas's site ([atlas/web/package.json](atlas/web/package.json)) installs **sbmlsim-core 0.106.0** (MIT, © 2026
Matthias König, <https://github.com/matthiaskoenig/sbmlsim-core>) from npm. The gather compiles each run's model with
its compiler (`runs/<run_id>/engine/model.wasm` of a snapshot, which contains no third-party code), and its runtime
simulates it. Its runtime (`engine.wasm`, `mathlib.wasm`) links third-party code under its own licences, which
sbmlsim-core's `runtime/THIRD_PARTY.md` lists with their texts: in the modules, the Rust standard library (MIT OR
Apache-2.0); in `engine.wasm`, SUNDIALS 7.9.0 (CVODES, IDA; BSD-3-Clause, commit
312fc0f3684f27209ca9dc9249d194436eb41a7a), a Rust port of AMD 3.3.4 from SuiteSparse v7.14.1 (BSD-3-Clause, commit
e202a5bcef55f5a780c26830ebd6ff13af193baf), the crates serde, serde_json, itoa, rand_core, rand_pcg and thiserror (MIT
OR Apache-2.0), memchr (Unlicense OR MIT) and zmij (MIT), and wasi-libc (Apache-2.0 WITH LLVM-exception OR Apache-2.0
OR MIT, with parts of musl under MIT); in `mathlib.wasm`, libm 0.2.16 (MIT, from musl and the fdlibm of Sun
Microsystems) and `exp`, `log` and `pow` of ARM optimized-routines (MIT OR Apache-2.0 WITH LLVM-exception, used under
MIT; its `pow` is in the solvers of `engine.wasm` too). The site's
`THIRD_PARTY-LICENSES.txt` reproduces sbmlsim-core's LICENSE and that file in full (`atlas/web/scripts/licenses.ts`).
Nothing of sbmlsim-core is copied into this repository.

## Study data and papers

Publications, supplementary files, figures and the numerical values in the database belong to their authors and
publishers. They are **not** under the MIT licence; see [DATA_LICENSE.md](DATA_LICENSE.md).

Check the exact licence of each dependency in its distribution (`pip show`, `npm ls`) before redistributing a build
or container image.
