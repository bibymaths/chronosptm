# Building the atlas

An atlas snapshot is built in five steps on your own machine and published as a GitHub release. Naming the release in
`atlas/RELEASE` on `main` makes the Pages workflow build the site from it, after checking every sha256, and deploy it
under `/atlas/`. Nothing in the repository holds study data: the export, the snapshot and the release stay outside it.

```
export ──► gather ──► precompute ──► seal ──► pack ──► gh release create ──► atlas/RELEASE on main ──► (Pages workflow) verify, build, deploy
```

Replace `atlas-YYYY-MM-DD` with the date of the snapshot, and `~/atlas-work` with any folder outside the
repository.

## What you need

- this repository, with its own environment: `uv sync --locked --extra dev` (Python 3.12+) or `pixi install`;
- the atlas's environment, Python 3.14 (phoskintime-models 0.2.0 needs it): `uv sync --project atlas --locked`;
- Rust 1.86 or newer for `atlas-build` (`rustup target add wasm32-unknown-unknown` only to build the site locally);
- Node.js 26, and `npm ci` in `atlas/web`: the gather compiles each run's model with the site's sbmlsim-core
  0.106.0 (step 2), and the site is built and tested with it.

## 1. Export the database

```bash
mkdir -p ~/atlas-work
pixi run export-public ~/atlas-work/export      # or: uv run python -m data_pipeline.export_public ~/atlas-work/export
```

This writes only the studies that ChronosPTM's public mode serves: the same licence check as the API, with "not
stated" counting as no. It writes every replicate, with units, value types, conditions, time unit, DOI, source,
licence and canonical ids. There is one Parquet file per table, sorted by canonical id, plus `manifest.json` (schema
and API version, row counts, sha256) and `SHA256SUMS`. The same database always gives the same bytes. The folder must
be new or empty.

## 2. Gather the sources

```bash
git clone --branch v0.2.0 https://github.com/bibymaths/phoskintime-models ~/atlas-work/phoskintime-models
git clone --branch v0.6.0 https://github.com/bibymaths/ptmcurve ~/atlas-work/ptmcurve
cp atlas/gather.example.toml ~/atlas-work/gather.toml            # then fill it in: snapshot name, paths
(cd atlas/web && npm ci)                                         # sbmlsim-core, which compiles each run's model
uv run --project atlas --locked python -m atlas.build gather ~/atlas-work/gather.toml
```

The gather reads only released sources, each pinned by version and commit in `atlas/sources.toml`, and checks every
file against its sha256. It joins them by study key, canonical site and protein id, run id and sha256 into one
snapshot (`atlas/FORMAT.md`):

- the export, unchanged;
- ptmcurve bundles of public studies, and gallery pages whose licence `atlas/sources.toml` names;
- ptmweave networks whose licences allow redistribution;
- public runs of phoskintime-models, through pktmodels' own `licence.load`, `licence.may_publish_bundle` and
  `register.verify`, and only when the run's study is in the public export. For each, the fitted SBML is lifted
  (the parameters the Explorer sets are added, at defaults that leave it as fitted), compiled with sbmlsim-core
  in Node.js (`atlas/web/scripts/compile-model.mjs`) and simulated once, and the result is compared with the run's own
  stored trajectories (`runs/<run_id>/engine/parity.json`). Without Node.js or sbmlsim-core the gather still
  finishes: it warns in one line, and each run's `parity.json` gives the reason;
- ChronosForge release records linked to a public study.

Whatever a licence keeps out is counted in `atlas.json` (`left_out`), without its name. Whatever does not join is
listed there (`joins`) with its reason. A source with nothing in it is an empty section with a sentence.

## 3. Precompute the similarity, change points and distances

```bash
cargo run --release --locked -p atlas-build -- precompute ~/atlas-work/atlas-YYYY-MM-DD
```

`atlas-build` (native: AVX2 on x86-64 where the CPU has it, NEON on aarch64, else scalar; one thread per CPU, or
`--threads N`) reads `similarity/input.json`, resamples every curve onto its own time range at a fixed resolution
(`--resolution 64`), and compares the curves of one pool (one kind and value type) on the range both share
(`--grid 32`, `--min-overlap 0.5`). It writes the rows as 64-byte-aligned float32 files, each curve's `--k 20`
nearest neighbours (`topk.i32`, `topk.f32`), and `similarity/index.json`: the method in words, the pools, the
curves left out and why (flat, one time, times not increasing), the versions and the instruction set used. The same
snapshot gives the same bytes with any thread count and on every instruction set; only the `isa` fields name the
one used. The same command also writes each run's change points (`engine/changepoints.json`),
the runs' distances to the measured data (`runs/distances.json`) and, where a run reproduces, its `engine/sigma.json`
(all in `atlas/FORMAT.md`), and each of these three carries an `isa` field, as `index.json` does.
`atlas-build bench SNAPSHOT` times the kernels on one thread per instruction set.

## 4. Seal and check

```bash
uv run --project atlas --locked python -m atlas.build seal ~/atlas-work/atlas-YYYY-MM-DD
python3 atlas/build/verify.py ~/atlas-work/atlas-YYYY-MM-DD
```

