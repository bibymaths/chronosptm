# Ecosystem contracts: what ChronosPTM does, and proposals for the other tools

A note for the maintainer, 2026-12-22. Nothing here changes another repository.

## Sources

The contract was given as text; the file it names, `phoskintime/docs/ecosystem/CONTRACTS.md`, was not found, neither in
the working copies nor on any pushed branch. If it is written later, it takes precedence and should be checked against
this page.

| repository | branch, commit | used for |
|---|---|---|
| phoskintime | `develop` `c4f89ef`, plus uncommitted `phoskintime/study/` and `docs/Documentation/study.md` | ids, sheet columns, value types, layers |
| ptmweave | `feat/ecosystem-0.2` `4d69927`, uncommitted changes; released 0.1.0 as a dependency | `ids.py`, `map` |
| ptmcurve | `main` `8ae114f` | the long table and its reader |
| phoskintime-models | `main` `749eb9e` (GitHub), and by message with its session | what it reads; its tests |

## Choices to confirm

1. **Transcript ids.** A transcript carries the accession of the protein it encodes, told apart by `entity_kind`. This is
   how PhosKinTime's sheets name mRNA. ptmweave has no transcript id.
2. **Unmapped rows in the ptmcurve export** get an id starting `unmapped:`. PhosKinTime would refuse such an id as not
   canonical; it must be filtered or mapped there first.
3. **A pack without `value_type`** is taken as `intensity` and flagged, so that published `phoskintime-models` packs keep
   working. The contract says nothing is assumed: refuse such packs once the kit writes the key.
4. **`sigma`** for a value computed from intensities uses the delta method and, for a fold change, adds the baseline's.

## Proposals

- **ptmweave:** release `map`; ChronosPTM then calls `ptmweave.map` in place of its own copy of the row rules
  (`data_pipeline/ids.py`).
- **ptmcurve:** carry `protein, gene, residue, position, ptm` through to the bundle, as PhosKinTime's
  `ptmcurve_ids` proposal asks; the export could then add them.
- **phoskintime-models:** write `value_type: intensity` in packs; accept `api_version` 1.2 in the live test (it asserts
  1.1); use `/records` for replicates and layers.
- **phoskintime:** say how a study should read a bundle whose ids include `unmapped:` rows.
