# Idea: snapshot export

**A design note. Nothing here is implemented, and nothing is planned.**

## Problem

A fit refers to the records it used by a hash. The database can change after the fit, so the records cannot be fetched
again with certainty. A read-only snapshot of one study or of the whole database would fix that.

## Measure first

Whether a format such as Zarr is worth it depends on the size. These commands only read the database; the archive lists
the rows of every table:

```bash
du -h data/chronosptm.db*
pixi run archive /tmp/chronosptm-size && grep -A3 '"table"' /tmp/chronosptm-size/manifest.json
```

`pixi run archive` already writes the whole database as Parquet with a manifest of SHA-256s
([Running without Docker](running_without_docker.md#back-up-and-archive)); the per-study files below are still an idea.

## Options

| option | suits | cost |
|---|---|---|
| CSV plus a metadata JSON per study | kilobytes to a few megabytes | none: readable anywhere, easy to hash |
| Parquet | many studies, column reads | one dependency |
| Zarr | large dense arrays read in chunks | one dependency; PTM series are small and sparse, so probably no gain |

For curated series the first option is probably enough.

## Conditions for any of them

- The licence decides: only studies with `redistribute: true` may leave the private database.
- Every file carries the study key, DOI, licence, baseline time, units and the imputation flags.
- Same input, same bytes: otherwise the hash is useless.
