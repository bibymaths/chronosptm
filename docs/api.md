# API

Base path `/api/v1`. API version **1.3** (`/health` reports it). No authentication. CORS allows `http://localhost:3000` and
`http://127.0.0.1:3000`. Interactive docs at `/docs` (FastAPI).

| endpoint | check | description |
|---|---|---|
| `GET /studies` | ran | all studies, ordered by id |
| `GET /studies?key=…` | ran | studies with exactly this key, as a list: the name equals the key or starts with `<key>:`. Case-sensitive, no wildcards; empty list if there is none |
| `GET /search?category=study\|disease\|gene&q=…` | read | `study`: match on name; `disease`: match on DOID; `gene`: PTM targets by gene name (case-insensitive substring). 400 on another category. |
| `GET /visualize?study_id=&key=&gene=&uniprot_id=` | ran | observations of one study in long format; give `study_id` or `key` |
| `GET /records?study_id=&key=&entity=&include_imputed=` | ran | 1.2: one self-describing record per measured value: every replicate and condition, canonical ids |
| `GET /export/ptmcurve?study_id=&key=&entity=&value_type=` and `…/metadata` | ran | 1.2: ptmcurve's long table of one layer, and what it holds |
| `GET /export?study_id=&key=&gene=&uniprot=&entity=&include_imputed=` | ran | wide CSV; `gene` and `uniprot` may be repeated; imputed cells are empty unless asked for; 404 if nothing matches |
| `GET /studies/{id}/upload` | read | file upload, declared with GET (KNOWN_ISSUES C-06, C-07) |
| `GET /health` (no base path) | ran | 200 `{"status": "ok", "api_version": "1.3", "mode": "local"}`; 503 if the database is not reachable |

## Study response

`/studies` and `/search` (study, disease) return a list of objects. A field that was not stored is `null`; a study stored
before 1.1 has `null` where the migration found nothing to fill in.

