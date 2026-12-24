# Security policy

## Reporting a vulnerability
Please **do not** open a public issue. Use GitHub's private vulnerability reporting: the repository's **Security** tab, then
**Report a vulnerability**. Include what you found, how to reproduce it, and the affected version or commit.

If you find private data, a secret or copyrighted material that should not be here, report it the same way.

## What to expect
One person maintains this project in spare time. Reports are handled on a best-effort basis, without promised response times.
You are credited in the advisory unless you prefer otherwise.

## Supported versions
Only the `main` branch receives fixes. There are no maintained older releases.

## Deployment notes

ChronosPTM is a research prototype. Before exposing it beyond localhost:

- **Database**: the default is a SQLite file with no password; keep it, its backups and archives private. With
  PostgreSQL, the password is part of `DATABASE_URL`: keep it in the environment, never in a tracked file, and do not let
  other machines reach the server.
- **API and frontend ports**: they listen on 127.0.0.1 only. Other machines reach them only with `serve --host`.
- **CORS** allows only `http://localhost:3000` and `http://127.0.0.1:3000`; set the origin deliberately for any other deployment.
- **Licences**: run a hosted instance with `CHRONOSPTM_MODE=public`, so that values are served only for studies whose
  licence flag `redistribute` is `true` ([docs/api.md](docs/api.md)).
- **No authentication** exists on the API, including the file-upload route. Put it behind an authenticating reverse
  proxy or do not expose it. Known concerns about that route are listed in [KNOWN_ISSUES](KNOWN_ISSUES.md) (C-05 to C-07).
- **Assets**: the API has no static-file mount today, so the `/assets/...` paths stored by the ingest script are not
  served. If you add one, do not expose copyrighted papers on a public deployment
  ([docs/data-licensing.md](docs/data-licensing.md)).

## Scope
The code, container setup and configuration of this repository. Report problems in the modelling library, the viewer or the
fitted models in their own repositories.
