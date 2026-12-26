# Atlas snapshot format (`chronosptm-atlas/1`)

The contract between the stages of the atlas. `python -m atlas.build gather` writes a snapshot folder; `atlas-build
precompute` adds `similarity/` and the runs' change points to it; the site (`atlas/web`) reads it from `data/` next to its `index.html`. Every file
of a snapshot is listed in `atlas.json` with its size and sha256; a reader refuses a file whose sha256 differs.

**Change note, 2026-12-26.** The KinOpt and TFOpt companions are no longer gathered: `runs/kinopt_contributions.parquet`,
`runs/tfopt_weights.parquet`, `runs/tfopt_contributions.parquet` and the `companions` field of `runs.json` are gone.
The format id stays `chronosptm-atlas/1`.

Rules that hold for every file:

- **Three kinds of values, never mixed.** `measured` (ChronosPTM's stored values, every replicate), `derived` (ptmcurve's
  posterior curves) and `model` (a fitted model's predictions, from a run bundle). Each table holds one kind, and its
  name and a `kind` field say which. A plot or table names the kind in words.
- **Null is missing**, never zero. Nothing is imputed. Imputed values of the database are not in the snapshot.
- **Times**: every table states its unit. The similarity files are in minutes.
- **Ids**: a site is ptmweave's canonical id `ACCESSION-RESIDUE-POSITION-ptm` (`P04637-S-15-phospho`), a protein its
  UniProt accession. An entity without a canonical id has the export's opaque id `unmapped:…` and is never joined on.
- **Licences**: a study, run or network whose licence does not allow publication is not in the snapshot at all. What
  was left out is counted in `atlas.json`, `joins`, with its reason; its values and names are not written.

## Layout

```
atlas.json                      snapshot manifest (below)
export/                         this repository's public export, unchanged (data_pipeline/export_public.py)
  manifest.json SHA256SUMS studies.parquet conditions.parquet entities.parquet measurements.parquet
derived/                        ptmcurve (kind "derived"), from bundles of the public studies
  sources.json                  one entry per ptmcurve source (below)
  curves.parquet                source_key, study_key, entity_id, condition, time_min, mean, sd, interpolated, extrapolated
  observations.parquet          source_key, study_key, entity_id, condition, replicate, time_min, value, sigma, noise_sd, used
  figures/<source_key>.html     ptmcurve's own figure page, unchanged, if the source has one
network/                        ptmweave networks (ptmweave-network/1)
  sources.json                  one entry per network (below)
  nodes.parquet                 network_key, id, kind, uniprot, gene, residue, position, ptm, in_input
  edges.parquet                 network_key, source_id, target_id, edge_type, sign, score, evidence_class, source_db,
                                db_version, reference, licence
runs/                           registered public runs of phoskintime-models
  runs.json                     one entry per run (below)
  trajectories.parquet          kind "model": run_id, study_key, entity_id (null if it does not join), protein, psite,
                                layer, condition, time_min, value_pred, unit, workflow, scenario, sample_id, role. The
                                bundle's own observed values are not copied here (the measured values are the
                                export's); the rows that repeat a prediction once per observation are written once.
  changepoints-input.json       the stored trajectories atlas-build searches for change points (below)
  distances-input.json          each run's measured values paired with its stored fitted values (below)
  distances.json                each run's distance to the measured data, written by atlas-build precompute (below)
  <run_id>/                     RUN_CARD.json, run_spec.toml, the mechanism file, DATA_LICENSE.md, and the bundle
                                (<bundle>.pkt.zip) when it is at most the embed limit; otherwise runs.json links the
                                registry's released file. A run's KinOpt and TFOpt bundles (.kinopt.zip, .tfopt.zip),
                                if its registry folder keeps them, are not gathered
    model.xml                   the fitted SBML: the bundle's provenance/model/model.xml, unchanged
    petab/v1/, petab/v2/        the bundle's PEtab problems, every file unchanged, if it has them
    engine/                     the model the Explorer simulates (below), when the bundle has a fitted SBML
      lifted.xml                the fitted SBML with the atlas's experiment parameters (atlas_*) added
      model.wasm, model.json    lifted.xml compiled by sbmlsim-core 0.106.0, and its model description
      knobs.json                what the page may set and draw (below)
      parity.json               how the compiled model reproduces the run's stored trajectories (below)
      fitted-fluxes.f64, fluxes.json  the rate of every reaction at the times of the parity simulation (below)
      changepoints.json         where the stored trajectories change, written by atlas-build precompute (below)
      sigma.json                the entropy production rate σ as fitted, written by atlas-build precompute (below)
forge/releases.json             ChronosForge release records (below)
search.json                     the search index (below)
similarity/                     written by atlas-build precompute (below)
```

An empty section is still written: `runs/runs.json` is `{"runs": [], "note": "<sentence>"}` when no public run is
registered, and the same for every section.

## atlas.json

```json
{
  "format": "chronosptm-atlas/1",
  "snapshot": "atlas-2026-12-25",
  "invented": false,
  "sources": {"<name>": {"version": "…", "commit": "…", "sha256": "…", "what": "…"}},
  "viewers": {"phoskintime_vis": {"version": "…", "commit": "…", "repository": "…", "demo": "https://…"}},
  "sections": {"export": {"studies": 3, "entities": 120, "measurements": 4000, "note": null},
               "derived": {…}, "network": {…}, "runs": {…}, "forge": {…}},
  "joins": [{"section": "runs", "item": "<id>", "reason": "…"}],
  "left_out": [{"section": "derived", "count": 2, "reason": "the licence is not stated"}],
  "similarity": {<similarity/index.json without its curves and files>} or null,
  "bytes": 123456,
  "licences": [{"scope": "study", "key": "…", "license": "CC-BY-4.0", "doi": "…", "attribution": "…"}],
  "limits": {"embed_bytes": 52428800, "warn_bytes": 524288000, "max_bytes": 943718400},
  "files": [{"path": "export/measurements.parquet", "bytes": 1234, "sha256": "…", "kind": "measured"}]
}
```

`python -m atlas.build seal <snapshot>` writes `files`, `bytes`, `limits` and `similarity` (after atlas-build) and a
`SHA256SUMS` file; `files` lists every file except `atlas.json` and `SHA256SUMS`, sorted by path. `joins` lists every
public item that did not join, by name, with its reason; nothing that fails to join is dropped silently. `left_out`
counts what a licence keeps out, without its name: a study, run, network or release that may not be published is not
named anywhere in a snapshot. `snapshot` is the release name. `invented` is `true` only when the gather configuration
says every input is invented (`invented = true`, as `atlas/tests/invented.py` writes): the site then says so on every
page and in every export, and the release's notes, CITATION.cff and zenodo.json say so first. `viewers` is the
`[viewers]` table of `atlas/sources.toml`, which holds `phoskintime_vis` only: the Model card links its `demo` page.

## derived/sources.json

```json
{"sources": [{"key": "…", "study_key": "… or null", "origin": "bundle|gallery", "ptmcurve_version": "0.6.0",
  "format_version": 3, "value_type": "log2_fc", "time_unit": "min", "kernel": "matern52", "kernel_label": "…",
  "mean_model": "constant", "warp": {"kind": "identity|log", "offset": 0}, "hyper": {"length_scale": 1.0, "signal_var": 1.0,
  "noise_var": 0.1, "bio_var": 0, "tech_var": 0}, "licence": {…}, "files": [{"path": "…", "sha256": "…"}],
  "figure": "derived/figures/<key>.html or null", "posterior": {"series": {"<entity_id>|<condition>": {"u": [], "y": [],
  "v": [], "b": [], "e": []}}}}], "note": null}
```

`posterior` holds, per series, the inputs of ptmcurve's wasm `posterior` exactly as ptmcurve's own figure page passes
them (warped times `u`, values `y`, known variances `v`, unit labels `b`, `e`, all -1 for none). The site does not
recompute curves: it draws `curves.parquet`. It is present only for sources that carry it.

## network/sources.json

`{"networks": [{"key", "ptmweave_version", "format", "sources": {<ptmweave manifest sources>}, "licences": {…},
"files": [{"path", "sha256"}], "counts": {…}}], "note": null}`

## runs/runs.json

`{"runs": [{"run_id", "study_key", "kind": "fitted|unfitted", "card": {<RUN_CARD.json>}, "bundle": {"file", "bytes",
"sha256", "bundle_schema", "bundle_id", "embedded": true|false, "path": "runs/<run_id>/<file> or null", "url": "… or
null"}, "model": "runs/<run_id>/model.xml or null", "petab_v1": "runs/<run_id>/petab/v1/problem.yaml or null",
"petab_v2": "runs/<run_id>/petab/v2/problem.yaml or null", "engine": "runs/<run_id>/engine or null", "mechanism":
{"file", "sha256", "path"}, "sbml": [{"inside_bundle": "<path>"}], "licence": {…}, "entities": ["<entity_id>"],
"model_entities": ["<id>"], "layers": [<bundle manifest layers>], "producer": {…}, "rivals": ["<run_id>"],
"data_ref": {"records_sha256", "api_version", "n_records", …}}], "note": "…"}`

A run is in the snapshot only if all hold: its card is under `models/` with `visibility` public; `pktmodels.licence.load`
reads its study's licence record (and its measured drive's) and `pktmodels.licence.may_publish_bundle` allows each;
its study (and drive) is in ChronosPTM's public export; `pktmodels.register.verify` reports nothing for its folder and
the registry index is current.

