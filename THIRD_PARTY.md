# Third-party material

ChronosPTM is MIT-licensed ([LICENSE](LICENSE)). The following are used, not redistributed here; they are installed
from their own distributions under their own licences:

| component | use |
|---|---|
| FastAPI, Uvicorn, Starlette | API server |
| SQLAlchemy, Alembic, psycopg2 | database layer and migrations |
| SQLite | default database (in Python's standard library) |
| PostgreSQL | optional database |
| pyarrow | Parquet files of `archive` |
| pixi, conda-forge | Python and Node.js without Docker or root |
| pandas, NumPy | ETL |
| DVC | versioning of study data folders |
| Next.js, React, Tailwind CSS | frontend |

## Study data and papers

Publications, supplementary files, figures and the numerical values in the database belong to their authors and
publishers. They are **not** under the MIT licence; see [DATA_LICENSE.md](DATA_LICENSE.md).

Check the exact licence of each dependency in its distribution (`pip show`, `npm ls`) before redistributing a build
or container image.
