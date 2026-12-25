"""
FastAPI application for the ChronosPTM backend.

This module wires together the SQLAlchemy models with a REST API. It exposes
main endpoints under ``/api/v1``, and ``/health`` (version and mode):

* ``GET /api/v1/studies`` – List all studies, or find one by its exact key.
* ``GET /api/v1/search`` – Search across studies, diseases (via DOID), or genes.
* ``GET /api/v1/visualize`` – Retrieve long‑format observation data for plotting
  time‑series charts on the frontend.
* ``GET /api/v1/export`` – Export a wide‑format matrix (proteins as rows,
  timepoints as columns, log2 fold changes as values) as a downloadable CSV.

The API uses CORS middleware to allow requests from the local frontend running
on ``http://localhost:3000`` or ``http://127.0.0.1:3000`` and relies on the session factory and models
defined in ``backend/database.py`` and ``backend/models.py``.
"""

from __future__ import annotations
import json
import os
import shutil
from io import StringIO
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi import File, UploadFile, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from sqlalchemy import func, or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, object_session
import pandas as pd

from backend.database import Base, engine, get_db
from backend import models
from backend.models import Study
from backend.records import entity_parts, ptmcurve_table, publicly_servable, records, served_value_type
from backend.version import API_VERSION


# Stored metadata returned with a study, so that a client can check where a series comes from
STUDY_METADATA_FIELDS = ("license", "doi", "source", "baseline_time", "units")
CONDITION_FIELDS = ("condition_id", "stimulus", "perturbation", "dose", "description")
MODES = ("local", "public")
ENTITY = "^(ptm_site|protein|transcript)$"


def api_mode() -> str:
    """``local`` serves every study; ``public`` serves values only of studies whose licence flag allows it (C-21)."""
    mode = os.environ.get("CHRONOSPTM_MODE", "local")
    if mode not in MODES:
        raise HTTPException(status_code=500, detail=f"CHRONOSPTM_MODE must be one of {MODES}")
    return mode


def study_response(study: Study) -> Dict[str, Any]:
    """A study as the API returns it. Metadata that is missing or not a JSON object gives null fields."""
    try:
        stored = json.loads(study.study_metadata or "{}", parse_constant=lambda _: None)  # NaN is not valid JSON
    except ValueError:
        stored = {}
    if not isinstance(stored, dict):
        stored = {}
    return {
        "id": study.id,
        "name": study.name,
        "disease_doid": study.disease_doid,
        "condition": study.condition,
        "metadata": {field: stored.get(field) for field in STUDY_METADATA_FIELDS},
        "key": study.author_year,
        "baseline_time": study.baseline_time,
        "time_unit": study.time_unit,
        "impute": study.impute,
        "redistribute": study.redistribute,
        "conditions": [{field: getattr(c, field) for field in CONDITION_FIELDS} for c in study.conditions],
        "value_type": served_value_type(study),
        "input_value_type": study.input_value_type,
        "value_type_declared": study.value_type_declared,
        "time_unit_declared": study.time_unit_declared,
        "replicates_kept": study.replicates_kept,
        "stored_by_api": study.stored_by_api,
        **study_contents(study),
    }


def study_contents(study: Study) -> Dict[str, Any]:
    """Which layers a study holds, and how many of its stored values were imputed."""
    db = object_session(study)
    observations = (
        select(models.PTMTarget.entity_kind, models.Observation.is_imputed, func.count())
        .join(models.Observation, models.Observation.ptm_target_id == models.PTMTarget.id)
        .join(models.Timepoint, models.Observation.timepoint_id == models.Timepoint.id)
        .where(models.Timepoint.study_id == study.id)
        .group_by(models.PTMTarget.entity_kind, models.Observation.is_imputed)
    )
    counted = db.execute(observations).all()
    return {"layers": sorted({kind for kind, _, _ in counted}),
            "imputed_values": sum(n for _, imputed, n in counted if imputed)}