`seal` lists every file in `atlas.json` with its size, sha256 and kind. It writes the snapshot's `CITATION.cff` and
`.zenodo.json` ([Citing a snapshot](citing.md)) and `SHA256SUMS`. It warns over 500 MB and refuses over 900 MB.
Bundles larger than `models.embed_bytes` (50 MB) are linked, not embedded. `verify.py` needs only Python's standard
library.

## 5. Look at it locally (optional)

```bash
bash scripts/build-atlas-wasm.sh
cd atlas/web && npm ci && npm run snapshot -- ~/atlas-work/atlas-YYYY-MM-DD && npm run build && npm run preview
```

## 6. Release

```bash
uv run --project atlas --locked python -m atlas.build pack ~/atlas-work/atlas-YYYY-MM-DD ~/atlas-work/release
gh release create atlas-YYYY-MM-DD ~/atlas-work/release/* --repo bibymaths/chronosptm \
  --title "Atlas snapshot atlas-YYYY-MM-DD" --notes-file ~/atlas-work/release/NOTES.md
```

`pack` writes the release assets: the snapshot as a deterministic `atlas-YYYY-MM-DD.tar.gz`, plus `atlas.json`,
`CITATION.cff`, `zenodo.json`, `NOTES.md` and `SHA256SUMS`.

## 7. Deploy

Publishing the release deploys nothing: the `github-pages` environment takes deployments from `main` only. Name the
release in `atlas/RELEASE`, a one-line file, in a pull request, and merge it:

```bash
echo atlas-YYYY-MM-DD > atlas/RELEASE
```

Every push to `main` then runs the Pages workflow (`.github/workflows/docs-deploy.yml`). It downloads the release,
checks `SHA256SUMS` and then every file against `atlas.json`, builds atlas-core's WebAssembly modules and the site, and deploys the documentation with the atlas under `/atlas/`. A manual
run on `main` takes another release name: `gh workflow run docs-deploy.yml -f atlas_release=atlas-YYYY-MM-DD`.

## An invented snapshot

`atlas/tests/invented.py` writes invented inputs (a database ingested by ChronosPTM and exported by `export_public`, a
ptmcurve bundle, networks, a model registry and ChronosForge releases) and a gather configuration with
`invented = true`. A snapshot built from it says on every page, in every export and first in its release notes that
its data are invented:

```bash
uv run --project atlas --locked python atlas/tests/invented.py ~/atlas-work/invented atlas-YYYY-MM-DD
(cd atlas/web && npm ci)
uv run --project atlas --locked python -m atlas.build gather ~/atlas-work/invented/gather.toml
cargo run --release --locked -p atlas-build -- precompute ~/atlas-work/invented/snapshot
uv run --project atlas --locked python -m atlas.build seal ~/atlas-work/invented/snapshot
uv run --project atlas --locked python -m atlas.build pack ~/atlas-work/invented/snapshot ~/atlas-work/invented/release
```

## Tests

| what | command |
|---|---|
| export | `uv run pytest tests/test_export_public.py` |
| gather, seal, verify, pack, and the engine model of a run | `cd atlas && uv run --locked pytest` (needs Node.js 26 and `npm ci` in `atlas/web`) |
| kernels and precompute (every instruction set the machine has, against scalar) | `cargo test --locked --workspace` |
| kernels on wasm32 (no SIMD, simd128, relaxed SIMD) and the browser modules' bit parity | `bash scripts/test-atlas-wasm.sh` (needs `cargo install wasm-bindgen-cli --version 0.2.130 --locked`) |
| site | `cd atlas/web && npm test && npm run test:e2e` |

CI (`.github/workflows/atlas.yml`) runs them on invented inputs only (`atlas/tests/invented.py`).

The browser tests run six Playwright projects, `<browser>-isolated` (the server sends COOP and COEP) and
`<browser>-plain` (the service worker adds isolation), for Chromium, Firefox and WebKit:
`ATLAS_NON_PUBLIC_NAMES=<demo>/non_public_names.json npx playwright test`. Nothing is retried. Three notes:

- Firefox 159's content process can crash (SIGSEGV) during the accessibility check once a Playwright `expect` has run
  on the page; the accessibility tests therefore open their page with `locator.waitFor` and `waitForFunction`.
- WebKit, isolated, on a GitHub runner: once (2026-12-25, the merge of 0.1.4), `page.goto` never saw the page's load
  event and the test timed out; the rerun passed, and 270 repetitions here did not reproduce it. A failed job uploads
  its traces (`playwright-<browser>`, from `test-results`) to diagnose the next one.
- WebKit needs libmanette, libbacktrace and libhidapi-hidraw. `npx playwright install --with-deps webkit` installs
  them; without root, `PW_WEBKIT_EXECUTABLE` may name a launcher script that loads them from another folder.

`node scripts/measure.mjs` (in `atlas/web`, after `npm run build` over the snapshot it holds) measures Home, a study
and the Explorer of a run, each cold, in each browser, isolated and plain. The options are `--runs`, `--browsers`,
`--study`, `--run` (by default the invented demo snapshot's) and `--out`.