| field | since | meaning |
|---|---|---|
| `id`, `name`, `disease_doid`, `condition` | 1.0 | `condition` is the study's description of its experiment, as free text |
| `metadata` | 1.0 | `license`, `doi`, `source`, `baseline_time`, `units`, as `metadata.json` gave them |
| `key` | 1.1 | the study key (the pack's folder name) |
| `baseline_time` | 1.1 | time of the baseline, in `time_unit`; its values are not stored (log2 fold change 0 by definition) |
| `time_unit` | 1.1 | `seconds`, `minutes`, `hours` or `days` |
| `impute` | 1.1 | `true` if gaps were interpolated at ingest (those values have `is_imputed`), `false` if they stay missing |
| `redistribute` | 1.1 | the licence allows serving the values publicly; `null` = not stated, treated as `false` in public mode |
| `conditions` | 1.1 | list of `{condition_id, stimulus, perturbation, dose, description}`, empty without conditions |
| `value_type` | 1.2 | what the served numbers are: `log2_fc`, or `log2_ratio` |
| `input_value_type` | 1.2 | what was ingested: `intensity`, `log2_intensity`, `linear_fc`, `log2_fc`, `log2_ratio` |
| `value_type_declared`, `time_unit_declared` | 1.2 | `false` if the pack did not say, and ingest took `intensity` or `hours`; also `false` for studies stored before 1.2 |
| `replicates_kept` | 1.2 | `true`: each replicate is stored; `null`: stored before 1.2, where replicate columns were reduced to their median |
| `stored_by_api` | 1.3 | the API version whose ingest stored the study; `<1.2` for older ones, whose gaps were always interpolated before 1.1 and whose replicates were reduced to a median |
| `layers` | 1.2 | entity kinds present: `ptm_site`, `protein`, `transcript` |
| `imputed_values` | 1.2 | how many stored values were interpolated, not measured |

Invented example:

```json
{"id": 7, "name": "Synthetic2026_demo: invented series", "disease_doid": "Unknown", "condition": "invented",
 "metadata": {"license": "CC-BY-4.0", "doi": "10.0000/invented", "source": {"figure": "Fig. 0"}, "baseline_time": 0.0,
              "units": "invented units"},
 "key": "Synthetic2026_demo", "baseline_time": 0.0, "time_unit": "hours", "impute": false, "redistribute": true,
 "conditions": [{"condition_id": "treated", "stimulus": null, "perturbation": "inhibit:GENEX@0.5", "dose": 0.5,
                 "description": null}]}
```

The condition fields follow PhosKinTime's DATA_SCHEMA v1.1: `perturbation` in its compact vocabulary, `dose` a number.

`/search` finds parts of names, and `_` matches any character there: a key also finds longer keys that contain it. Use
`/studies?key=` to find one study, and accept the answer only if it has exactly one entry.

## `/visualize` response

List of objects, one per stored value:

| field | since | meaning |
|---|---|---|
| `protein_ptm`, `uniprot_id`, `gene_name`, `modification_type`, `residue` | 1.0 | the site; `protein_ptm` is `<gene>_<residue>` |
| `time_value`, `time_unit`, `log2fc`, `is_imputed` | 1.0 | the value |
| `study_id`, `study_key` | 1.1 | the study the record belongs to |
| `baseline_time` | 1.1 | as in the study response |
| `condition_id` | 1.1 | the condition of the series; `null` if the study declares none |
| `error`, `error_type`, `n` | 1.1 | spread (`SD` or `SEM`) and count of the value **on its original scale** (`units`), not of `log2fc`; `null` if not given |
| `site_id`, `id_status`, `entity_kind`, `accession`, `position`, `ptm` | 1.2 | ptmweave's canonical id, its status and parts; `site_id` is `null` unless `id_status` is `ok` |
| `value_type` | 1.2 | `log2_fc` or `log2_ratio`: what `log2fc` holds |
| `replicate` | 1.2 | always `null` here: `/visualize` gives one value per site, condition and time (use `/records`) |
| `aggregate`, `n_replicates` | 1.3 | `median` if the value stands for more than one measured replicate, else `null`; and how many (`null` for a study stored before 1.2: unknown; 0 for an imputed value) |

`/visualize` lists sites only, unless `entity=protein` or `entity=transcript` is given.

## `/records` response (1.2)

One object per **measured** value: each replicate and each condition on its own. Imputed values appear only with
`include_imputed=true`, flagged `is_imputed`, with `replicate: null`. `entity` is `ptm_site` (default), `protein`,
`transcript` or `all`.

| field | meaning |
|---|---|
| `study_id`, `study_key` | the study |
| `uniprot_id` | 1.3: the accession exactly as the pack gave it, isoform suffix included |
| `site_id` | canonical id: `ACCESSION-RESIDUE-POSITION-PTM` for a site (`P04637-S-15-phospho`), the (encoded) protein's accession for a protein or transcript. Only given if a mapping table confirmed it, else `null` |
| `id_status` | `ok`; `unresolved` (only the syntax was checked); or why ptmweave refused it: `unknown`, `isoform`, `ambiguous_gene`, `residue_mismatch` |
| `entity_kind`, `protein`, `gene`, `accession` | `protein` is the accession: of the id if there is one (a protein given as `P04637-1` is `P04637`), else as given; `gene` is for display, never for joining |
| `ptmweave_version` | 1.3: the ptmweave that gave `id_status`; `null` if it was mapped before 0.1.2 and not since (then by 0.2.x) |
| `residue`, `position`, `ptm` | one-letter residue, number and ptmweave's PTM name; `null` for proteins and transcripts |
| `unmapped_reason`, `id_note` | why there is no id, or a note on a mapped one (such as an isoform mapped to its protein) |
| `condition`, `replicate` | the condition id (`null` without conditions) and the replicate label |
| `time`, `time_unit`, `value`, `value_type`, `baseline_time` | the value, self-described; `baseline_time` is `null` for ratios |
| `baseline_method` | for values computed from intensities: `paired` (the replicate's own baseline) or `median` |
| `sigma` | SD of `value` on the log2 scale where it can be derived, else `null` |
| `error`, `error_type`, `n` | as given, on the original scale |
| `is_imputed` | `false` for every measured value |

Studies stored before 1.2 have one record per stored value (`replicate` `"1"`), no baseline rows and no `sigma`.

## ptmcurve export

`/export/ptmcurve` returns ptmcurve's long table `site_id, condition, replicate, time, value, sigma`; `/metadata` returns
the value type and time unit to pass to `ptmcurve smooth`, the baseline, licence, `redistribute`, DOI, source, units,
the counts, the unmapped entities and the table's sha256. The same from the command line:

```bash
docker compose run --rm -v "$PWD/../out":/out backend python -m data_pipeline.export_ptmcurve --key KEY --out /out
ptmcurve smooth --input ../out/KEY.ptm_site.csv --value-type log2-fc --time-unit h --out ../out/bundle
```

Tested against ptmcurve 0.5.0 and ptmweave 0.3.0. To let ptmweave confirm the ids once more and add gene names to the bundle:

```bash
ptmcurve entities --input KEY.ptm_site.csv --out entities.csv
ptmweave map entities.csv -o ids.csv --key site_id
ptmcurve smooth --input KEY.ptm_site.csv --id-map ids.csv --value-type log2-fc --time-unit h --out bundle
```

For the other layers add `--entity-kind protein` or `transcript` to both ptmcurve commands. ptmcurve writes its bundle in
minutes, whatever the table's unit.

- One layer per table (`entity`), as PhosKinTime reads one ptmcurve bundle per layer.
- A time without a value is a row with an empty `value`; imputed values are left empty and counted.
- `condition` is `default` when the study declares none.
- A row without a canonical id (unresolved or refused) is exported under an id starting `unmapped:` and listed in the metadata with its status and reason. ptmcurve leaves its `ptm_id` empty, and PhosKinTime leaves the row out.
- Two stored entities with one canonical id (such as the protein given both as `P04637` and `P04637-1`) are refused with 422: a table can hold only one series per id. `/records` serves both.
- `value_type=log2_intensity` gives absolute values including the baseline, for studies ingested as intensities since 1.2.
  Otherwise the table holds the study's log2 fold changes without the baseline (0 by definition).
- Times in days are written as hours, and the metadata says so.
- `sigma`: SEM, or SD divided by √n, carried to the log2 scale by the delta method; for a fold change computed from
  intensities it includes the baseline's. It is empty where this cannot be derived, with the reason in the metadata.

## Errors

| status | when |
|---|---|
| 403 | public mode, and the study's `redistribute` is not `true` (`/visualize`, `/records`, `/export…`) |
| 404 | no study with this id or key; for `/export` also: no values match the filters |
| 409 | the key belongs to more than one study |
| 422 | neither `study_id` nor `key`, both naming different studies, or a `value_type` this study cannot give |

## Modes

`CHRONOSPTM_MODE` (compose passes it from your shell or `.env`): `local` (default) serves every study, `public` serves the
values of `/visualize`, `/records` and the exports only for studies with `redistribute: true`. Lists and metadata are served in both.

## `/export` response

CSV, one row per `<gene>_<residue>`, with a column `condition_id` if the study has conditions and, since 1.3, a column
`replicate` if it has replicates (one row each; imputed values, if asked for, have an empty `replicate`). One column per
time (ascending), values `log2fc`. Header
`protein_ptm,0.25,1.0,2.0,3.0` in the verified example.