def resolve_study(db: Session, study_id: Optional[int], key: Optional[str]) -> Study:
    """The one study named by ``study_id`` or ``key``; in public mode only if its licence allows serving values."""
    if study_id is None and key is None:
        raise HTTPException(status_code=422, detail="give study_id or key")
    if key is not None:
        found = db.execute(select(Study).where(Study.author_year == key).order_by(Study.id)).scalars().all()
        if not found:
            raise HTTPException(status_code=404, detail=f"no study with key {key!r}")
        if len(found) > 1:
            raise HTTPException(status_code=409, detail=f"{len(found)} studies have key {key!r}")
        study = found[0]
        if study_id is not None and study_id != study.id:
            raise HTTPException(status_code=422, detail=f"study_id {study_id} is not the study with key {key!r}")
    else:
        study = db.get(Study, study_id)
        if study is None:
            raise HTTPException(status_code=404, detail=f"no study with id {study_id}")
    if api_mode() == "public" and not publicly_servable(study):
        raise HTTPException(status_code=403, detail=f"the licence of study {study.id} does not allow serving its values")
    return study


def observation_rows(db: Session, study: Study, genes=None, uniprot_ids=None, entity: str = "ptm_site"):
    """(observation, target, time point, condition id) of one study."""
    query = (
        db.query(models.Observation, models.PTMTarget, models.Timepoint, models.Condition.condition_id)
        .join(models.PTMTarget, models.Observation.ptm_target_id == models.PTMTarget.id)
        .join(models.Timepoint, models.Observation.timepoint_id == models.Timepoint.id)
        .outerjoin(models.Condition, models.Observation.condition_ref == models.Condition.id)
        .filter(models.Timepoint.study_id == study.id, models.PTMTarget.entity_kind == entity)
    )
    if genes:
        query = query.filter(models.PTMTarget.gene_name.in_(genes))
    if uniprot_ids:
        query = query.filter(models.PTMTarget.uniprot_id.in_(uniprot_ids))
    return query.order_by(models.Observation.id).all()


def replicate_counts(db: Session, study: Study) -> Dict[tuple, int]:
    """(entity, condition, time) -> number of measured replicates; empty for a study stored before API 1.2."""
    m = models.Measurement
    return {(target, condition, time): n for target, condition, time, n in db.execute(
        select(m.ptm_target_id, m.condition_ref, m.time_value, func.count())
        .where(m.study_id == study.id).group_by(m.ptm_target_id, m.condition_ref, m.time_value))}


def replicate_rows(db: Session, study: Study, targets: Dict[int, models.PTMTarget]) -> List[Dict[str, Any]]:
    """The wide export's rows of a study with more than one replicate, else nothing. Without the baseline, as before."""
    m = models.Measurement
    found = db.execute(select(m, models.Condition.condition_id)
                       .outerjoin(models.Condition, m.condition_ref == models.Condition.id)
                       .where(m.study_id == study.id).order_by(m.id)).all()
    found = [(row, condition) for row, condition in found
             if row.ptm_target_id in targets and row.time_value != study.baseline_time]
    if len({row.replicate for row, _ in found}) < 2:
        return []
    return [{"protein_ptm": protein_ptm(targets[row.ptm_target_id]), "condition_id": condition,
             "replicate": row.replicate, "time_value": row.time_value, "log2fc": row.value}
            for row, condition in found]


def protein_ptm(target: models.PTMTarget) -> str:
    """``<gene>_<residue>`` of a site; the gene alone for a protein or transcript."""
    return f"{target.gene_name}_{target.residue}" if target.residue else target.gene_name


