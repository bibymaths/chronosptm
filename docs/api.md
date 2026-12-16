# API

Base path `/api/v1`. No authentication. CORS allows `http://localhost:3000` and
`http://127.0.0.1:3000`. Interactive docs at `/docs` (FastAPI).

| endpoint | check | description |
|---|---|---|
| `GET /studies` | ran | all studies, ordered by id |
| `GET /studies?key=…` | ran | studies with exactly this key, as a list: the name equals the key or starts with `<key>:`. Case-sensitive, no wildcards; empty list if there is none |
| `GET /search?category=study\|disease\|gene&q=…` | read | `study`: match on name; `disease`: match on DOID; `gene`: PTM targets by gene name (case-insensitive substring). 400 on another category. |
| `GET /visualize?study_id=&gene=&uniprot_id=` | ran | observations in long format |
| `GET /export?study_id=&gene=&uniprot=` | ran | wide CSV; `gene` and `uniprot` may be repeated; 404 if nothing matches |
| `GET /studies/{id}/upload` | read | file upload, declared with GET (KNOWN_ISSUES C-06, C-07) |
| `GET /health` (no base path) | ran | 200 `{"status": "ok"}`; 503 if the database is not reachable |

## Study response

`/studies` and `/search` (study, disease) return a list of objects: `id`, `name`, `disease_doid`, `condition`, and `metadata`
with `license`, `doi`, `source`, `baseline_time` and `units` as stored at ingest; a field that was not stored is `null`.
Invented example:

```json
{"id": 7, "name": "Synthetic2026_demo: invented series", "disease_doid": "Unknown", "condition": "invented",
 "metadata": {"license": "CC-BY-4.0", "doi": "10.0000/invented", "source": {"figure": "Fig. 0"}, "baseline_time": 0.0,
              "units": "invented units"}}
```

`/search` finds parts of names, and `_` matches any character there: a key also finds longer keys that contain it. Use
`/studies?key=` to find one study, and accept the answer only if it has exactly one entry.

## `/visualize` response

List of objects: `protein_ptm` (`<gene>_<residue>`), `uniprot_id`, `gene_name`, `modification_type`, `residue`,
`time_value`, `time_unit`, `log2fc`, `is_imputed`. It has no study-level metadata and no baseline time.

## `/export` response

CSV, one row per `<gene>_<residue>`, one column per time (ascending), values `log2fc`. Header
`protein_ptm,0.25,1.0,2.0,3.0` in the verified example.
