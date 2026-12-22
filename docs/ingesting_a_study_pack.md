# Ingesting a study pack

How to load one study pack, as written by `pkt-models pack` (repository `phoskintime-models`), into the running stack,
and how to check what was stored. All names and numbers on this page are invented.

A pack is a folder named after the study key. Ingest reads two of its files:

| file | content |
|---|---|
| `data.csv` | `UniProt`, `Gene`, `PTM`, one value column per time (one per replicate), and optionally `Condition` and `Entity` |
| `metadata.json` | name, disease, condition, column mapping, provenance (licence, source, DOI, baseline time, units) and the options below |

**Never commit a pack with measured values, and never ingest a scenario pack** (see
[Fetch contract](fetch_contract.md)). Keep packs outside this repository. Git ignores everything in `assets/` except
the logo, but a forced `git add` would still take it. The steps below mount the pack from outside instead.

## Strict input (API 1.2)

An unknown key in `metadata.json` or an unknown column in `data.csv` is an error, and nothing is stored. Allowed keys:
`study_name`, `disease_doid`, `condition`, `column_mapping`, `author_year`, `doi`, `license`, `redistribute`, `source`,
`units`, `readout`, `data_origin`, `digitization_uncertainty_abs`, `baseline_note`, and the options below. Allowed
columns: `UniProt`, `Gene`, `PTM`, `Condition`, `Entity`, and those that `column_mapping`, `error_mapping` and
`n_mapping` name (every mapped column must be there).

## Entities

`Entity` is `ptm_site` (default), `protein` (total protein) or `transcript` (mRNA). A protein or transcript row leaves
`PTM` empty and gives the accession of the protein, or of the protein the transcript encodes.

An entity gets a canonical id (from `ptmweave map`) **only if a mapping table confirms it**: the accession is in the table
and, for a site, the residue is at that position of its sequence. Everything else is stored without an id and served with
a status and a reason: `unresolved` if only the syntax could be checked, otherwise what ptmweave found wrong. Ingest
prints them. The mapping table is, in this order:

1. the file named by `PTMWEAVE_MAPPING` (columns `uniprot`, `entry_name`, `gene`, `synonyms`, `sequence`);
2. the human UniProt table in ptmweave's cache (`PTMWEAVE_CACHE`), if `ptmweave fetch uniprot` put one there.

A site on a numbered isoform (`P04637-2`, and also `P04637-1`) never gets an id: its position may not be on UniProt's
canonical sequence. It is stored with status `isoform`. A protein or transcript given that way is mapped to `P04637`.

**Without either, every row is `unresolved`.** A container starts with an empty cache, so mount one as below.

ChronosPTM never downloads it. To check the stored ids against a UniProt table, fetch one into a folder outside the
repository and resolve again (no value changes):

```bash
mkdir -p ~/ptmweave-cache
docker compose run --rm -v ~/ptmweave-cache:/cache -e PTMWEAVE_CACHE=/cache backend ptmweave fetch uniprot
docker compose run --rm -v ~/ptmweave-cache:/cache -e PTMWEAVE_CACHE=/cache backend python -m data_pipeline.resolve_ids
```

The same two options (`-v` and `-e`) work for ingest. `resolve_ids` prints the counts by status before and after, and
stores which ptmweave version mapped each id. Without a table it refuses and changes nothing.

## Options in `metadata.json`

All are optional; without them ingest works as before.

