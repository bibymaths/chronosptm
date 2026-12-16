# First-start runbook

For an existing PostgreSQL 18 volume (`chronosptm_db_data_pg18`) whose tables the API created, without Alembic. Data of
PostgreSQL 15 (`chronosptm_db_data`) have to move first: [Upgrading PostgreSQL](postgres_upgrade.md). For a new,
empty database see [Running the stack](running.md).

!!! danger "Two rules"
    - **Never add `-v` to `docker compose down`.** It deletes the database.
    - **Dumps stay outside the repository.** They hold the whole database.

Run the steps in order, in one terminal, from the project root. The folder must be called `chronosptm`: compose derives the
name of the volume from it.

| step | changes the database? |
|---|---|
| 1. Copy, 2. Dump and check, 3. Build | no |
| 4. Start the database | no rows; PostgreSQL writes its own files |
| 5. Stamp | **yes**: only Alembic's version table |
| 6. Check | no |
| 7. Add the column, only if step 6 asks for it | **yes**: one empty column; stored values stay the same |
| 8. Start everything | creates tables only if some are missing |
| 9. Fresh backup | no |
| 10. Ingest | **yes**: adds one study |
| 11. Check the study | no |

## 1. Copy the volume

```bash
B=~/chronosptm-backup; mkdir -p "$B"; chmod 700 "$B"
docker compose down     # never add -v here
docker run --rm -v chronosptm_db_data_pg18:/from:ro -v chronos_pg18_copy:/to postgres:18 cp -a /from/. /to/
docker run -d --name chronos-pg18 --env-file .env -v chronos_pg18_copy:/var/lib/postgresql postgres:18
until docker exec chronos-pg18 pg_isready -h 127.0.0.1; do sleep 1; done
```

## 2. Dump the copy and check the dump

```bash
cat > "$B/fingerprint.sql" <<'SQL'
SELECT 'studies', count(*), md5(string_agg(s::text, '|' ORDER BY id)) FROM studies s;
SELECT 'ptm_targets', count(*), md5(string_agg(p::text, '|' ORDER BY id)) FROM ptm_targets p;
SELECT 'timepoints', count(*), md5(string_agg(concat_ws(',', id, study_id, encode(float8send(time_value), 'hex'), time_unit), '|' ORDER BY id)) FROM timepoints;
SELECT 'observations', count(*), md5(string_agg(concat_ws(',', id, ptm_target_id, timepoint_id, encode(float8send(log2fc), 'hex'), is_imputed), '|' ORDER BY id)) FROM observations;
SQL
docker exec chronos-pg18 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$B/chronosptm_pg18.sql"
docker exec -i chronos-pg18 sh -c 'psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$B/fingerprint.sql" > "$B/before.txt"
tail -n 5 "$B/chronosptm_pg18.sql"; cat "$B/before.txt"
```

**Stop** unless the dump ends with `PostgreSQL database dump complete` and `before.txt` has four lines. Then remove the copy:

```bash
docker rm -f chronos-pg18; docker volume rm chronos_pg18_copy
```

## 3. Build

```bash
docker compose build backend
```

## 4. Start only the database

```bash
docker compose up -d --wait db
```

The API must not run yet: it creates missing tables when it starts.

## 5. Stamp the baseline

```bash
docker compose run --rm backend alembic stamp head
```

Use `head` only while `52b5b9f92e83` is the newest migration; later, stamp `52b5b9f92e83` and run `alembic upgrade head`.

## 6. Check the schema

```bash
docker compose run --rm backend alembic check
```

| output | do |
|---|---|
| `No new upgrade operations detected.` | go to step 8 |
| exactly one operation, `add_column` of `studies.author_year` | step 7 |
| anything else | stop and find out why |

## 7. Add the missing column

Databases created before `author_year` was added to the models lack it, and ingest and study search fail without it.

```bash
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER TABLE studies ADD COLUMN author_year VARCHAR(64);"'
docker compose run --rm backend alembic check     # must now report no operations
```

## 8. Start everything

```bash
docker compose up -d --build -V
```

`-V` replaces the old `node_modules` volume of the frontend.

## 9. Fresh backup

Step 7 changes the `studies` fingerprint, so take a new one before adding data:

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$B/chronosptm_before_ingest.sql"
docker compose exec -T db sh -c 'psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$B/fingerprint.sql" > "$B/before_ingest.txt"
tail -n 5 "$B/chronosptm_before_ingest.sql"; cat "$B/before_ingest.txt"
```

The same check as in step 2 applies.

## 10. Ingest and 11. check

Follow [Ingesting a study pack](ingesting_a_study_pack.md): prepare, ingest, then its read-only check. Compare the result
with your own notes on the series; expected values of a real study do not belong in this public page.