`model`, `petab_v1` and `petab_v2` are copied out of the bundle whether or not the bundle itself is embedded, under
the run's licence gate; each is null when the bundle does not hold that file. A bundle with a member name that has
`..` or an absolute path is refused: the run is left out and listed in `joins`.

`rivals` are the other public runs on the same study key with a different mechanism (a join, not a comparison).

`entities` are the export's entities the run's stored trajectories join to (as `runs/trajectories.parquet` joins
them). `model_entities` are the ids of the genes and kinases of the run's model, as its `engine/knobs.json` lists them
(`genes[].id`, `kinases[].id`), sorted, each once: the Explorer's own entities, a model's TF gene and its kinases among
them, measured or not. It is empty when `engine` is null. The site picks the model an entity opens (an old link, Home's
search) from these two lists, the export's study order and `runs/distances.json`; it reads no `knobs.json` for it.

### runs/<run_id>/engine/

Written by `atlas/build/engine.py` for every run whose bundle holds `provenance/model/model.xml`, under the same licence
gate as `model.xml` (`engine` is null otherwise). The gather compiles with Node.js 26 and the `sbmlsim-core` of
`atlas/web` (`npm ci` there first; `atlas/web/scripts/compile-model.mjs`). `model.wasm`, `model.json`,
`fitted-fluxes.f64` and `fluxes.json` are in `engine/` only when `parity.json` has `reproduces: true`. A model that cannot be lifted, compiled, simulated or
compared (no stored trajectories, a stored series the model has no state for), one that differs from its stored
trajectories, or a machine without Node.js, never fails the gather: `engine/` then holds `knobs.json`, `parity.json`
with `reproduces: false` and its `reason`, and `lifted.xml` if the model was lifted, and nothing the browser could
run. Every file is the same, byte for byte, for the same inputs.

