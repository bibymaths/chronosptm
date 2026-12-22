# Fetch contract

What [phoskintime-models](https://github.com/bibymaths/phoskintime-models) reads from ChronosPTM, read from its code
(`pktmodels.chronos` and `pktmodels.fetch.to_ms`, commit `15bbd7a`) on 2026-12-16. All numbers on this page are invented.

## The calls

```bash
pkt-models fetch --pack PACK --api http://localhost:8000 --out DIR
```

sends two requests:

```
GET /api/v1/studies?key=Synthetic2026_demo
GET /api/v1/visualize?study_id=7
```

1. `/studies` finds the study by the pack's study key; nobody types a numeric id. The kit refuses the answer unless it has
   exactly one entry whose name, disease, condition, licence, DOI, source, baseline time and units equal the pack's.
2. `/visualize` returns the records. The kit refuses them unless their proteins, sites and times are the pack's. **It does not
   compare the values.**

Renaming or removing any of these fields, or changing how the key matches, breaks the kit.

Since API 1.1 the answers carry more, all of it optional for the kit: `/health` gives `api_version`; `/studies` gives
`key`, `baseline_time`, `time_unit`, `impute`, `redistribute` and `conditions`; every `/visualize` record gives `study_id`,
`study_key`, `baseline_time`, `condition_id`, `error`, `error_type` and `n`, and `/visualize?key=` works instead of the id.
A study with conditions has one series per site **and condition**. Field meanings: [API](api.md).

Since API 1.2: `/visualize` also gives `site_id`, `entity_kind`, `accession`, `position`, `ptm`, `value_type` and
`replicate` (always `null`), and still lists **sites only, one median per site, condition and time**. Replicates, proteins
and transcripts are in `/records` and the ptmcurve export. The kit may rely on this. It does not use `/export`, which
has no site type, unit or imputation flag.

Since API 1.3, agreed with phoskintime-models on 2026-12-23. For API 1.2 and later the kit reads `/records?entity=all` instead
of `/visualize`, and maps every entity again with `ptmweave map`. It relies on:

- `uniprot_id` exactly as the pack gave it; `protein` and `accession` as given too on a row without an id;
- `replicate` set on every measured row, and `condition` set on all rows of a study or on none;
- `time_unit` in the pack's spelling (`hours`), and `value_type` `log2_fc` or `log2_ratio`.

ChronosPTM serves records only. The study folder and its `data.xlsx` are the kit's work.

## What `/visualize` returns

One record per stored value:

```json
{"protein_ptm": "GENEA_Y10", "uniprot_id": "SYN001", "gene_name": "GENEA", "modification_type": "Phosphorylation",
 "residue": "Y10", "time_value": 0.5, "time_unit": "hours", "log2fc": 3.0, "is_imputed": false}
```

Since 1.1 each record names its study and baseline time. The licence, DOI, source and units come from `/studies`
([API](api.md)). The kit still needs the pack (`--pack` is required): it compares the answers with it.

## What the kit does with it

1. It refuses any `time_unit` other than `hours`, and imputed values unless `--allow-imputed` is given.
2. Fold change is `2**log2fc`. It adds the baseline, fold change 1 at the pack's `baseline_time`.
3. Hours become minutes; `Y10` becomes `Y_10`.

Invented example: values 10, 80, 40 at 0, 0.5 and 1 h are stored as `log2fc` 3 and 2 at 0.5 and 1 h, and arrive in the kit
as fold changes 1, 8, 4 at 0, 30 and 60 min.

## What is never ingested

Scenario packs, in which the baseline or another value was changed to test how sensitive a fit is, are not measurements.
**Never ingest them.** ChronosPTM has no field that marks a series as a scenario, so once stored, one would look like data.
The same holds for emulated records (`pkt-models fetch --emulate`).
