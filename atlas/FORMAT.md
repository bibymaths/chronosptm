# Atlas snapshot format (`chronosptm-atlas/1`)

The contract between the stages of the atlas. `python -m atlas.build gather` writes a snapshot folder; `atlas-build
precompute` adds `similarity/` to it; the site (`atlas/web`) reads it from `data/` next to its `index.html`. Every file
of a snapshot is listed in `atlas.json` with its size and sha256; a reader refuses a file whose sha256 differs.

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
  kinopt_contributions.parquet  kind "model": run_id, study_key, bundle, bundle_id, site_id, entity_id (null if the
                                study does not hold the site), kinase_id, kinase_gene, time, time_unit, time_min (null
                                if the bundle states no unit), contribution (KinOpt's contributions table)
  tfopt_weights.parquet         kind "model": run_id, study_key, bundle, bundle_id, tf_id, tf_gene, target_id,
                                target_gene, entity_id (the study's transcript, or null), alpha (TFOpt's edge_weights)
  tfopt_contributions.parquet   kind "model": run_id, study_key, bundle, bundle_id, tf_id, tf_gene, target_id,
                                entity_id, time, time_unit, time_min, contribution (TFOpt's contributions table)
  <run_id>/                     RUN_CARD.json, run_spec.toml, the mechanism file, DATA_LICENSE.md, and the bundle
                                (<bundle>.pkt.zip) and its .kinopt.zip/.tfopt.zip companions when each is at most the
                                embed limit; otherwise runs.json links the registry's released file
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
  "sources": {"<name>": {"version": "…", "commit": "…", "sha256": "…", "what": "…"}},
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
named anywhere in a snapshot. `snapshot` is the release name.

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
them (warped times `u`, values `y`, known variances `v`, unit labels `b`, `e`, all -1 for none), so the site can
recompute the curve for another length scale. It is present only for sources that carry it.

## network/sources.json

`{"networks": [{"key", "ptmweave_version", "format", "sources": {<ptmweave manifest sources>}, "licences": {…},
"files": [{"path", "sha256"}], "counts": {…}}], "note": null}`

## runs/runs.json

`{"runs": [{"run_id", "study_key", "kind": "fitted|unfitted", "card": {<RUN_CARD.json>}, "bundle": {"file", "bytes",
"sha256", "bundle_schema", "bundle_id", "embedded": true|false, "path": "runs/<run_id>/<file> or null", "url": "… or
null"}, "mechanism": {"file", "sha256", "path"}, "sbml": [{"inside_bundle": "<path>"}], "companions": ["<file>"],
"licence": {…}, "entities": ["<entity_id>"], "layers": [<bundle manifest layers>], "producer": {…}, "rivals":
["<run_id>"], "data_ref": {"records_sha256", "api_version", "n_records", …}}], "note": "…"}`

A run is in the snapshot only if all hold: its card is under `models/` with `visibility` public; `pktmodels.licence.load`
reads its study's licence record (and its measured drive's) and `pktmodels.licence.may_publish_bundle` allows each;
its study (and drive) is in ChronosPTM's public export; `pktmodels.register.verify` reports nothing for its folder and
the registry index is current.

`rivals` are the other public runs on the same study key with a different mechanism (a join, not a comparison).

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
canonical id, DOI, study name).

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

The method sentence shown with every result: "Linear interpolation of each curve onto R points over its own time
range (minutes), compared on S points over the range both curves share (at least half of this curve's range), as the
root mean square difference, in noise units where both noises are known and unscaled otherwise. Similar means this
readout cannot tell the two apart; it does not mean the biology is the same."