| key | values | effect |
|---|---|---|
| `time_unit` | `seconds`, `minutes`, `hours` (default), `days` | the unit of `column_mapping`; stored and returned with every value. Anything else stores nothing |
| `value_type` | `intensity`, `log2_intensity`, `linear_fc`, `log2_fc`, `log2_ratio` | what the value columns hold. **Declare it.** Without it, `intensity` is assumed and the study is flagged `value_type_declared: false` (likewise `time_unit`) |
| `baseline_time` | a number | intensities: must be the earliest time. `linear_fc`, `log2_fc`: required, the time the values are relative to. `log2_ratio`: must be absent |
| `replicate_mapping` | `{value column: label}` | pairs a replicate's columns across times; each is then compared with its own baseline. Without it, replicates are numbered in column order and compared with the median baseline |
| `impute` | `true` (default), `false` | `false`: gaps stay missing, and no row is dropped for having too many |
| `redistribute` | `true`, `false` | whether the licence allows serving the values publicly ([API](api.md#modes)) |
| `error_type` | `SD`, `SEM` | required with `error_mapping` |
| `error_mapping` | `{value column: error column}` | one error per value, on the original scale. Only for times with **one** value column |
| `n_mapping` | `{value column: count column}` | the number of replicates behind each value |
| `conditions` | list of `{condition_id, stimulus, perturbation, dose, description}` | goes with a `Condition` column in `data.csv` that names one declared `condition_id` per row; each row is normalised to its own baseline. A site may appear once per condition |

Ingest refuses, and stores nothing for, a study whose options do not fit together: an undeclared condition, a `Condition`
column without `conditions`, a repeated `condition_id`, a site twice in one condition, an error column that is not in the
file, or errors for a time with replicate columns.

It prints what it stored and **every dropped row with the reason**:

```
✅ Successfully ingested 'Synthetic2026_demo'!
   4 rows read, 3 stored, 1 dropped; 0 values imputed
   dropped GENEB pS5: baseline value missing, zero or negative
```

## Where the pack and the ETL differ

| | pack | ChronosPTM | consequence |
|---|---|---|---|
| columns | value columns listed in `column_mapping` | the same | none |
| time unit | `time_unit` in the metadata | stored as given (seconds, minutes, hours, days) | none; `phoskintime-models` reads hours only |
| short times | hours rounded to 6 decimals | stored as given | 5 min becomes 0.083333 h, which reads back as 4.99998 min |
| site | `PTM` as passed to `--ptm` | finds `Y10` in `pY10` and stores it as Phosphorylation | pass `pY10`. `Y10` and unknown words such as `Palmitoyl` are stored as type Unknown. `Y_10` and `pY_10` are not recognised as a site |
| baseline | a normal value column | divides by the earliest time, then drops that column | no row for the baseline; its time is in `baseline_time` of `/studies` and `/visualize` |
| replicates | one value per time | keeps every column as a replicate (`/records`); `/visualize` gives their median | give one row per series: older versions of `pack` shifted all later values by one column when a time was repeated; newer ones refuse it |
| study key | folder name and `author_year` | uses the folder name, ignores `author_year` | do not rename the folder; at most 64 characters |
| uncertainty | per value, `NaN` if unknown | stored per value only through `error_mapping` | otherwise kept in the stored metadata, `NaN` as null |

## 1. Prepare

Run everything from the project root in one terminal, with the stack running. Back up the database first
([First-start runbook](first_start_runbook.md), step 9).

```bash
KEY=Synthetic2026_demo
PACK=/path/to/packs/$KEY

IN=$(mktemp -d)          # holds only this pack: ingest loads every study folder it finds
cp -r "$PACK" "$IN/"
python3 - "$IN/$KEY" <<'PY'
import csv, json, sys
pack = sys.argv[1]
meta = json.load(open(f"{pack}/metadata.json"))
times = [float(row["time_h"]) for row in csv.DictReader(open(f"{pack}/curation/source_long.csv"))]
row = next(csv.DictReader(open(f"{pack}/data.csv")))
assert len(times) == len(set(times)) == len(meta["column_mapping"]), f"repeated times: {sorted(times)}"
assert meta.get("time_unit") == "hours", f"time_unit is {meta.get('time_unit')!r}"
print("site   ", row["Gene"], row["PTM"])
print("licence", meta.get("license"), "| source", meta.get("source"))
PY
```

If the licence is `unknown`, set it with `pkt-models pack --license …` and pack again.

## 2. Ingest

```bash
docker compose run --rm -v "$IN":/app/assets:ro backend python data_pipeline/ingest.py
```

Read the output: the command exits with 0 even if a study fails.

| output | meaning |
|---|---|
| `✅ Successfully ingested` | stored; dropped rows and rows without an id are listed below it |
| `❌ ETL Failed` or `❌ Error` | nothing was stored; fix the pack, then repeat steps 1 and 2 |
| `⏩ Skipping … Already exists` | a study with this key is stored; ingest never updates it |

Do not use `/api/v1/studies/{id}/upload`: it does not load data into the database (KNOWN_ISSUES C-05 to C-07).

## 3. Check what was stored (read-only)

```bash
docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 -v key="$1" -U "$POSTGRES_USER" -d "$POSTGRES_DB"' sh "$KEY" <<'SQL'
BEGIN READ ONLY;
\x on
SELECT s.id, s.author_year, s.name, m->>'license' AS licence, m->'source'->>'series_label' AS source_label,
       m->>'doi' AS doi, m->>'data_origin' AS data_origin, m->>'baseline_time' AS stored_baseline_time
FROM studies s CROSS JOIN LATERAL (SELECT s.study_metadata::jsonb AS m) AS x
WHERE s.author_year = :'key';
\x off
SELECT p.gene_name || '_' || p.residue AS site, p.modification_type, t.time_value, t.time_unit, o.log2fc,
       round(power(2::float8, o.log2fc)::numeric, 4) AS fold_change, o.is_imputed
FROM studies s
JOIN timepoints t ON t.study_id = s.id
JOIN observations o ON o.timepoint_id = t.id
JOIN ptm_targets p ON p.id = o.ptm_target_id
WHERE s.author_year = :'key'
ORDER BY site, t.time_value;
SELECT count(*) AS stored_values, count(*) FILTER (WHERE o.is_imputed) AS imputed_values
FROM studies s JOIN timepoints t ON t.study_id = s.id JOIN observations o ON o.timepoint_id = t.id
WHERE s.author_year = :'key';
COMMIT;
SQL
```

The baseline has no row of its own: its fold change is 1 at `stored_baseline_time`. A series of five values therefore
shows four rows. For invented values 100, 900, 700, 500 and 400, the fold changes are 1 (baseline), 9, 7, 5 and 4.

The API returns the same values; `ID` is the `id` printed above:

```bash
curl -s "http://localhost:8000/api/v1/visualize?study_id=$ID"
curl -s "http://localhost:8000/api/v1/export?study_id=$ID"
```

`/visualize` and `/export` return `log2fc`; the fold change is `2**log2fc`. They do not return the licence or the
source, and `/visualize` does not say which study a record belongs to, so check the id.

## 4. Clean up

```bash
rm -r "$IN"
```