`lifted.xml` is the fitted SBML, edited in its XML DOM, with these constant parameters added. At their defaults the
model is the fitted one:

| parameter | default | what it does |
|---|---|---|
| `atlas_inh_<K>` | 0 | every reference to `ck_<K>` becomes `ck_<K> * (1 - atlas_inh_<K> * piecewise(1, time >= atlas_ton_<K> && time < atlas_toff_<K>, 0))`: the fraction of kinase K's activity inhibited |
| `atlas_ton_<K>`, `atlas_toff_<K>` | 0, 1e300 | the window of that inhibition, in the model's time unit |
| `atlas_pulse_toff_<K>`, `atlas_pulse_tau_<K>` | 1e300, 0 | the stimulus withdrawn (PhosKinTime's `pulse`): the drive `K_<K>` is its fitted curve before `toff`, then `1 + (K_<K>(toff) - 1) * exp(-(time - toff) / tau)`, back to the unstimulated fold change 1; `tau` <= 0 drops it to 1 at `toff` |
| `atlas_w_<K>__<S>` | the W entry | the weight of kinase K in the inflow `S_<S>` of site S, in place of the rule's number |
| `atlas_w_<TF>__<G>` | the TF matrix entry | the weight of TF in the TF input `TFinput_<G>` of gene G, in place of the rule's number |

`<K>`, `<S>`, `<TF>` and `<G>` are the names of the bundle's `tables/matrix_labels.parquet` as PhosKinTime v0.8.0
writes them into SBML ids (`phoskintime.networkmodel.exchange.sbml.sid`, copied into `atlas/build/engine.py`): every
character other than a letter, digit or `_` becomes `_`, runs of `_` collapse to one, and leading and trailing `_` are
stripped, so `TGF-β1` is `TGF_1`, `CK2α` is `CK2` and `ABC_-1` is `ABC_1`. The model's own ids are found the same way
(`sid("ck", K)`, `sid("X", gene, site)`, `sid("S", site)`, `sid("TFinput", G)`, …). Knockdown sets the fitted `A_<gene>` and knockout the
fitted `ck_<K>`. Only what the model has is lifted: a kinase without `ck_<K>`, a drive that is not an assignment rule,
or an edge whose rule has no single `(number) * driver` term equal to the matrix entry gets no parameter, and
`knobs.json` lists it in `omitted` with the reason.

`knobs.json`:

```json
{"parameters": [{"id": "c_k[K1]", "sbml_id": "ck_K1", "layer": "kinase|mrna|protein|phospho", "used": true,
   "label": null, "group": "c_k", "unit": null, "value": 1.2, "lower": 0.001, "upper": 10, "status": "…",
   "identifiability_label": "…", "profile_lower": null, "profile_upper": null}],
 "kinases": [{"id": "K1", "label": null, "ck": "ck_K1", "inh": "atlas_inh_K1", "ton": "atlas_ton_K1",
   "toff": "atlas_toff_K1", "pulse_toff": "atlas_pulse_toff_K1", "pulse_tau": "atlas_pulse_tau_K1"}],
 "genes": [{"id": "P1", "label": null, "A": "A_P1"}],
 "sites": [{"id": "P1_S_5", "gene": "P1", "label": "S_5"}],
 "edges": [{"kind": "kinase-site|tf-gene", "from": "K1", "to": "P1_S_5", "param": "atlas_w_K1__P1_S_5", "value": 1.0}],
 "species": [{"sbml_id": "X_P1_S_5", "kind": "kinase|site|tf|mrna|protein", "entity_id": "… or null"}],
 "omitted": [{"what": "…", "why": "…"}],
 "reaction_pairs": [{"node": "R_P1", "forward": "rx_transcription_P1", "reverse": "rx_mrna_decay_P1"}],
 "unpaired": ["rx_phospho_decay_P1_S_5"],
 "t_end": 240.0, "measured_times": [0.0, 0.5], "time_unit": "min",
 "solver": {"atol": 1e-08, "rtol": 1e-08, "max_steps": 200000, "from": {"atol": "provenance/config_resolved.yaml: …"}}}
```

`parameters` are the rows of the bundle's `tables/parameters.parquet` of scenario `fit`, sample `best` (a bundle
without that table has none, and `omitted` says so), with their
value, bounds, status and profile bounds as the bundle states them; `sbml_id` comes from the bundle's PEtab parameter
table (null if it names none). `layer` is "kinase" for a kinase's parameter, "phospho" for a site's, else the layer of
the first reaction whose rate law uses it (directly or through the assignment rules: its reactants' species, `R_`
mRNA, `P_` protein, `X_` phospho); a parameter no reaction uses takes its group's layer and has `used: false` (setting
it changes nothing). The fitted model's other parameters are the ones its assignment rules compute; no knob sets them.
`species` are what the page draws: a kinase's activity `Kt_<K>`, a site's form `X_<S>`, a TF's input driver, each
gene's mRNA `R_<G>` and total protein `Ptotal_<G>`; `entity_id` is the study's entity it joins to in the public export,
as `runs/trajectories.parquet` joins. `t_end` is the last stored trajectory time and `measured_times` the times of the
observed ones, both of the rows parity compares (scenario `fit`, sample `best`, no condition). `solver` is the run's own `ode_abs_tol`, `ode_rel_tol` and `ode_max_steps` from its
`provenance/config_resolved.yaml` (at its top or in `raw_config`); a value it does not state is null, never invented.
Any field the bundle lacks is null; `label`s are null because the bundle states none.

