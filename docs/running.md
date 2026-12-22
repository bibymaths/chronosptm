# Running the stack

Run every command from the project root. The folder should be called `chronosptm`: compose derives the name of the database
volume from it.

!!! danger "Never add `-v` to `docker compose down`"
    It deletes the database. Back up first ([First-start runbook](first_start_runbook.md), step 9).

## Docker on Fedora

Other systems: see the [Docker documentation](https://docs.docker.com/engine/install/).

```bash
sudo dnf config-manager addrepo --from-repofile https://download.docker.com/linux/fedora/docker-ce.repo
sudo dnf install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker $USER && newgrp docker     # docker without sudo
```

## Settings

`.env` holds the PostgreSQL credentials; compose builds the database URL from them. Git ignores the file.

```bash
cp .env.example .env && chmod 600 .env     # then replace every value
```

PostgreSQL reads them only when it creates a new volume. Changing the password in `.env` later does not change it in the
database.

## Migrations

| your database | do |
|---|---|
| new and empty | `docker compose run --rm --build backend alembic upgrade head`, **before** the API starts for the first time |
| has tables that the API created, or you do not know | follow the [First-start runbook](first_start_runbook.md), from the backup on |
| migrated with Alembic before | `docker compose run --rm --build backend alembic upgrade head` |

The API creates missing tables when it starts, without telling Alembic. `upgrade head` then stops with `relation "studies"
already exists` and changes nothing; the runbook's `stamp` step solves that.

After a change to the models, create a migration, read it, then apply it:

```bash
docker compose exec backend alembic revision --autogenerate -m "describe the change"
docker compose exec backend alembic upgrade head
```

`alembic downgrade base` drops all tables **with their data**.

## Start, check, stop

```bash
docker compose up -d --build
docker compose ps                          # db, backend and frontend are up
curl http://localhost:8000/health          # {"status":"ok"}; 503 if the database is not reachable
docker compose logs backend
docker compose down                        # stops everything and keeps the database
```

| service | address |
|---|---|
| API, interactive docs | <http://localhost:8000>, <http://localhost:8000/docs> |
| frontend | <http://localhost:3000> |
| database | not published; `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` |

- After a reboot only the database starts by itself; run `docker compose up -d` again.
- After a change to the frontend dependencies, start once with `docker compose up -d --build -V`. It replaces the old
  `node_modules` volume, not the database.
- The API runs from your working copy and reloads when a file in `backend/` changes, so switching branches restarts it.

## Updating

After pulling a new version, migrate **before** the API starts: it creates missing tables at startup, but no columns.

```bash
docker compose down     # never add -v here
docker compose run --rm --build backend alembic upgrade head
docker compose up -d --build -V
```

**After a new `ptmweave`, map the stored ids again** ([how](ingesting_a_study_pack.md#entities)). 0.1.2 (API 1.3) needs
ptmweave 0.3.0, which no longer maps a site on `ACC-1`; its migration takes those ids off at once, and `resolve_ids` maps
the rest again and records the version. Coming from a version before 0.1.1, every site is `unresolved` until then.

## Public mode

`CHRONOSPTM_MODE=public` (in `.env` or the shell) makes `/visualize` and `/export` answer 403 for every study whose
licence flag `redistribute` is not `true`; the default, `local`, serves everything. Check it with `curl
http://localhost:8000/health`. Public mode is not authentication: see [SECURITY](https://github.com/bibymaths/chronosptm/blob/main/SECURITY.md).

## Demo data

```bash
docker compose exec backend python backend/seed.py
```

One invented study with three sites and four times. It does nothing if the database already holds a study.

## Access from other machines

Both ports are open on this machine only. The API has no login (see
[SECURITY](https://github.com/bibymaths/chronosptm/blob/main/SECURITY.md)), so open them only in a network you trust, with
a `docker-compose.override.yml` of your own. Git ignores that file.

```yaml
services:
  backend:
    ports: !override ["8000:8000"]
  frontend:
    ports: !override ["3000:3000"]
```

This alone opens the API, not a working web page: the page calls `localhost`, CORS allows only `localhost` and `127.0.0.1`, and the Next.js
development server refuses other hosts (`allowedDevOrigins` in `frontend/next.config.js`).
