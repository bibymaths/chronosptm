# Data model

Five tables (`backend/models.py`); the fifth, `conditions`, and the columns marked 1.1 came with API 1.1.

**`studies`**

| column | type | meaning |
|---|---|---|
| `id` | int, PK | |
| `name` | string(255) | human-readable study name |
| `author_year` | string(64) | folder key, e.g. `Smith2023`; the ingest script skips a study whose key already exists |
| `study_metadata` | string | JSON; provenance from `metadata.json` (licence, source, DOI, baseline time, …); `/studies` and `/search` return five of its fields ([API](api.md)) |
| `disease_doid` | string(64), required | Disease Ontology ID |
| `condition` | string(255) | one experimental condition as a single string |
| `baseline_time` | float | 1.1: time of the baseline, in `time_unit` |
| `time_unit` | string(32) | 1.1: `seconds`, `minutes`, `hours` or `days` |
| `redistribute` | bool | 1.1: the licence allows serving the values publicly; null = not stated |
| `impute` | bool | 1.1: gaps were interpolated at ingest |
| `input_value_type` | string(16) | 1.2: what was ingested |
| `value_type_declared`, `time_unit_declared` | bool | 1.2: whether the pack said so |
| `replicates_kept` | bool | 1.2: each replicate is in `measurements`; null before 1.2 |
| `stored_by_api` | string(8) | 1.3: the API version whose ingest stored the study |

**`conditions`** (1.1): `study_id` → `studies` (cascade delete), `condition_id` (unique per study), `stimulus`,
`perturbation`, `dose` (float), `description`; the columns of PhosKinTime's DATA_SCHEMA v1.1.

**`timepoints`**: `study_id` → `studies` (cascade delete), `time_value` (float), `time_unit` (string; the ingest
script writes `hours`).

**`ptm_targets`**: `uniprot_id`, `gene_name`, `modification_type` (e.g. `Phosphorylation`), `residue` (letter + number,
e.g. `S473`). Rows are shared across studies.

**`observations`**: `ptm_target_id`, `timepoint_id`, `log2fc` (float), `is_imputed` (bool); 1.1: `condition_ref` →
`conditions` (null without conditions), `error` (float, original scale), `error_type` (`SD`/`SEM`), `n` (int).

Since 1.2 `ptm_targets` also has `entity_kind` (`ptm_site`, `protein`, `transcript`; a protein or transcript has empty
`modification_type` and `residue`), `canonical_id` (ptmweave's id, only if a mapping table confirmed it), `id_status`, `id_reason` and `ptm`; since 1.3 also
`ptmweave_version`.

**`measurements`** (1.2): one row per measured value of one replicate: `ptm_target_id`, `study_id`, `condition_ref`,
`replicate`, `time_value`, `value` (log2), `baseline_method`, `level` (log2 intensity, for intensity input), `sigma`,
`error`, `error_type`, `n`. It never holds imputed values. `observations` still holds one median per site, condition and
time.

## Value semantics

`log2fc` is `log2(median intensity at time t) − log2(median intensity at the study's earliest time)`. The earliest
time is the **baseline**; its column is **dropped and not stored**, and no column records which time it was
(since 1.1 `studies.baseline_time` does). Each study
therefore has no observation at its first time point. See [etl.md](etl.md).

## Not in the model

Columns for DOI, units or readout type, data origin (exact, table, digitized), source figure and article licence (ingest
keeps them as JSON in `study_metadata`); non-PTM readouts, structured experimental conditions. Proposed in [ROADMAP](https://github.com/bibymaths/chronosptm/blob/main/ROADMAP.md).
