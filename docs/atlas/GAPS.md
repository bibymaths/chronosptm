# Gaps

What the atlas would need but its sources do not provide, what it computes itself where the tools wrote nothing,
and what it does not compute. Each item says what the atlas does instead.

Every value on the site is named in words on every plot and table: **measured** (ChronosPTM's public export),
**derived** (ptmcurve), **model** (a run's bundle), **simulated by the atlas** and **computed by the atlas**. The
atlas's own values are never mixed with the others, and the atlas states the method, and any assumption, of what it
computes.

## Computed by the atlas

| what | method |
|---|---|
| pairing a run with the measured values | measured − model at each measured time where the run's fitted trajectory (scenario "fit", sample "best", role "observed") has a value at exactly that time. Neither side is interpolated; a null on either side is left out and counted |
| the measured scale of a model value | the same quantity is compared as stored; a model fold change against a measured log2 fold change is compared as log2(value_pred) (a value ≤ 0 is left out). That assumes both are relative to the same baseline: where the run's `fold_change_baseline` and the study's `baseline_time` are both stated and differ, the point is not compared; where either is missing, the assumption is stated as such. Any other pair is not compared |
| distance to measured | Σ (measured − model)² over the points where neither side is missing, with their number; null where nothing was compared, never 0. As fitted and with your change, per entity and in total. The snapshot holds each run's own (`runs/distances.json`) |
| change points | atlas-core's port of PhosKinTime's cpdust, on each curve's own values; a missing value splits a series and no change spans it |
| fold change of a log2 measured value, and Δ of a dose response | 2^value; each dose line minus as fitted at each time, a gap where either is missing |
| similar curves (top k) | each match drawn over the range it was compared on, at the grid points of that comparison; the exact rules are in `atlas/FORMAT.md` |
| the engine model of a run (`runs/<run_id>/engine/`) | the fitted SBML with constant parameters added for the Explorer's experiments, at defaults that leave it as fitted, compiled by sbmlsim-core 0.106.0. Before it is published it is simulated once and compared with the run's stored trajectories (scenario fit, sample best): it reproduces when every point is within 100·(atol + rtol·\|stored\|), with the run's own tolerances. A layer stored in fold change is compared as sim(t)/sim(baseline time); the fixture's largest difference is 2.7e-7, against a bound of 2.2e-6. A run that does not reproduce gets no compiled model: its `engine/` holds `knobs.json`, `parity.json` with `reproduces: false` and the reason, and `lifted.xml`, and nothing the browser could run. A stored series the model has no state for is named in `parity.json`, and the others are still compared |
| inhibiting a kinase over a window | every reference to `ck_K` is multiplied by `1 - atlas_inh_K` while `atlas_ton_K <= t < atlas_toff_K` (a piecewise of time; sbmlsim-core's compiler makes each of its conditions a discontinuity root the solver locates) |
| withdrawing a kinase's stimulus (PhosKinTime's `pulse`) | as PhosKinTime v0.8.0's `docs/Documentation/experiments.md` states it, and as its code (`sim/experiments.py`, `data/conditions.py`) computes it: the drive is its fitted curve before `t_off`, then relaxes back to the unstimulated fold change 1, `1 + (K(t_off) - 1)·exp(-(t - t_off)/tau)`. The task's brief wrote `K(t_off)·exp(...)`, which relaxes to 0; the documentation wins. PhosKinTime requires `tau > 0`; the atlas takes `tau = 0` as its limit, a drop to 1 at `t_off` |
| removing an edge | its weight (`atlas_w_K__S`, `atlas_w_TF__G`) is set to 0; everything else is held as fitted. PhosKinTime's `remove_edge` can also renormalise a gene's TF input over the edges left; the atlas does not offer that |
| a kinase's knockout | `ck_K = 0`: a site that only K phosphorylates gets no inflow, and its phosphorylated form decays from its fitted initial value, `X(0)·exp(-(E + D + Dp)·t)`; it is not 0 at every t > 0 |
| the entropy production rate σ (Zen mode's Flow view) | σ = Σ over pairs of (J⁺ − J⁻)·ln(J⁺/J⁻), from the engine's reaction rates, with opposite reactions paired as each other's reverse (transcription and mRNA decay, translation and protein decay, phosphorylation and dephosphorylation; phospho-decay has no opposite and is left out). A term with one rate at or below the solver's atol is the lower bound 2(J⁺ − J⁻)²/(J⁺ + J⁻), marked "≥"; with both there it is 0; a missing term is never counted as 0. Labelled "σ, opposite reactions paired (computed by the atlas)"; the rules and references are in [σ, the entropy production rate](index.md#the-entropy-production-rate) |
| Zen mode's node sizes | each node's values (as fitted, your change, measured), on fold change, divided by that node's own as-fitted peak (its largest value as fitted); a value above the fit is drawn up to 1.5× the peak and no further. A node whose as-fitted values are never above 0 has no peak and draws no layer. A missing value draws nothing, never 0 |
| Zen mode's measured layer | at each measured time, the mean of a node's replicates on fold change (as the cards read them), and their SD (n − 1) where there are two or more, labelled so; between two samples a straight line, only between the first and the last measurement. Nothing is imputed |

## Missing in the sources

| gap | what the atlas does instead |
|---|---|
| ChronosPTM studies had no citation field, only `doi` and `source` | `metadata.json` now takes an optional `citation`, which the public export and the site show; a study ingested without one shows its DOI and source and says that no citation was given (the API 1.3 response is unchanged) |
| ChronosForge's study record has no licence | a release is shown only when the gather configuration links it to a public ChronosPTM study, whose licence then holds |
| ptmcurve's gallery pages state no licence; ptmcurve's benchmark reports state them in prose | `atlas/sources.toml` names a page's licence with the report it is taken from and that file's sha256, which the gather checks. PXD054441 is in (CC0 on PRIDE; deposited tables without normalisation or imputation). PXD000293 (no CC licence), PXD043370 (imputation unresolved), PXD043599 and PXD058852 (the authors' imputed fold changes) are left out, each with that reason |
| a gallery page's site ids are its input's own (`Q13233_S292`), not ptmweave canonical ids | the page is kept in the snapshot and listed as a join failure in `atlas.json`; the site shows no page of its own for it. Turning such an id into a canonical one would mean assuming the modification and skipping ptmweave's check against the sequence |
| a ptmcurve bundle has no manifest of its own files | the gather records the sha256 of every bundle file it reads; the configuration can pin them |
| phoskintime-models 0.2.0 registers no public run | the runs section of a real snapshot is empty, with that sentence |
| finished runs that are not registered (for example the small TGF-β sub-network runs, PhosKinTime 0.7.4, four mechanisms each) | not in the atlas. A run reaches it only when: its study is ingested into ChronosPTM with a licence that allows serving the values; it is registered as public in a released phoskintime-models version, with a licence record that allows the bundle (`pktmodels register` refuses a bundle that names a home folder, so it is fitted again from a neutral folder); and that version is pinned in `atlas/sources.toml`. The atlas never writes a licence record itself |
| phoskintime-vis cannot open a bundle by URL | the Model card gives the bundle to download (or the registry's released file) and links the viewer's public demo page |
| a model state that is not a measured entity of its study (an unobserved TF, a state without a canonical id) cannot be linked | it is kept in `runs/trajectories.parquet` with a null `entity_id` and listed as a join failure |
| measured values in ChronosPTM often have no `sigma` | their distances are *unscaled*, and marked so |
| a study's measured data with a time unit the atlas does not convert (anything but seconds, minutes, hours, days) | the gather refuses the input instead of guessing |
| a run's ODE tolerances are only in `provenance/config_resolved.yaml`, under `raw_config` (`ode_abs_tol`, `ode_rel_tol`, `ode_max_steps`); the bundle's tables do not state them | the engine reads them there (or at the file's top) and records where. A run whose configuration states none has null tolerances in `knobs.json`, and its parity uses sbmlsim-core's own defaults (atol 1e-12, rtol 1e-8), which `parity.json` says |
| the bundle labels no parameter, kinase or gene for display | the labels of `knobs.json` are null (a site's label is its psite id) |
| a gene's dephosphorylation rate `E_i` is fitted even when the gene has no site, and then no reaction uses it | it is listed in `knobs.json` with `used: false` and its group's layer: setting it changes nothing |
| a model whose layout is not PhosKinTime's (no `ck_K`, a drive that is not an assignment rule, an edge term that is not one `(number)·driver` equal to the matrix entry) | only what the model has is lifted; each experiment it cannot offer is listed in `knobs.json` (`omitted`) with the reason |
| the models state no free energy of ATP hydrolysis, nor any species' chemical potential, and the atlas reads every reaction as one-way: a phosphorylation and its dephosphorylation form a cycle that ATP hydrolysis drives, not one reversible reaction | the true dissipation (heat output) of a model is not computed: it would need those free energies. σ pairs opposite reactions as each other's reverse and is shown as a model-based estimate, "σ, opposite reactions paired (computed by the atlas)", never as the true heat output |

## What the site does not do

| what | why, and what would close it |
|---|---|
| show KinOpt or TFOpt bundles, or a viewer's panels | their own viewers show them; a run's KinOpt and TFOpt bundles are not gathered |
| refit a model or a curve in the browser | no new fit, no new model and no parameter estimation: a knob sets a value of the fitted model, which is then simulated again; a ptmcurve curve is drawn as the snapshot holds it |
| run an experiment other than PhosKinTime's | the Experiments tab offers inhibit a kinase, knock out a kinase, knock down a gene, remove an interaction, withdraw a stimulus and Preset D5; other changes are made parameter by parameter, within the parameter's bounds |
| hash what the browser stored again | bytes from the network are hashed once before they are shown or stored; the browser's own store is trusted at rest (not re-hashed on read); Data sources labels such reads "from this browser's store, verified when downloaded" |
| a phone or tablet layout | the site is built for windows 1024 px and wider |
| read part of a file | `atlas.json` holds one sha256 per whole file and a byte range cannot be checked against it, so every file is read whole and checked before use (row groups are pruned on the checked bytes). A sha256 per row group or chunk would allow range reads |
| limit the offline caches | the service worker's cache and the OPFS cache keep checked files by sha256 until the browser evicts them; there is no size cap |

## Licence notices

The build writes `THIRD_PARTY-LICENSES.txt` into the site (linked from Home, the other pages' footers and Data
sources): the licences of the repositories it copies from, the SIL OFL 1.1 of its font, every npm package it bundles
with that package's licence text, the notices of atlas-core's adapted code, and sbmlsim-core's licence with its
runtime's third-party notices. A bundled npm package without a licence, or with one outside MIT, BSD, ISC, Apache-2.0,
0BSD, OFL-1.1, Unlicense and Zlib, fails the build. (Zlib is allowed for pako, which jspdf uses for PNG.)

## Not computed (it would be new science)

| what | why not |
|---|---|
| naming the better mechanism, Bayes factors, posterior model probabilities | each model shows its distance to measured, and search opens the closest one; that is not a choice of mechanism, which needs the runs' likelihoods, and the bundles do not hold them |
| an experiment with a new dose of the stimulus or a new initial state | the atlas simulates only the changes its knobs make to the fitted model |
| the Fréchet distance with time, on the site | it needs a `time_scale` that trajsearch 0.2.0 does not give ("a scientific choice"); similar curves use the distance on the shared range |
| a tolerance for "flat" curves | a curve is flat only if all its values are exactly equal; any tolerance would be a scientific choice |
| a noise for model curves | models do not state one; model distances are unscaled |
| imputing missing values, smoothing measured values | never done; a missing value is a gap. Each replicate is its own curve; only Zen mode's dashed ring and node card show the mean of the replicates at each measured time (above) |
| a single licence for a whole snapshot | a snapshot holds data under several licences; `.zenodo.json` then leaves `license` out, to be chosen on Zenodo |

## How the similarity noise is summarised

Where every value of a curve has a stated noise, the atlas summarises it as the root mean square of those noises:
`sigma` for measured values, ptmcurve's `noise_sd` of the used observations for derived curves. That summary is part
of the similarity rules ("distances in noise units where the noise is known"), not a new estimate. A curve with any
value without a noise is unscaled.