`reaction_pairs` are the fitted model's opposite reactions, for σ (below). Every reaction is read as one-way (the
SBML `reversible` flag is not read), and two reactions are each other's reverse when the net stoichiometry of one (its
products' stoichiometries minus its reactants'; modifiers are not counted, and a species whose net is 0 is left out)
is exactly the negative of the other's. In the order of `listOfReactions`, each reaction not yet paired takes the
first later one, not yet paired, that is its negative. Of a pair, `forward` is the reaction that produces a species (a
net above 0), the earlier one when both do, and `node` is the first species it produces, in its `listOfProducts`
(null when it produces none). A reaction whose net is empty, or not known (a stoichiometry not stated as a number),
pairs with nothing. `unpaired` lists, in the order of `listOfReactions`, every reaction of no pair. In a PhosKinTime
model, transcription and mRNA decay pair (node `R_<G>`), translation and protein decay (`P_<G>`), and the
phosphorylation and dephosphorylation of a site (`X_<G>_<S>` when the phosphorylation is listed first: both produce a
species); the decay of a phosphorylated form is unpaired.

`parity.json`:

```json
{"reproduces": true, "max_abs_diff": 2.7e-07, "n_compared": 69, "n_failed": 0, "n_missing": 0, "n_unmatched": 0,
 "atol": 1e-08, "rtol": 1e-08, "factor": 100, "rule": "|sim - stored| <= factor * (atol + rtol * |stored|)",
 "reason": null, "worst": {"layer", "protein", "psite", "role", "time", "sim", "stored", "diff", "bound"},
 "series": [{"layer", "protein", "psite", "role", "sbml_id", "scale", "n", "n_failed", "max_abs_diff"}],
 "unmatched": [{"layer", "protein", "psite", "role", "n", "why"}], "compiler": "sbmlsim-compiler 0.106.0",
 "engine": "sbmlsim-core 0.106.0", "tolerances": "<where atol and rtol come from>", "settings": {<sbmlsim-core's>},
 "compared": "<what was compared>"}
```

