# ETL

`ETLProcessor(column_mapping, time_unit)` in `data_pipeline/etl_processor.py`. The steps below were read and the
output checked by running them on a real series (SQLite, pandas 2.x).

**Input file** (CSV/TSV/TXT): columns `UniProt`, `Gene`, `PTM`, plus one intensity column per sample. `column_mapping`
(from `metadata.json`) maps a sample column name to a numeric time. Several columns with the same time are replicates.

1. **Aggregate** replicates per time: row-wise **median**, non-numeric values become missing.
2. **Baseline**: the smallest mapped time is the baseline.
3. **Normalise**: log2 of each value (values ≤ 0 become missing), subtract the baseline column, **drop the baseline
   column**, drop rows with no valid value.
4. **Impute** (unless `"impute": false`): rows with more than 50 % missing values are dropped; remaining gaps are linearly
   interpolated (edge gaps take the nearest value) and marked `is_imputed`. With `false` gaps stay missing. Every dropped
   row is reported with its reason: baseline missing, zero or negative; no value after the baseline; too many gaps.
5. **PTM annotation**: `_standardize_ptm` maps text such as `Phospho (STY) Y694` or `pY694` to (`Phosphorylation`,
   `Y694`). Words (`phospho`, `acetyl`, …) count at the start of a word, short forms (`p`, `ac`, `ub`, `me`) only directly
   before a residue; anything else is `Unknown`.
Since API 1.2 the steps above describe `value_type: intensity` (and `log2_intensity`). Fold changes (`linear_fc`,
`log2_fc`) are only converted to log2, not divided again; `log2_ratio` keeps every time and has no baseline. Each
replicate's value is also stored on its own in `measurements`, and each entity gets a canonical id.

6. **Insert**: creates the study (if absent), one `timepoints` row per remaining time, `ptm_targets` as needed, and
   `observations`.

## Worked example (invented numbers)

An **invented** series for `GENEA` (site Y10) with the values 10, 80, 40, 20 and 5 at 0, 1, 2, 4 and 8 h gives `log2fc` = 3,
2, 1 and -1 at 1, 2, 4 and 8 h and **no row at 0 h**. Fold change is recovered as `2**log2fc` (8 at 1 h), with the
baseline time supplied from the study metadata.

## `metadata.json`

Read by `ingest.py`: `study_name`, `disease_doid`, `condition`, `column_mapping`, and the options of
[ingesting_a_study_pack.md](ingesting_a_study_pack.md) (time unit, imputation, errors, conditions). All other keys except `author_year`
(`license`, `source`, `doi`, `baseline_time`, `units`, `data_origin`, …) are stored as JSON in `studies.study_metadata`.
They are not used in the calculation. See [ingesting_a_study_pack.md](ingesting_a_study_pack.md).