def create_app() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    app = FastAPI(title="ChronosPTM API", version="0.1.4")

    # Configure CORS to allow the local frontend access during development
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Optionally create database tables if they don't exist. In production,
    # migrations via Alembic should be used instead of autogeneration.
    Base.metadata.create_all(bind=engine)

    # Define API routes in a subfunction to capture 'app' closure
    @app.get("/health")
    def health(db: Session = Depends(get_db)) -> Dict[str, str]:
        """Answer 200 if the API runs and reaches its database, 503 if it does not reach it."""
        try:
            db.execute(select(1))
        except SQLAlchemyError:
            raise HTTPException(status_code=503, detail="Database not reachable") from None
        return {"status": "ok", "api_version": API_VERSION, "mode": api_mode()}

    @app.get("/api/v1/studies")
    def list_studies(
            key: Optional[str] = Query(None, min_length=1, description="Study key, complete and in the stored case"),
            db: Session = Depends(get_db),
    ) -> List[Dict[str, Any]]:
        """List all studies, or only those with exactly this key: the name is the key, or starts with ``<key>:``.

        No match gives an empty list. More than one entry means that the key is not unique.
        """
        stmt = select(models.Study).order_by(models.Study.id)
        if key is not None:
            name = models.Study.name
            prefix = f"{key}:"
            # substr, not LIKE: "_" in a key would be a wildcard, and SQLite ignores the case
            stmt = stmt.where(or_(name == key, func.substr(name, 1, len(prefix)) == prefix))
        return [study_response(s) for s in db.execute(stmt).scalars()]

    @app.get("/api/v1/search")
    def search(
            category: str = Query(
                ..., description="Entity type to search: 'study', 'disease', or 'gene'"
            ),
            q: str = Query(..., description="Search term"),
            db: Session = Depends(get_db),
    ) -> List[Dict[str, Any]]:
        """Search studies, diseases (by DOID), or genes.

        * If ``category`` is ``study`` or ``disease``, the query matches on study
          name or disease DOID respectively.
        * If ``category`` is ``gene``, the query searches PTM targets by gene name.

        Returns a list of dictionaries containing matching entities. Invalid
        categories result in a 400 error.
        """
        category = category.lower()
        q_like = f"%{q}%"
        if category == "study":
            stmt = select(models.Study).where(models.Study.name.ilike(q_like))
            results = db.execute(stmt).scalars().all()
            return [study_response(s) for s in results]
        elif category == "disease":
            stmt = select(models.Study).where(models.Study.disease_doid.ilike(q_like))
            results = db.execute(stmt).scalars().all()
            return [study_response(s) for s in results]
        elif category == "gene":
            stmt = select(models.PTMTarget).where(models.PTMTarget.gene_name.ilike(q_like))
            results = db.execute(stmt).scalars().all()
            return [
                {
                    "id": t.id,
                    "uniprot_id": t.uniprot_id,
                    "gene_name": t.gene_name,
                    "modification_type": t.modification_type,
                    "residue": t.residue,
                    "entity_kind": t.entity_kind,
                    "site_id": t.canonical_id,
                    "id_status": t.id_status,
                }
                for t in results
            ]
        else:
            raise HTTPException(status_code=400, detail="Unsupported category; choose study, disease, or gene")

    @app.get("/api/v1/visualize")
    def visualize(
            study_id: Optional[int] = Query(None, description="ID of the study to visualise"),
            key: Optional[str] = Query(None, min_length=1, description="Study key, instead of or with study_id"),
            gene: Optional[str] = Query(None, description="Filter by gene name"),
            uniprot_id: Optional[str] = Query(None, description="Filter by UniProt accession"),
            entity: str = Query("ptm_site", pattern=ENTITY, description="ptm_site, protein or transcript"),
            db: Session = Depends(get_db),
    ) -> List[Dict[str, Any]]:
        """Return the observations of one study in long format: one value per site, condition and time.

        Replicates are reduced to their median here, which ``aggregate`` and ``n_replicates`` declare; ``/records``
        serves each of them.

        Each record names its study, site, time, log2 fold change and whether the value was imputed; since API 1.1 also
        the baseline time, the condition and the error and n of the original value, where stored.
        """
        study = resolve_study(db, study_id, key)
        rows = observation_rows(db, study, [gene] if gene else None, [uniprot_id] if uniprot_id else None, entity)
        value_type = served_value_type(study)
        parts = {ptm.id: entity_parts(ptm) for _, ptm, _, _ in rows}
        replicates = replicate_counts(db, study)

        def aggregation(obs, tp):
            """How many replicates one stored value stands for; None if the study was stored before they were kept."""
            n = replicates.get((obs.ptm_target_id, obs.condition_ref, tp.time_value), 0) if replicates else None
            return {"n_replicates": n, "aggregate": "median" if n and n > 1 else None}

        return [
            {
                "protein_ptm": protein_ptm(ptm),
                "uniprot_id": ptm.uniprot_id,
                "gene_name": ptm.gene_name,
                "modification_type": ptm.modification_type,
                "residue": ptm.residue,
                "time_value": tp.time_value,
                "time_unit": tp.time_unit,
                "log2fc": obs.log2fc,
                "is_imputed": obs.is_imputed,
                "study_id": study.id,
                "study_key": study.author_year,
                "baseline_time": study.baseline_time,
                "condition_id": condition_id,
                "error": obs.error,
                "error_type": obs.error_type,
                "n": obs.n,
                **{k: parts[ptm.id][k] for k in
                   ("site_id", "id_status", "entity_kind", "accession", "position", "ptm")},
                "value_type": value_type,
                "replicate": None,  # one value per site, condition and time; replicates are in /records
                **aggregation(obs, tp),
            }
            for obs, ptm, tp, condition_id in rows
        ]

    @app.get("/api/v1/export")
    def export(
            study_id: Optional[int] = Query(None, description="Study ID to export data from"),
            key: Optional[str] = Query(None, min_length=1, description="Study key, instead of or with study_id"),
            genes: Optional[List[str]] = Query(
                None, description="Optional list of gene names to filter by", alias="gene"
            ),
            uniprot_ids: Optional[List[str]] = Query(
                None, description="Optional list of UniProt IDs to filter by", alias="uniprot"
            ),
            entity: str = Query("ptm_site", pattern=ENTITY, description="ptm_site, protein or transcript"),
            include_imputed: bool = Query(False, description="Fill imputed cells; the CSV does not mark them"),
            db: Session = Depends(get_db),
    ) -> StreamingResponse:
        """Export a wide‑format CSV matrix ready for machine learning.

        The CSV uses the format:

        * Rows: ``<Gene>_<Residue>`` for each unique PTM target, with a ``condition_id`` column if the study has
          conditions and a ``replicate`` column if it has replicates (one row each; nothing is averaged).
        * Columns: numeric timepoints (ordered ascending).
        * Values: log2 fold change.

        Filters can be applied via ``genes`` and/or ``uniprot_ids`` to restrict
        the export to specific targets.
        """
        study = resolve_study(db, study_id, key)
        rows = observation_rows(db, study, genes, uniprot_ids, entity)
        if not rows:
            raise HTTPException(status_code=404, detail="No data found for the specified filters")
        data = [{"protein_ptm": protein_ptm(ptm), "condition_id": condition_id, "time_value": tp.time_value,
                 "log2fc": obs.log2fc if include_imputed or not obs.is_imputed else float("nan")}
                for obs, ptm, tp, condition_id in rows]
        by_replicate = replicate_rows(db, study, {ptm.id: ptm for _, ptm, _, _ in rows})
        if by_replicate:
            # imputed values belong to no replicate: with include_imputed they get a row of their own
            data = by_replicate + [{**d, "replicate": ""} for d, (obs, _, _, _) in zip(data, rows)
                                   if include_imputed and obs.is_imputed]
        df = pd.DataFrame(data)
        # Pivot to wide format (rows=protein_ptm, condition and replicate where there are any; columns=time_value)
        index = ["protein_ptm", *(["condition_id"] if df["condition_id"].notna().any() else []),
                 *(["replicate"] if by_replicate else [])]
        if df.duplicated([*index, "time_value"]).any():
            raise HTTPException(status_code=422, detail="two entities share a gene and residue; use /records")
        wide = df.pivot(index=index, columns="time_value", values="log2fc")
        # Ensure deterministic ordering of timepoints
        wide = wide.sort_index().sort_index(axis=1)
        # Convert to CSV string
        csv_buffer = StringIO()
        wide.to_csv(csv_buffer)
        csv_buffer.seek(0)
        # Stream the CSV to the client with an attachment header
        response = StreamingResponse(
            iter([csv_buffer.getvalue()]), media_type="text/csv"
        )
        response.headers[
            "Content-Disposition"
        ] = "attachment; filename=chronosptm_export.csv"
        return response

    @app.get("/api/v1/records")
    def value_records(
            study_id: Optional[int] = Query(None, description="Study ID"),
            key: Optional[str] = Query(None, min_length=1, description="Study key, instead of or with study_id"),
            entity: str = Query("ptm_site", pattern="^(ptm_site|protein|transcript|all)$"),
            include_imputed: bool = Query(False, description="Also list imputed values, flagged is_imputed"),
            db: Session = Depends(get_db),
    ) -> List[Dict[str, Any]]:
        """One self-describing record per measured value: every replicate and condition, with canonical ids."""
        return records(db, resolve_study(db, study_id, key), entity, include_imputed)

    def long_table(db, study_id, key, entity, value_type):
        study = resolve_study(db, study_id, key)
        try:
            return study, ptmcurve_table(db, study, entity, value_type, API_VERSION)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from None

    @app.get("/api/v1/export/ptmcurve")
    def export_ptmcurve_table(
            study_id: Optional[int] = Query(None),
            key: Optional[str] = Query(None, min_length=1),
            entity: str = Query("ptm_site", pattern=ENTITY),
            value_type: Optional[str] = Query(None, pattern="^(log2_fc|log2_ratio|log2_intensity)$"),
            db: Session = Depends(get_db),
    ) -> StreamingResponse:
        """ptmcurve's long table of one layer of a study; its units and licence are in ``.../metadata``."""
        study, (text, _) = long_table(db, study_id, key, entity, value_type)
        response = StreamingResponse(iter([text]), media_type="text/csv")
        response.headers["Content-Disposition"] = f"attachment; filename=chronosptm_study{study.id}_{entity}.csv"
        return response

    @app.get("/api/v1/export/ptmcurve/metadata")
    def export_ptmcurve_metadata(
            study_id: Optional[int] = Query(None),
            key: Optional[str] = Query(None, min_length=1),
            entity: str = Query("ptm_site", pattern=ENTITY),
            value_type: Optional[str] = Query(None, pattern="^(log2_fc|log2_ratio|log2_intensity)$"),
            db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        """What the long table holds: value type, time unit, baseline, licence, counts and unmapped entities."""
        return long_table(db, study_id, key, entity, value_type)[1][1]

    @app.get("/api/v1/studies/{study_id}/upload")
    async def upload_study_asset(
            study_id: int,
            file: UploadFile = File(...),
            asset_category: str = Form(..., description="'pdf', 'figure', 'table', 'raw_data', or 'supplementary'"),
            identifier: str | None = Form(None,
                                          description="e.g., 'Fig1' or 'TableS1' (Leave blank for main PDF/Raw Data)"),
            db: Session = Depends(get_db)
    ):
        # Disabled: it never loaded data, and it puts unchecked names into a file path (KNOWN_ISSUES C-05 to C-07).
        # Docker mounted the folder read-only; without Docker it would be writable.
        raise HTTPException(status_code=501, detail="upload is disabled: put the study folder in place and run "
                                                    "`pixi run ingest` (docs/ingesting_a_study_pack.md)")
        # 1. Find the study
        study = db.query(Study).filter(Study.id == study_id).first()
        if not study:
            raise HTTPException(status_code=404, detail="Study not found")

        # 2. Get the base name (Fallback to Study ID if author_year is missing)
        base_name = study.author_year if study.author_year else f"Study_{study.id}"

        # 3. Extract the file extension (e.g., 'pdf', 'png', 'xlsx')
        extension = file.filename.split('.')[-1]

        # 4. Construct the new, standardized filename
        if asset_category == "pdf":
            new_filename = f"{base_name}.{extension}"  # -> Smith2023.pdf
        elif asset_category in ["figure", "table", "supplementary"]:
            if not identifier:
                raise HTTPException(status_code=400, detail="Figures and Tables require an identifier (e.g., 'Fig1')")
            new_filename = f"{base_name}_{identifier}.{extension}"  # -> Smith2023_Fig1.png
        elif asset_category == "raw_data":
            new_filename = f"{base_name}_RawData.{extension}"  # -> Smith2023_RawData.xlsx
        else:
            new_filename = f"{base_name}_{asset_category}.{extension}"

        # 5. Save the file (unreachable while the route is disabled, see above)
        file_path = f"/app/assets/{new_filename}"
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        # 6. Update the database record with the new URL
        public_url = f"/assets/{new_filename}"
        if asset_category == "pdf":
            study.paper_pdf_path = public_url
        elif asset_category == "raw_data":
            study.raw_data_path = public_url
        else:
            # For figures/tables, you might just save them to a general supplementary_path
            # or create a separate table for multiple images later.
            study.supplementary_path = public_url

        db.commit()

        return {
            "message": "File uploaded and renamed successfully",
            "saved_as": new_filename,
            "url": public_url
        }

    return app
app = create_app()
