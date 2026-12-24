# Running without Docker

ChronosPTM runs as your own user, without Docker or root: [pixi](https://pixi.sh) installs Python 3.12 and Node.js 26 into
`.pixi/` in the project folder, and the database is one SQLite file. It works on Linux (x86-64 and ARM) and on macOS with
Apple silicon. Run every command from the project root.

## Install

pixi installs into `~/.pixi` and needs no root ([other ways](https://pixi.sh/latest/#installation)):

```bash
curl -fsSL https://pixi.sh/install.sh | sh          # once per machine; open a new terminal afterwards
git clone https://github.com/bibymaths/chronosptm.git && cd chronosptm
pixi install                                        # Python, Node.js and the packages of pixi.lock
```

## Start, check, stop

```bash
pixi run migrate                            # creates data/chronosptm.db, or brings it up to date
pixi run serve                              # the API; Ctrl-C stops it
curl http://127.0.0.1:8000/health           # in a second terminal: {"status":"ok",...}
pixi run python backend/seed.py             # optional: one invented study; does nothing if a study is stored
pixi run frontend                           # the page; the first start installs its packages
```

| service | address |
|---|---|
| API, interactive docs | <http://127.0.0.1:8000>, <http://127.0.0.1:8000/docs> |
| frontend | <http://127.0.0.1:3000> |

Both listen on this machine only, and the API has no login. `serve` refuses a database that is not at the newest
migration, and says so: run `pixi run migrate`. Nothing starts by itself after a reboot.

## Commands

Each is `pixi run <task>`; words after the task name go to the command, as in `pixi run ingest ~/packs`. Outside pixi
the same commands are `python -m backend.cli <task>`, in any environment with the packages of `pyproject.toml`.

| task | does |
|---|---|
| `serve` | the API. `--reload` restarts it when a file in `backend/` or `data_pipeline/` changes; `--port`, `--host` |
| `migrate` | creates or updates the tables (Alembic) |
| `ingest [FOLDER]` | loads every new study folder in FOLDER, else in `$CHRONOSPTM_ASSETS`, else in `assets/` ([Ingesting a study pack](ingesting_a_study_pack.md)) |
| `backup FILE` | a copy of the SQLite database, made while it runs |
| `archive FOLDER` | every table as a Parquet file, with a manifest of SHA-256s |
| `copy URL` | every row of the database at URL into a new, empty database, for example from PostgreSQL |
| `test` | the Python tests |
| `frontend` | the Next.js page, in development mode |

## The database

Without `DATABASE_URL`, the commands use `data/chronosptm.db` in the project folder; git ignores `data/`. To keep it
elsewhere, give an absolute path (four slashes):

```bash
export DATABASE_URL=sqlite:////home/me/chronosptm/chronosptm.db
```

ChronosPTM opens SQLite in WAL mode, so the API keeps answering during an ingest or a backup. WAL keeps
`chronosptm.db-wal` and `chronosptm.db-shm` next to the database: **never copy the `.db` file alone while anything uses
it**; make a backup instead.

PostgreSQL still works: `DATABASE_URL=postgresql+psycopg2://user:password@host:5432/name`. ChronosPTM no longer starts a
server for it; back it up with `pg_dump`. `archive` and `copy` work on it, `backup` does not.

## Back up and archive

```bash
pixi run backup backups/chronosptm-$(date +%F).db
pixi run archive archives/$(date +%F)
```

**backup** uses SQLite's online backup, so the copy is consistent even while the API or an ingest runs. It checks the copy
with `PRAGMA integrity_check` and never overwrites a file. To restore it, stop `serve`, move the database and its `-wal` and
`-shm` files away, and put the copy in its place as `data/chronosptm.db`.

**archive** writes one `<table>.parquet` per table, `manifest.json` and `SHA256SUMS`. The manifest names the database
type, API version, migration, the pandas and pyarrow versions, and the rows and SHA-256 of every file. Check a copy with:

```bash
cd archives/2026-12-25 && sha256sum --check SHA256SUMS
```

The same database, archived with the same pandas and pyarrow, gives the same bytes; no time is recorded. The archive is
for reading (pandas, R, DuckDB), not for restoring: keep backups for that.

Both hold **every study, whatever its licence**. Keep them as private as the database ([Data licensing](data-licensing.md)).
Git ignores `backups/`, `archives/`, `*.db` and `*.parquet`, and the public-safety check refuses them.

## Updating

```bash
git pull --ff-only
pixi install
pixi run backup backups/before-update-$(date +%F).db
pixi run migrate
pixi run serve
```

After a new `ptmweave`, map the stored ids again ([how](ingesting_a_study_pack.md#entities)).

## Moving from the Docker setup

Up to 0.1.2, ChronosPTM ran in Docker with PostgreSQL, and your data are still in the volume `chronosptm_db_data`. `copy`
reads them, writes them into a new SQLite database and then compares every row of both. It changes nothing in
PostgreSQL. On Linux the host reaches the database container directly; no port has to be published.

1. Keep a dump, outside the repository. Go on only if the check prints 1: a dump that stopped early lacks the line. (Newer
   `pg_dump` writes a `\unrestrict` line after it, so do not look only at the last lines.)

    ```bash
    B=~/chronosptm-backup; mkdir -p "$B"; chmod 700 "$B"
    docker start chronosptm-db-1
    docker exec chronosptm-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$B/before-sqlite.sql"
    grep -c '^-- PostgreSQL database dump complete' "$B/before-sqlite.sql"     # must print 1
    ```

2. Copy. The database must be at the last migration of 0.1.2 (`c85e2d7a4f13`); `copy` checks it. `.env` holds the old
   credentials; the shell fills them in, so the password is not in the command history, and `copy` never prints it.

    ```bash
    set -a && . ./.env && set +a
    DB=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' chronosptm-db-1)
    pixi run copy "postgresql+psycopg2://$POSTGRES_USER:$POSTGRES_PASSWORD@$DB:5432/$POSTGRES_DB"
    ```

    It ends with `copied; every row equal in both databases` and the rows of every table. It refuses a database that
    already has tables, so it never changes an existing one: use a new file.

3. Start with `pixi run serve` and check your studies. Docker, the volume and `.env` are no longer used; remove them when
   you no longer need them, and keep the dump.

## Public mode

`CHRONOSPTM_MODE=public pixi run serve` makes `/visualize`, `/records` and the exports answer 403 for every study whose
licence flag `redistribute` is not `true`; the default, `local`, serves everything. `/health` shows the mode. Public mode
is not authentication: see [SECURITY](https://github.com/bibymaths/chronosptm/blob/main/SECURITY.md).

## Access from other machines

`pixi run serve --host 0.0.0.0` opens the API to the network. It has no login, so do this only in a network you trust.
This alone does not give a working web page: the page calls `localhost`, CORS allows only `localhost` and `127.0.0.1`,
and the Next.js development server refuses other hosts (`allowedDevOrigins` in `frontend/next.config.js`).

## A database whose tables the API created

The API creates missing tables when it starts, without telling Alembic. `serve` checks the migration first, but a database
on which the API was started some other way (`uvicorn backend.main:app`, or Docker before it was removed) may have them.
`migrate` then stops with `table studies already exists` and changes nothing. Back up, then record the first migration and
migrate:

```bash
pixi run python -m alembic -c backend/alembic.ini stamp 52b5b9f92e83
pixi run migrate
pixi run python -m alembic -c backend/alembic.ini check      # "No new upgrade operations detected."
```

If `check` reports anything else, stop and find out why before you add data.