The compiled `lifted.xml`, at its defaults, is simulated from t = 0 at every stored time and compared with the bundle's
`tables/trajectories.parquet` rows of scenario `fit`, sample `best` and no condition (each (state, time) once): a
site's row with `X_<protein>_<site>`, a protein's with `Ptotal_<protein>`, an mRNA's with `R_<protein>`, and a
prescribed mRNA (a TF's data drive) with `TFD_<protein>`. A layer the bundle manifest states in fold change over a
baseline time is compared as sim(t) / sim(baseline). The run reproduces when every point is within
`100 * (atol + rtol * |stored|)` and every stored point could be compared; the factor is never loosened. A series
that cannot be compared (the model has no state for it, or its baseline is 0) is listed in `unmatched` with the reason,
and the others are still compared. `atol` and
`rtol` are the run's own; when its configuration states none they are sbmlsim-core's own defaults (`atol` 1e-12,
`rtol` 1e-8, those it gives a PEtab problem) and `tolerances` says so.

The parity simulation also reports the rate of every reaction of the model (its `rx_*` ids, selected after the
species compared), at the same times. When the run reproduces, the gather keeps them as `fitted-fluxes.f64`, float64
little-endian, row-major (one row per time, the columns in order; NaN where the simulation gave no value), and
`fluxes.json`, which describes it:

```json
{"format": "chronosptm-atlas-fluxes/1", "kind": "simulated by the atlas (sbmlsim-core 0.106.0)",
 "what": "…", "file": "fitted-fluxes.f64", "dtype": "float64, little-endian", "layout": "…",
 "columns": ["time", "rx_transcription_P1", "…"], "rows": 9, "units": ["min", "1/min", "…"],
 "atol": 1e-08, "rtol": 1e-08}
```

`columns` are `time` and the reactions in the order of `listOfReactions` (those the simulation reports), `rows` the
number of times, `units` model.json's unit of each column (null where it states none), and `atol` and `rtol` the
parity simulation's. Both files have the kind "simulated by the atlas (sbmlsim-core 0.106.0)" in `atlas.json`.

### Change points of the stored trajectories

The gather writes `runs/changepoints-input.json`; it does not call atlas-build. `atlas-build precompute <snapshot>`,
the same command that writes `similarity/`, reads it and writes each listed run's `engine/changepoints.json`. A
snapshot without the input file gets no change points, and that is not an error.

```json
{"format": "chronosptm-atlas-changepoints-input/1",
 "runs": [{"run_id": "…", "time_unit": "min or null", "series": [{"sbml_id": "X_P1_S_5", "entity_id": "… or null",
   "scenario": "fit", "times": [0.0, 0.5, 1.0], "values": [1.0, null, 2.1]}]}]}
```

A run is listed when it has `engine/knobs.json`; `time_unit` is that file's. There is one series per species of
`knobs.json`, in its order, and per scenario, from the rows of the bundle's `tables/trajectories.parquet` of sample
`best` with no condition, matched to the species as parity matches them (below). A species with no stored row (a
kinase's activity) has no series. `times` are the bundle's, in the run's unit (`runs/trajectories.parquet` holds the
same points in minutes), ascending; `values` are the stored `value_pred`, and a missing one stays null.

`runs/<run_id>/engine/changepoints.json`:

```json
{"format": "chronosptm-atlas-changepoints/1", "isa": "avx2", "floor": 0.1, "penalty": "mbic", "time_unit": "min",
 "series": [{"sbml_id": "X_P1_S_5", "scenario": "fit", "changes": [[5.0, 1.0, 15.0]]},
            {"sbml_id": "R_P1", "scenario": "fit", "changes": [[60.0, 60.0, 60.0]], "gaps": 1},
            {"sbml_id": "R_P2", "scenario": "fit", "changes": [], "skipped": "no run of 3 or more finite points",
             "gaps": 2}]}
```

Each change is `[at_time, from_time, to_time]`: the first stored time after the change, and the first and last times it
spans (all three the same for a single step; a ramp spans several). The detector is atlas-core's port of PhosKinTime's
cpdust (MBIC penalty, noise floor `floor` as a fraction of the series' range). `isa` names the instruction set that
ran; every instruction set gives the same bytes otherwise.

Nothing is imputed. A missing or non-finite value splits a series: each run of consecutive finite values with 3 or
more points is searched on its own, and no change spans a gap. A shorter run gives no change; so does a run whose noise
estimate is not finite (two consecutive values near ±1.8 × 10³⁰⁸ whose difference overflows float64), or whose range
or sum overflows. `gaps`, present when
there is one, counts the stretches of missing or non-finite values. A series with nothing to search has `changes: []`
and `skipped` with the reason in words: fewer than 3 points, times that do not strictly increase, or no run of 3 or
more finite points. The site labels these "change point (computed by the atlas, cpdust)".

### Distance to measured

The gather writes `runs/distances-input.json`; `atlas-build precompute <snapshot>` reads it and writes
`runs/distances.json`, the residual sum of squares of every run against its study's measured values, which the Model
page's run switcher shows without computing it in the page. A snapshot without the input file gets no
distances, and that is not an error.

```json
{"format": "chronosptm-atlas-distances-input/1",
 "runs": [{"run_id": "…", "study_key": "…",
   "left_out": [{"reason": "the measured value is null (missing)", "count": 2}],
   "entities": [{"entity_id": "…", "entity_kind": "ptm_site", "times": [0.0, 15.0, 30.0],
     "measured": [0.0, 0.93, 1.2], "model": [0.0, 1.01, null],
     "left_out": [{"reason": "the run’s value at this time is null", "count": 1}]}]}]}
```

Every run of `runs/runs.json` is listed, in its order. The pairs follow the site's residual rules
(`atlas/web/src/lib/compute/residuals.ts`; the gather's `atlas/build/residuals.py` is the same rules in Python, and a
test of the site checks the two give the same numbers on the demo snapshot). A measured value of the run's study
(`export/measurements.parquet`) is paired with the run's stored value (`runs/trajectories.parquet`) of the same entity,
condition and time exactly (minutes, to 1e-9; never interpolated), from the fitted trajectory only: scenario `fit` (or
none), the run's best sample, role `observed`, the layer joined to the entity kind (phospho to ptm_site, protein to
protein, rna and mrna to transcript). They are compared on the measured scale: the same quantity as stored, or a log2
fold change against log2 of the model's fold change, when the run's baseline (`fold_change_baseline` of its layer in
`runs.json`) and the study's (`baseline_time`) are not stated to differ. `measured` is the measured value and `model`
the model's on that scale, the two of equal length, in the order of the measured rows; `times` are the measured times in
minutes. A point whose model side is missing (the stored value is null or not finite, or a fold change of 0 or less has
no log2) has `model` null: it is listed, left out of the sum and counted. A measured value that cannot be paired is not
listed and is counted with its reason, in residuals.ts's words: the measured value is null; it is not finite (NaN or an
infinity); its time unit is not minutes; the run has no fitted value there; the run stores more than one value there;
the two are not a pair of scales the atlas compares; the two baselines differ. Every number listed is finite. The rules,
every reason among them, are checked in both languages against one invented fixture
(`atlas/tests/fixtures/residuals-pairing.json`). `left_out` (of a run and of each entity) counts the reasons, sorted by
reason. An entity is listed when the run's fitted, observed trajectories hold it and its study measured it; a measured
value of an entity the run does not hold is counted in the run's `left_out` only.

`runs/distances.json`:

```json
{"format": "chronosptm-atlas-distances/1", "isa": "avx2",
 "runs": [{"run_id": "…", "study_key": "…", "total": {"rss": 0.0148, "n": 2, "left_out": [{"reason": "…", "count": 3}]},
   "entities": [{"entity_id": "…", "entity_kind": "ptm_site", "rss": 0.0064, "n": 2, "left_out": […]}]}]}
```

`rss` is Σ (measured − model)² over the entity's listed points where neither side is null, and `n` how many points
that is; `total` sums every listed point of the run, all its entities as one series in the order listed. `rss` is null
when `n` is 0 (nothing was compared; it is never 0 for "nothing"). The `left_out` lists are the input's. The sums are
atlas-core's `rss_batch` (below); `isa` names the instruction set that ran, and every instruction set gives the same
bytes otherwise. The site labels these "computed by the atlas (distance to measured)".

### Entropy production rate σ

