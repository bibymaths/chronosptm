---
title: Home
---

<div class="hero" markdown>
![ChronosPTM](assets/brand/wordmark-light.svg#only-light)
![ChronosPTM](assets/brand/wordmark-dark.svg#only-dark)
</div>

ChronosPTM stores curated time-resolved PTM series (log2 fold change over time), normalises them with an ETL engine, and
serves them through a REST API.

--8<-- "README.md:status"

## Pages

| page | content |
|---|---|
| [Running the stack](running.md) | settings, migrations, start and stop, ports |
| [Architecture](architecture.md) | components, versions, folders |
| [Data model](data-model.md) | the four tables and what each column means |
| [ETL](etl.md) | exactly what the pipeline does to a raw file |
| [API](api.md) | endpoints, parameters, response shapes |
| [Fetch contract](fetch_contract.md) | what `phoskintime-models` reads, and what it has to add |
| [Interoperability](interoperability.md) | using ChronosPTM data in phoskintime and related tools |
| [Curating studies](curating_studies.md) | versioning study folders with DVC |
| [Ingesting a study pack](ingesting_a_study_pack.md) | loading a `pkt-models` pack and checking what was stored |
| [Data licensing](data-licensing.md) | what may be stored and served |
| [First-start runbook](first_start_runbook.md) | bringing an existing database up to date and starting the stack |
| [Upgrading PostgreSQL](postgres_upgrade.md) | moving a PostgreSQL 15 database to 18, and the way back |
| [Development](development.md) | setup, tests, conventions |
| [Known issues](known_issues.md) | what is broken or incomplete |
| [Snapshot idea](snapshot_export_idea.md) | a design note; nothing is implemented |
| [Maintainer runbook](maintainer_runbook.md) | GitHub settings the owner applies |

--8<-- "README.md:ecosystem"
