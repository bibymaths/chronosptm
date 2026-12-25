# Gaps

What the atlas would need but its sources do not provide, what it computes itself where the tools wrote nothing,
and what it does not compute. Each item says what the atlas does instead.

Every value on the site is one of four kinds, named in words on every plot and table: **measured** (ChronosPTM's
public export), **derived** (ptmcurve), **model** (a run's bundle) and **computed by the atlas**. The last is never
mixed with the others, and each such panel states its method, and any assumption, next to its numbers.

## Computed by the atlas

| what | method (shown with the numbers) |
|---|---|
| residuals of a run | measured − model at each measured time where the run's fitted trajectory (scenario "fit", sample "best", role "observed") has a value at exactly that time. Neither side is interpolated; a null on either side is left out and counted |
| the measured scale of a model value | the same quantity is compared as stored; a model fold change against a measured log2 fold change is compared as log2(value_pred) (a value ≤ 0 is left out). That assumes both are relative to the same baseline: where the run's `fold_change_baseline` and the study's `baseline_time` are both stated and differ, the point is not compared; where either is missing, the assumption is stated as such. Any other pair is not compared |
| what the model misses | per entity and per layer: n, RSS, RMSE; the worst-fit entities; the sign of the mean residual at each measured time and the longest stretch with one sign |
| rival mechanisms | the other public runs on the same study, overlaid and side by side, on the measured points all of them share: n, RSS, RMSE, and under the assumption of independent Gaussian residuals with one variance (across entities, layers and replicates) AIC = n·ln(RSS/n) + 2k and BIC = n·ln(RSS/n) + k·ln(n), with ΔAIC and ΔBIC. k is counted from the run's parameters table (fitted, not fixed, with bounds that differ); an RSS of 0 or an unknown k gives no value, with a note. Shown with "a comparison under the stated assumption, computed by the atlas; the tools did not rank these runs". Not done: per-layer variances, correlated replicates, AICc |
| "remove kinase X" (KinOpt) and "remove TF X" (TFOpt) | offered only for a target whose estimate equals the sum of the tool's own contributions, within 1e-12·max(1, \|estimate\|) at every time; then "without X" = estimate − X's contribution, every other number held as fitted (no refit, no new model). KinOpt's own knockouts renormalise the weights and the atlas's removal does not: both are shown, labelled, with the difference stated. For TFOpt the atlas's curve, integrated by the trapezoid rule, reproduces TFOpt's own knockout and baseline AUCs (tested to 1e-9) |
| the similarity overlay | the query and its nearest curves resampled onto their shared range, labelled "resampled for comparison (atlas)" |

## Missing in the sources

| gap | what the atlas does instead |
|---|---|
| ChronosPTM studies had no citation field, only `doi` and `source` | `metadata.json` now takes an optional `citation`, which the public export and the site show; a study ingested without one shows its DOI and source and says that no citation was given (the API 1.3 response is unchanged) |
| ChronosForge's study record has no licence | a release is shown only when the gather configuration links it to a public ChronosPTM study, whose licence then holds |
| ptmcurve's gallery pages state no licence; ptmcurve's benchmark reports state them in prose | `atlas/sources.toml` names a page's licence with the report it is taken from and that file's sha256, which the gather checks. PXD054441 is in (CC0 on PRIDE; deposited tables without normalisation or imputation). PXD000293 (no CC licence), PXD043370 (imputation unresolved), PXD043599 and PXD058852 (the authors' imputed fold changes) are left out, each with that reason |
| a gallery page's site ids are its input's own (`Q13233_S292`), not ptmweave canonical ids | the page is shown on its own source page and listed as a join failure; turning such an id into a canonical one would mean assuming the modification and skipping ptmweave's check against the sequence |
| a ptmcurve bundle has no manifest of its own files | the gather records the sha256 of every bundle file it reads; the configuration can pin them |
| phoskintime-models 0.2.0 registers no public run | the runs section of a real snapshot is empty, with that sentence |
| finished runs that are not registered (for example the small TGF-β sub-network runs, PhosKinTime 0.7.4, four mechanisms each) | not in the atlas. A run reaches it only when: its study is ingested into ChronosPTM with a licence that allows serving the values; it is registered as public in a released phoskintime-models version, with a licence record that allows the bundle (`pktmodels register` refuses a bundle that names a home folder, so it is fitted again from a neutral folder); and that version is pinned in `atlas/sources.toml`. The atlas never writes a licence record itself |
| the viewers (phoskintime-vis, kinopt-vis, tfopt-vis) cannot open a bundle by URL | the run page offers the bundle to download and links the viewer's public demo page |
| the viewers have no panels named "rival mechanisms", "in-silico experiments" or "what the model misses" | built by the atlas (above), next to the viewers' own panels; in-silico experiments show the bundle's own knockouts and perturbations tables where it has them, and the additive removals |
| a model state that is not a measured entity of its study (an unobserved TF, a state without a canonical id) cannot be linked | it is kept in `runs/trajectories.parquet` with a null `entity_id` and listed as a join failure |
| measured values in ChronosPTM often have no `sigma` | their distances are *unscaled*, and marked so |
| a study's measured data with a time unit the atlas does not convert (anything but seconds, minutes, hours, days) | the gather refuses the input instead of guessing |
| a KinOpt or TFOpt bundle may state no time unit (TFOpt 0.3.0's synthetic bundle does not) | its contributions keep their times with the unit null and are not converted to minutes; the join list says so |

## What the site does not do

| what | why, and what would close it |
|---|---|
| embed the kinopt-vis and tfopt-vis viewers | the Run page lists a run's KinOpt and TFOpt bundles (sha256, version, tables, download, the viewer's demo link), and the site, kinase, TF and protein pages draw their values from the snapshot's tables and the bundles' own knockout tables. Embedding both viewers would mean copying two more panel registries |
| read part of a file | `atlas.json` holds one sha256 per whole file and a byte range cannot be checked against it, so every file is read whole and checked before use (row groups are pruned on the checked bytes). A sha256 per row group or chunk would allow range reads |
| read Parquet inside DuckDB | this DuckDB-WASM build loads its Parquet reader from DuckDB's extension server, another origin the site never contacts. The SQL page gives DuckDB each table read by the site's own checked reader, in memory, as Arrow: whole numbers as DOUBLE (exact to 2^53), bytes as hex text, nested values as JSON text, dates as ISO text. A self-hosted, pinned extension would remove this copy |
| refit a ptmcurve curve | the Source page recomputes ptmcurve's own posterior (its v0.6.0 module) at the length scale chosen, every other hyperparameter held as fitted. Without ptmcurve's likelihood profile the control spans the fitted value ÷ 32 to × 32, a range the atlas chose, and the page says so |
| limit the offline caches | the service worker's cache and the OPFS cache keep checked files by sha256 until the browser evicts them; there is no size cap |
| units of KinOpt and TFOpt values | the bundles state none, so contributions and estimates are labelled "unit not stated" |
| residuals in the viewer's own panels | the copied phoskintime-vis panels draw from the bundle's own tables, so their residuals are against the bundle's observed values, which can differ from the public export; the atlas's residuals against the export are a separate, labelled section |

## Licence notices the site cannot give in full

The build writes `THIRD_PARTY-LICENSES.txt` into the site (linked from About and every page's footer): the licences of
the repositories it copies from, the SIL OFL 1.1 of its font, every npm package it bundles with that package's licence
text, and the Rust crates compiled into ptmcurve's module. A bundled npm package without a licence, or with one outside
MIT, BSD, ISC, Apache-2.0, 0BSD, OFL-1.1, Unlicense and Zlib, fails the build. (Zlib is allowed for pako, which jspdf
uses for PNG.) What remains:

| gap | what the file says instead |
|---|---|
| DuckDB-WASM's npm package ships no licence file | the LICENSE of the duckdb-wasm and duckdb repositories, read from their main branches on 2026-12-25 and marked so, not from the commit the module was built from |
| the third-party libraries compiled into DuckDB (its `third_party/`) | not reproduced; closing this needs DuckDB's notices at the commit the module was built from |
| eleven Rust crates in ptmcurve's module ship no licence file (argmin, argmin-math, equator, faer-traits, six nano-gemm crates, pulp-wasm-simd-flag) | their licence as their Cargo.toml states it; there is no text or copyright line to reproduce |
| faer contains code derived from Eigen under MPL-2.0 | the notice faer ships is reproduced; the source is faer's published crate. The crate list is regenerated with `node scripts/rust-licenses.mjs` when the ptmcurve tag changes |

## Not computed (it would be new science)

| what | why not |
|---|---|
| naming the better mechanism, Bayes factors, posterior model probabilities | AIC and BIC are shown under their stated assumption (above); the atlas does not declare a winner, and needs the runs' likelihoods, which the bundles do not hold, for anything more |
| an in-silico experiment that needs the model simulated again (a knockout of a state in the ODE, a new dose) | needs PhosKinTime's own solver and the run's full model; the atlas shows only what the bundle holds and the additive removals |
| a default `time_scale` for the Fréchet distance with time | trajsearch 0.2.0 gives none ("a scientific choice"); the user must choose it |
| a tolerance for "flat" curves | a curve is flat only if all its values are exactly equal; any tolerance would be a scientific choice |
| a noise for model curves | models do not state one; model distances are unscaled |
| averaging replicates, imputing missing values, smoothing measured values | never done; each replicate is its own curve, a missing value is a gap |
| a single licence for a whole snapshot | a snapshot holds data under several licences; `.zenodo.json` then leaves `license` out, to be chosen on Zenodo |

## How the similarity noise is summarised

Where every value of a curve has a stated noise, the atlas summarises it as the root mean square of those noises:
`sigma` for measured values, ptmcurve's `noise_sd` of the used observations for derived curves. That summary is part
of the similarity rules ("distances in noise units where the noise is known"), not a new estimate. A curve with any
value without a noise is unscaled.