`atlas-build precompute <snapshot>` reads the fluxes of every run whose `engine/` holds `fluxes.json` (the run
reproduces) and the pairs of its `knobs.json`, and writes `engine/sigma.json`, the entropy production rate σ of the
model as fitted, at the times of the parity simulation. A run without `fluxes.json` gets no σ (a `sigma.json` an
earlier precompute left there is removed), and that is not an error.

`runs/<run_id>/engine/sigma.json`:

```json
{"format": "chronosptm-atlas-sigma/1", "label": "σ, opposite reactions paired (computed by the atlas)",
 "unit": "k_B/min", "isa": "avx2", "atol": 1e-08, "fluxes": "fitted-fluxes.f64",
 "t": [0.0, 5.0, 10.0], "total": [0.012, 0.009, null], "bound": [false, true, false], "missing": [0, 2, 9],
 "n_pairs": 9,
 "nodes": [{"node": "R_P1", "forward": "rx_transcription_P1", "reverse": "rx_mrna_decay_P1",
   "value": [0.0013, null, null], "bound": [false, false, false]}],
 "unpaired": ["rx_phospho_decay_P1_S_5"]}
```

Each pair of `reaction_pairs` contributes the term (J⁺ − J⁻) · ln(J⁺ / J⁻) at each time, J⁺ the rate of its `forward`
reaction and J⁻ of its `reverse` (atlas-core's `sigma_terms`, below, with the parity simulation's `atol`), in k_B
times the reactions' rate unit. `unit` comes from the `units` of `fluxes.json`: when every paired reaction (forward and
reverse) states the same rate unit, it is k_B times that unit, `k_B/min` for `1/min` (`k_B/<x>` for `1/<x>`, and
`k_B·<unit>` for any other); when two disagree, or one states none (or the simulation did not report the reaction),
or there is no pair, `unit` is null, and the readout says "in the model's units". `nodes` lists the pairs in the order
of `reaction_pairs`, with each term (`value`) and whether it is a lower bound (`bound`: one of the two rates is at or
below `atol`, where the logarithm is not resolved; a negative rate there counts as zero). `total` is σ, the sum of the
terms at each time (`sigma_total`); `missing` counts the terms left out of it (null: a rate the simulation did not
give, a reaction it did not report, or a term too large to hold, whose rates are near 10³⁰⁸ or 10³⁰⁸ apart). A missing
term is never counted as zero: every term is at least 0, so the sum of the terms present is a lower bound, and `bound`
is true when a term is missing or any term summed is a bound: σ is then at least `total` (shown "σ ≥ … (n terms
missing)"). When every term of a time is missing, σ at that time is missing: `total` is null (never 0) and `bound`
false. With no pair at all, every `total` is null. Where the terms present add up to more than a float64 holds,
`total` is null too, with `bound` false and `missing` below `n_pairs` (shown "σ missing (too large to add up)"). A
null `value` is always counted in `missing`. Nothing is imputed. The reactions of `unpaired` are
not in σ. `isa` names the instruction set that ran; every instruction set gives the same bytes otherwise. The site and
`atlas.json` label these "σ, opposite reactions paired (computed by the atlas)".

The site reads it with `sigmaStored` (`atlas/web/src/lib/zen/sigma.ts`), for Zen mode's σ where the browser cannot
run the engine, into the shape of the σ it computes for a simulation (`sigmaWith`, the same kernels, so the same bits
for the same rates). A file of another `format`, or whose series are not `n_pairs` pairs (`nodes`) at the times of
`t`, is refused. A null is missing. `total`, `bound`, `missing` and `unit` are taken as they are. Each pair's term
goes to its node as Zen draws it (translation's pair, on `P_<G>`, to the total protein `Ptotal_<G>`; a pair with a
null `node` counts in `total` only), and the terms of two pairs on one node are summed by the rules of `total`, a
sum too large for a float64 being missing.

## forge/releases.json

`{"releases": [{"key", "study_key", "study": {"id", "file", "accessions": {"pride", "geo", "sra", "doi"}},
"schema_version", "project_id", "dataset_id", "analysis_id", "pipeline_version", "git_commit", "software": {…},
"status", "steps": [{"step", "engine", "commands", "params", "versions", "input_sha256", "profile", "status", …}],
"files": [{"path", "size_bytes", "sha256", "category"}], "record_sha256": {"provenance.yaml", "run_manifest.json"},
"note"}], "note": "…"}`

ChronosForge's study record has no licence, so a release is in the snapshot only when the gather configuration links it
to a study key of the public export (`study_key`), whose licence then holds. The operator, the output folder and the
scheduler job are not copied; a home folder in a command or path becomes `~`.

## search.json

`{"entries": [[kind, id, label, terms]]}` where kind is one of `site protein study run kinase tf doi`, id the
page key (`site/<entity_id>`, `protein/<accession>`, `study/<study_key>`, `run/<run_id>`, `kinase/<node id>`,
`tf/<node id>`, `source/<derived source key>` for a ptmcurve gallery page), label the text shown and terms a space-separated string of everything that finds it (gene, accession,
canonical id, DOI, study name). The site has no page per key: a `site`, `protein`, `kinase` or `tf` entry opens the
Explorer of a model that fits it, and a `source` entry is not a search result.

## similarity/

Written by `atlas-build precompute <snapshot>`, which reads `similarity/input.json` (written by the gather):

