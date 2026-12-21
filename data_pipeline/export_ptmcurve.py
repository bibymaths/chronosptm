"""Write ptmcurve's long table and its metadata for one study.

    python -m data_pipeline.export_ptmcurve --key KEY --out DIR [--entity ptm_site] [--value-type log2_intensity]

Writes ``DIR/<key>.<entity>.csv`` and ``.metadata.json``. In public mode a study whose licence does not allow serving
its values is refused, as by the API."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from fastapi import HTTPException

from backend.database import SessionLocal
from backend.main import API_VERSION, resolve_study
from backend.records import ptmcurve_table


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--key", required=True, help="study key")
    parser.add_argument("--out", required=True, help="folder to write into (keep it outside the repository)")
    parser.add_argument("--entity", default="ptm_site", choices=["ptm_site", "protein", "transcript"])
    parser.add_argument("--value-type", choices=["log2_fc", "log2_ratio", "log2_intensity"])
    args = parser.parse_args(argv)
    with SessionLocal() as db:
        try:
            study = resolve_study(db, None, args.key)
            text, metadata = ptmcurve_table(db, study, args.entity, args.value_type, API_VERSION)
        except HTTPException as e:
            raise SystemExit(f"refused: {e.detail}") from None
        except ValueError as e:
            raise SystemExit(f"refused: {e}") from None
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    name = f"{args.key}.{args.entity}"
    (out / f"{name}.csv").write_text(text)
    (out / f"{name}.metadata.json").write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + "\n")
    print(f"written {out / name}.csv and .metadata.json: {metadata['counts']}")
    print(f"next: ptmcurve smooth --input {out / name}.csv --value-type {metadata['ptmcurve']['value_type']} "
          f"--time-unit {metadata['ptmcurve']['time_unit']} --out <folder>")


if __name__ == "__main__":
    main()
