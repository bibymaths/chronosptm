# Using ChronosPTM data in other tools

ChronosPTM stores log2 fold change relative to an unstored baseline, with sites written `S473`. Modelling tools such
as [phoskintime](https://github.com/bibymaths/phoskintime) read linear fold change with an explicit baseline column,
sites written `S_473`, and times in minutes. Conversions (all in the `phoskintime-models` kit, `fetch.to_ms`):

| ChronosPTM | phoskintime input (`ms.csv`) |
|---|---|
| `residue` `S473` | `Psite` `S_473` |
| `log2fc` | `2**log2fc` |
| baseline column dropped | add a column of 1.0 at the study's baseline time (`baseline_time` in `/studies` or in each `/visualize` record) |
| `time_value` in hours | minutes (× 60) |
| `is_imputed = true` | refuse (or record the decision) |
| `gene_name` | `GeneID` |

The exact calls and checks: [Fetch contract](fetch_contract.md).

Verified on SQLite: a curated pSTAT5 series, ingested by the real ETL and read back through `/visualize`, reproduces
the curated fold changes to 1e-9 after these conversions.

## What would make this simpler

Columns of their own for `baseline_time`, units, data origin and DOI (today JSON), and the time unit from the metadata (ROADMAP
items 3 and 5).

## ptmcurve

`/export/ptmcurve` writes ptmcurve's long table with canonical ids ([API](api.md#ptmcurve-export-12)).