```json
{"format": "chronosptm-atlas-similarity-input/1",
 "curves": [{"id": "measured|<study_key>|<entity_id>|<entity_kind>|<condition>|<replicate>", "kind": "measured",
   "value_type": "log2_fc", "study_key": "…", "entity_id": "…", "condition": "… or null", "replicate": "… or null",
   "source": "export|<derived source key>|<run_id>", "noise": 0.12 or null, "times_min": [0, 5, 30],
   "values": [0.0, 1.2, 0.4]}]}
```

`noise` is the curve's noise SD on the value scale where it is known: the root mean square of the `sigma` of its
measured values when every value has one (measured), of ptmcurve's `noise_sd` of its used observations (derived);
null otherwise (and always for model curves). One curve per measured replicate series (nothing is averaged), per
ptmcurve series, per model state, condition and scenario. Ids: `derived|<source key>|<entity_id>|<condition>`,
`model|<run_id>|<entity_id>|<layer>|<condition>|<workflow>|<scenario>|<sample_id>` (a model state that does not join
a measured entity is not a curve; one with two predictions at one time is listed in `joins` and not compared). A measured value type is the export's; a model curve's is `<unit> (<layer>)`, so model curves never share a
pool with measured or derived ones. Times are as given; atlas-build counts a curve whose times do not strictly increase
in `left_out.not_increasing` instead of comparing it.

Outputs:

```
similarity/index.json        header and the curve table, column-wise
similarity/rows-0000.f32     curve rows, little-endian float32, R values per row, 4096 rows per file
similarity/topk.i32          N × K neighbour rows (int32, -1 = none), row-major
similarity/topk.f32          N × K distances (float32, NaN = none)
```

`index.json`:

```json
{"format": "chronosptm-atlas-similarity/1", "resolution": 64, "grid": 32, "k": 20, "min_overlap": 0.5,
 "method": "<the sentence below>", "versions": {"atlas-core": "0.1.0", "atlas-build": "0.1.0", "rustc": "…"},
 "isa": "avx2", "row_bytes": 256, "rows_per_file": 4096,
 "files": [{"path": "similarity/rows-0000.f32", "rows": 4096, "bytes": 1048576, "sha256": "…"}],
 "curves": {"id": [], "kind": [], "value_type": [], "study_key": [], "entity_id": [], "condition": [], "source": [],
            "t0": [], "t1": [], "noise": [], "n_points": [], "pool": []},
 "pools": [{"pool": 0, "kind": "measured", "value_type": "log2_fc", "scaled": true, "rows": 120}],
 "left_out": {"flat": 3, "single_time": 1, "not_increasing": 0}}
```

R (`resolution`) and S (`grid`) are multiples of 16, so a row is a whole number of 64-byte lines and each file starts on
a 64-byte boundary. A pool is (kind, value_type, scaled): `scaled` is true when the curve's noise is known. A curve is
compared only with curves of its own pool.

### The kernels (atlas-core), exactly

All arithmetic is IEEE float32: add, sub, mul, div, sqrt, floor, min, max; **no fused multiply-add**; operations in the
order written. Every instruction set (scalar, AVX2, NEON, simd128, relaxed SIMD) gives the same bits.

**Resample** a curve with knots (t_j, v_j), j = 0..n-1, n ≥ 2, onto its own range t0 = t_0, t1 = t_{n-1} at R points:
f_i = i / (R-1) (both converted to float32 first), g_i = t0 + (t1 - t0) * f_i, then g_i is clamped to [t0, t1]. With j the
largest index such that t_j ≤ g_i and j ≤ n-2: w = (g_i - t_j) / (t_{j+1} - t_j); value = v_j + (v_{j+1} - v_j) * w.

**Row value** of a resampled row r with range (t0, t1) at time t: p = ((t - t0) / (t1 - t0)) * (R-1);
i = floor(p) clamped to [0, R-2]; w = p - i; value = r_i + (r_{i+1} - r_i) * w.

**Shared grid** of a query q and a candidate c: lo = max(q.t0, c.t0), hi = min(q.t1, c.t1). They are comparable only if
hi > lo and (hi - lo) ≥ min_overlap * (q.t1 - q.t0). Grid times t_k = lo + (hi - lo) * (k / (S-1)), k = 0..S-1.

**Distance** (default): a_k, b_k the row values of q and c at t_k; acc = Σ_k (a_k - b_k) * (a_k - b_k), summed in order of
k; rms = sqrt(acc / S). Scaled pools: distance = rms / sqrt(q.noise * q.noise + c.noise * c.noise) ("in noise units");
unscaled pools: distance = rms ("unscaled"). Not comparable: NaN.

**Fréchet with time** (trajsearch 0.2.0's definition: points (t / time_scale, x / value_scale), discrete Fréchet with a
Euclidean ground distance), on the shared grid: x_k = a_k / sq, y_k = b_k / sc with sq, sc the noises in scaled pools and
1 otherwise; T_k = t_k / time_scale; d(i, j) = sqrt((T_i - T_j) * (T_i - T_j) + (x_i - y_j) * (x_i - y_j));
C(0,0) = d(0,0); C(0,j) = max(C(0,j-1), d(0,j)); C(i,0) = max(C(i-1,0), d(i,0));
C(i,j) = max(min(min(C(i-1,j), C(i-1,j-1)), C(i,j-1)), d(i,j)); the distance is C(S-1, S-1). `time_scale` (minutes) has
no default: the user chooses it.

**Top-k**: among the comparable candidates of the pool, leaving out the query itself and every curve of the same study
and entity, the K smallest distances, ties broken by the lower row. Flat curves (all knot values equal) and curves with
one time are not in any pool; they are counted in `left_out`.

