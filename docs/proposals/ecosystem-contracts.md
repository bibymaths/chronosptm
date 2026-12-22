# Ecosystem contracts: what ChronosPTM does, and proposals for the other tools

A note for the maintainer, 2026-12-23. Nothing here changes another repository.

## Sources

`docs/ecosystem/CONTRACTS.md` of phoskintime is the source of truth; ChronosPTM 0.1.2 was checked against the copy in v0.7.2.

| repository | version, commit | used for |
|---|---|---|
| phoskintime | v0.7.2, `52ee3151` | the contracts: ids, units, value types, layers |
| ptmweave | 0.3.0 (PyPI) | `ptmweave map`, the canonical ids |
| ptmcurve | v0.5.0, `58c3b610` | the long table, `entities`, `--id-map`, bundle format 3 |
| phoskintime-models | `feat/study-folders`, `b0b64b1` and uncommitted work, and by message with its session | what it reads |

## Choices to confirm

1. **Transcript ids.** A transcript carries the accession of the protein it encodes, told apart by `entity_kind`. This is
   how PhosKinTime's sheets name mRNA. ptmweave has no transcript id.
2. **A pack without `value_type`** is taken as `intensity` and flagged, so that published `phoskintime-models` packs keep
   working. The contract says nothing is assumed: refuse such packs once no kit in use omits the key.
3. **`sigma`** for a value computed from intensities uses the delta method and, for a fold change, adds the baseline's.
4. **`/visualize` keeps the median** for the chart and for kits that speak API 1.1, and declares it (`aggregate`).

## Proposals

- **ptmweave:** an option for "syntax checks only". Today a caller that must not download has to catch `OfflineError` and
  pass an empty table (`data_pipeline/ids.py`).
- **ptmcurve:** a row exported as `unmapped:...` loses its reason in the bundle (`identifiers` counts it as unknown). A
  `reason` column in the long table would keep it; until then it is in ChronosPTM's metadata file.
