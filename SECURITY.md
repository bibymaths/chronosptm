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

- **Credentials**: they come only from an untracked `.env` (template: `.env.example`). Use a long random password.
- **Database port**: `docker-compose.yml` does not publish PostgreSQL; only the other services can reach it. Keep it so.
- **API and frontend ports**: published on 127.0.0.1 only. Other machines reach them only if you override that.
- **CORS** allows only `http://localhost:3000` and `http://127.0.0.1:3000`; set the origin deliberately for any other deployment.
- **No authentication** exists on the API, including the file-upload route. Put it behind an authenticating reverse
  proxy or do not expose it. Known concerns about that route are listed in [KNOWN_ISSUES](KNOWN_ISSUES.md) (C-05 to C-07).
- **Assets**: the API has no static-file mount today, so the `/assets/...` paths stored by the ingest script are not
  served. If you add one, do not expose copyrighted papers on a public deployment
  ([docs/data-licensing.md](docs/data-licensing.md)).

## Scope
The code, container setup and configuration of this repository. Report problems in the modelling library, the viewer or the
fitted models in their own repositories.