**Distance to measured** (`rss_batch`, IEEE float64, not float32): for each series of measured values m_i and simulated
values s_i, i = 0..N-1 (a shorter series padded with NaN; NaN on either side is missing: left out and not counted),
d_i = m_i - s_i, and the square d_i * d_i of each point where neither is NaN goes to accumulator a_(i mod 4) for the
points of the whole blocks of four (i < 4 * floor(N / 4)), each accumulator summed in order of i; then
rss = (a_0 + a_1) + (a_2 + a_3), then the points of the last partial block added in order of i; n is the number of
points summed. No points give rss 0 and n 0. A NaN sum (an infinity on both sides of a point) is the canonical NaN.

**Force layout** (`force_layout`, Zen mode, IEEE float64, not float32; livegraph's `relayout` iterations, the rules in
`crates/atlas-core/WASM_ABI.md`): each iteration, every node gets the cell (⌊x / 320⌋, ⌊y / 320⌋, ⌊z / 320⌋), computed
exactly as ⌊⌊v / 64⌋ / 5⌋ in integers; the nodes are numbered in cell order (cell z, then y, then x, then index: a
node's place); for each node i, the candidates are the nodes of the 27 cells around its own, i left out, in increasing
place (the cells z, then y, then x, each −1, 0, +1; within a cell by index); the repulsion term of each candidate j
(nothing beyond the cut-off d² + 0.01 > 90000) goes to accumulator a_(place(j) mod 4) per axis, each summed in
increasing place; rep_i = (a_0 + a_1) + (a_2 + a_3), with no separate tail; then v_i += rep_i · alpha in node order,
the springs in link order, and the pull, the damping and the positions in node order. Two nodes inside the cut-off are
less than 320 apart on every axis, so they are in neighbouring cells and no pair the repulsion needs is left out; the
forces equal the sum over every pair within rounding. A NaN output is the canonical NaN.

**σ terms** (`sigma_terms`, Zen mode, IEEE float64, not float32): for fluxes J⁺ (`jf`) and J⁻ (`jr`) and the solver's
absolute tolerance `atol` (finite, at least 0). Either flux not finite: missing, the canonical NaN, not a bound.
Otherwise each flux counts as max(v, +0) (a negative flux, at or below `atol`, counts as zero; -0.0 as +0.0), and
d = jf − jr, s = jf + jr, u = d / s with those. Both above `atol`: d · L, where L = 2u + u · (t2 + t1) when |u| < 1/8
and s is finite (z = u · u, w = z · z, t1 = w · (Lg2 + w · (Lg4 + w · Lg6)), t2 = z · (Lg1 + w · (Lg3 + w · (Lg5 + w ·
Lg7))), fdlibm's series for ln((1 + u) / (1 − u)) = ln(jf / jr), its constants Lg1..Lg7), else L = ln(jf / jr) with the
log below. Exactly one at or below `atol`: the lower bound d · (2u) = 2 (jf − jr)² / (jf + jr), a bound. Both at or
below: +0.0. A term that comes out not finite (+∞, where the ratio, its log or the product overflows): missing, the
canonical NaN, not a bound. The computed bound is never above the computed exact term of the same fluxes where both are
present, and no term is below 0.

**Natural log** (`ln`, IEEE float64): fdlibm's `__ieee754_log` as libm 0.2.16 writes it (`crates/atlas-core/src/ln.rs`,
from musl and FreeBSD msun's `e_log.c`): x = 2^k · (1 + f) with √½ ≤ 1 + f < √2, computed on the words of x
(subnormals scaled by 2^54 first); s = f / (2 + f), z = s · s, w = z · z, t1 = w · (Lg2 + w · (Lg4 + w · Lg6)),
t2 = z · (Lg1 + w · (Lg3 + w · (Lg5 + w · Lg7))), R = t2 + t1, hfsq = 0.5 · f · f;
ln x = s · (hfsq + R) + k · ln2_lo − hfsq + f + k · ln2_hi; 1 gives +0, +∞ gives +∞, ±0 gives −∞, and a negative x
or NaN the canonical NaN. Within 1 ulp of the correctly rounded log; it gives the same bits everywhere, where a
platform's log (`Math.log`) need not.

**σ total** (`sigma_total`): the terms of P pairs at T times, pair-major (term[p · T + t]); for each time t, the terms
of the pairs p < 4 · ⌊P / 4⌋ go to accumulator a_(p mod 4), each summed in increasing p from +0.0, then
σ = (a_0 + a_1) + (a_2 + a_3), then the terms of the remaining pairs added in increasing p. A term that is not finite
(NaN, or ±∞ from terms `sigma_terms` does not write) is missing: left out (an accumulator adds +0.0) and counted, never
as zero: a time's bound flag is set when any of its terms is missing (the sum of the others is a lower bound) or is a
bound. When every term of a time is missing (P > 0), its total is the canonical NaN, flag 0; with no pair (P = 0) every
total is +0.0, flag 0, nothing missing. A sum that is not finite (the terms present overflow, or an infinity of each
sign between accumulators) is the canonical NaN, flag 0, its missing terms still counted.

The method sentence shown with every result: "Linear interpolation of each curve onto R points over its own time
range (minutes), compared on S points over the range both curves share (at least half of this curve's range), as the
root mean square difference, in noise units where both noises are known and unscaled otherwise. Similar means this
readout cannot tell the two apart; it does not mean the biology is the same."
