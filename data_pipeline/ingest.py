import json
import os
import sys
from pathlib import Path

from backend.database import SessionLocal
from backend.models import Study
from backend.version import API_VERSION
from data_pipeline.etl_processor import FOLD_CHANGES, INTENSITIES, VALUE_TYPES, ETLProcessor

ROOT = Path(__file__).resolve().parents[1]       # the repository

# metadata.json keys that are stored elsewhere; all others (licence, source, DOI, ...) go to Study.study_metadata
STORED_ELSEWHERE = {"study_name", "author_year", "disease_doid", "condition", "column_mapping", "conditions",
                    "error_mapping", "n_mapping", "error_type", "impute", "value_type", "replicate_mapping"}
# Provenance keys that may be given; any other key is an error
PROVENANCE = {"doi", "license", "redistribute", "source", "baseline_time", "time_unit", "units", "readout",
              "data_origin", "digitization_uncertainty_abs", "baseline_note", "citation"}
TIME_UNITS = ("seconds", "minutes", "hours", "days")


def study_options(meta: dict) -> dict:
    """The ingest options of metadata.json, checked. Raises ValueError on a value that cannot be stored as meant."""
    unknown = sorted(set(meta) - STORED_ELSEWHERE - PROVENANCE)
    if unknown:
        raise ValueError(f"unknown key(s) in metadata.json: {unknown}")
    unit = meta.get("time_unit", "hours")
    if unit not in TIME_UNITS:
        raise ValueError(f"time_unit {unit!r} is not one of {TIME_UNITS}")
    value_type = meta.get("value_type", "intensity")
    if value_type not in VALUE_TYPES:
        raise ValueError(f"value_type {value_type!r} is not one of {VALUE_TYPES}")
    citation = meta.get("citation")
    if citation is not None and (not isinstance(citation, str) or not citation.strip()):
        raise ValueError("citation must be the reference of the source article as text, or left out")
    impute = meta.get("impute", True)
    if not isinstance(impute, bool):
        raise ValueError(f"impute must be true or false, not {impute!r}")
    times = [float(t) for t in meta["column_mapping"].values()]
    baseline = meta.get("baseline_time")
    if value_type in INTENSITIES:
        if baseline is not None and float(baseline) != min(times):
            raise ValueError(f"baseline_time {baseline} is not the earliest time of column_mapping ({min(times)})")
        baseline = min(times)
    elif value_type in FOLD_CHANGES:
        if baseline is None or float(baseline) > min(times):
            raise ValueError(f"{value_type} needs a baseline_time at or before the earliest time")
        baseline = float(baseline)
    elif baseline is not None:
        raise ValueError("a log2_ratio series has no baseline_time")
    redistribute = meta.get("redistribute")
    return {"time_unit": unit, "impute": impute, "baseline_time": baseline,
            "input_value_type": value_type, "value_type_declared": "value_type" in meta,
            "time_unit_declared": "time_unit" in meta, "replicates_kept": True, "stored_by_api": API_VERSION,
            "redistribute": redistribute if isinstance(redistribute, bool) else None}


def assets_dir(folder: str | Path | None = None) -> Path:
    """The folder that holds the study folders: the argument, else ``CHRONOSPTM_ASSETS``, else ``assets/`` in the
    repository."""
    if folder is not None:
        return Path(folder).expanduser()
    if os.environ.get("CHRONOSPTM_ASSETS"):
        return Path(os.environ["CHRONOSPTM_ASSETS"]).expanduser()
    return ROOT / "assets"


