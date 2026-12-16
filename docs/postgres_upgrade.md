# Upgrading PostgreSQL 15 to 18

PostgreSQL 18 cannot open the files of PostgreSQL 15, so compose uses a **new, empty volume**, `chronosptm_db_data_pg18`. The
old volume, `chronosptm_db_data`, is not mounted, changed or deleted. Your data move over as a dump.

!!! danger "Before you start"
    - **Do not start the whole stack after updating the code.** The API would create empty tables in the new volume, and your
      studies would seem to be gone. They would still be in the old volume.
    - **Never add `-v` to `docker compose down`**, and delete neither volume.
    - Dumps stay outside the repository.

Run the steps in one terminal, from the project root.

## 1. Choose the backup

Use the last backup if nothing was stored after it. Otherwise take a new one **before** updating the code, while PostgreSQL 15
still runs ([First-start runbook](first_start_runbook.md), step 9).

```bash
B=~/chronosptm-backup                      # the folder of the backup
DUMP=$B/chronosptm_before_ingest.sql       # the dump
BEFORE=$B/before_ingest.txt                # its fingerprint: four lines, made with fingerprint.sql
grep -c 'PostgreSQL database dump complete' "$DUMP"; cat "$BEFORE"
```

**Stop** unless this prints `1` and four lines. The `1` matters: a dump that was cut off restores **without an error**, with rows
missing.

## 2. Start PostgreSQL 18 alone

```bash
docker compose down     # never add -v here
docker compose up -d --wait db
docker compose exec -T db sh -c 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SHOW server_version;
SELECT count(*) FROM pg_tables WHERE schemaname = 'public';
SQL
```

**Stop** unless it prints version 18 and `0` tables.

## 3. Restore

```bash
docker compose exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$DUMP" > /dev/null && echo RESTORED
```

It is one transaction: after an error the database is still empty. `RESTORED` alone does not prove that everything arrived;
step 4 does.

## 4. Compare

```bash
docker compose exec -T db sh -c 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$B/fingerprint.sql" > "$B/after_pg18.txt"
diff "$BEFORE" "$B/after_pg18.txt" && echo IDENTICAL
docker compose run --rm --build backend alembic check
```

**Stop** unless you see `IDENTICAL` (same row counts and the same checksum of every stored value) and `No new upgrade
operations detected.` Then run the read-only check of [Ingesting a study pack](ingesting_a_study_pack.md), step 3, for a study
whose values you know, and compare it with your notes.

### If something does not match

Empty the **new** database and repeat from step 3. The command refuses to run on PostgreSQL 15, so it cannot hit the old data.

```bash
docker compose stop backend
docker compose exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
DO $$ BEGIN
  IF current_setting('server_version_num')::int < 180000 THEN RAISE EXCEPTION 'not PostgreSQL 18: nothing done'; END IF;
END $$;
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
SQL
```

## 5. Start everything and back up

```bash
docker compose up -d --build -V
curl http://localhost:8000/health
```

Take a fresh backup ([First-start runbook](first_start_runbook.md), step 9).

## Rollback

The old volume still holds everything up to the upgrade. Go back to the commit before the upgrade; its compose file uses
PostgreSQL 15 and the old volume.

```bash
docker compose down     # never add -v here
git switch --detach <commit before the upgrade>
docker compose up -d --build -V
```

Studies stored after the upgrade are only in the new volume: ingest them again. A dump made by version 18 is not meant for
version 15. Keep the old volume until you have worked with the new one for a while.