def process_all_folders(folder: str | Path | None = None):
    packs = assets_dir(folder)
    if not packs.is_dir():
        raise FileNotFoundError(f"no study folder at {packs}")
    print(f"\n🔍 Scanning {packs} for new study folders...\n")

    # Iterate through every item in the assets folder
    for study_folder in sorted(packs.iterdir()):
        if not study_folder.is_dir():
            continue  # Skip loose files, only look at folders

        author_year = study_folder.name
        meta_file = study_folder / "metadata.json"

        if not meta_file.exists():
            print(f"⚠️  Skipping '{author_year}': No metadata.json found.")
            continue

        # Open database session
        with SessionLocal() as db:
            # Check if we already ingested this study
            existing_study = db.query(Study).filter(Study.author_year == author_year).first()
            if existing_study:
                print(f"⏩ Skipping '{author_year}': Already exists in database.")
                continue

            print(f"⚙️  Beginning ingestion for new study: {author_year}")

            # Load the metadata
            with open(meta_file, 'r') as f:
                # Python writes missing numbers as NaN, which is not valid JSON: read them as null
                meta = json.load(f, parse_constant=lambda _: None)
            provenance = {key: value for key, value in meta.items() if key not in STORED_ELSEWHERE}
            try:
                options = study_options(meta)
            except (ValueError, KeyError, TypeError) as e:
                print(f"❌ Error for '{author_year}': {e}. Nothing stored.")
                continue

            # Categorize the files in this specific folder
            paper_path, raw_data_path, supp_path = None, None, None

            for file in study_folder.iterdir():
                url_path = f"/assets/{author_year}/{file.name}"
                ext = file.suffix.lower()

                if ext == '.pdf':
                    paper_path = url_path
                elif ext in ['.txt', '.csv', '.tsv']:
                    raw_data_path = url_path
                elif ext in ['.png', '.jpg', '.jpeg', '.svg'] or ("Fig" in file.name or "Table" in file.name):
                    supp_path = url_path

            if not raw_data_path:
                print(f"❌ Error for '{author_year}': No raw data file (.txt, .csv) found. Aborting this folder.")
                continue

            for key, declared in (("value_type", "intensity"), ("time_unit", "hours")):
                if key not in meta:
                    print(f"⚠️  '{author_year}' declares no {key}: taken as {declared!r} and flagged as not declared.")

            # Save Study to Database
            new_study = Study(
                name=meta.get("study_name", "Unknown Study"),
                author_year=author_year,
                study_metadata=json.dumps(provenance, ensure_ascii=False) if provenance else None,
                disease_doid=meta.get("disease_doid", "Unknown"),
                condition=meta.get("condition", "Unknown"),
                **options,
            )
            db.add(new_study)
            # Only assign the id: process_file commits the study together with its
            # data, so a failed ETL leaves nothing behind and can be retried.
            db.flush()

            # Run ETL
            try:
                processor = ETLProcessor(column_mapping=meta["column_mapping"], time_unit=options["time_unit"],
                                         impute=options["impute"], error_mapping=meta.get("error_mapping"),
                                         error_type=meta.get("error_type"), n_mapping=meta.get("n_mapping"),
                                         conditions=meta.get("conditions"), value_type=options["input_value_type"],
                                         baseline_time=options["baseline_time"],
                                         replicate_mapping=meta.get("replicate_mapping"))
                processor.process_file(
                    path=str(study_folder / Path(raw_data_path).name),
                    study_id=new_study.id,
                    disease_doid=new_study.disease_doid,
                    condition=new_study.condition,
                    session=db
                )
                report = processor.report
                print(f"✅ Successfully ingested '{author_year}'!")
                print(f"   {report['rows']} rows read, {report['stored']} stored, {len(report['dropped'])} dropped; "
                      f"{report['imputed_values']} values imputed")
                for gene, ptm, reason in report["dropped"]:
                    print(f"   dropped {gene} {ptm}: {reason}")
                unmapped = report["unmapped"]
                if unmapped:
                    print(f"   {len(unmapped)} rows without a canonical id (stored):")
                for gene, ptm, reason in unmapped:
                    print(f"   unmapped {gene} {ptm}: {reason}")
                print()
            except Exception as e:
                print(f"❌ ETL Failed for '{author_year}': {e}")
                db.rollback()


if __name__ == "__main__":
    try:
        process_all_folders(sys.argv[1] if len(sys.argv) > 1 else None)
    except FileNotFoundError as error:
        sys.exit(f"❌ {error}")
    print("🎉 All directory scans complete.")

# TODO: Test ingestion with a single study folder
# TODO: Add logging instead of print statements for better monitoring in production
# TODO: Handle exceptions more gracefully and provide detailed error messages
