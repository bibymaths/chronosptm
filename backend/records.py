"""The stored values as self-describing records, and the long table that ptmcurve reads (API 1.2).

A record names its entity by ptmweave's canonical id beside readable columns, and declares its time unit, value type
and baseline. Replicates and conditions are served one by one. Imputed values are never presented as measured.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import re
from collections import Counter
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend import models

_RESIDUE = re.compile(r"^([A-Z])(\d+)$")
PTMCURVE_TIME = {"seconds": ("s", 1.0), "minutes": ("min", 1.0), "hours": ("h", 1.0), "days": ("h", 24.0)}
SIGMA_RULE = ("SD of the value on the log2 scale: SEM, or SD divided by the square root of n, propagated to log2 by "
              "the delta method; for a fold change computed from intensities, combined with the baseline value's. "
              "Empty where it cannot be derived.")


def publicly_servable(study: models.Study) -> bool:
    """The licence check of public mode (C-21): a study's values may be served publicly only if its licence flag says
    so. ``None`` (not stated) is no. The API in public mode and ``data_pipeline.export_public`` both use this."""
    return study.redistribute is True


def served_value_type(study: models.Study) -> str:
    """What the stored log2 numbers are."""
    return "log2_ratio" if study.input_value_type == "log2_ratio" else "log2_fc"


def entity_parts(target: models.PTMTarget) -> Dict[str, Any]:
    """The id and the readable columns of one entity."""
    canonical = target.canonical_id
    # a mapped entity is named as its id names it: a protein given as P04637-1 is P04637
    accession = canonical.split("-")[0] if canonical else target.uniprot_id or None
    site = _RESIDUE.match(target.residue or "") if target.entity_kind == "ptm_site" else None
    return {"site_id": canonical, "id_status": target.id_status, "entity_kind": target.entity_kind,
            "protein": accession, "gene": target.gene_name, "accession": accession,
            "residue": site[1] if site else None, "position": int(site[2]) if site else None,
            "ptm": target.ptm, "unmapped_reason": None if canonical else target.id_reason,
            "id_note": target.id_reason if canonical else None, "ptmweave_version": target.ptmweave_version}


def _rows(db: Session, study: models.Study, entity: str):
    """(measured rows, imputed rows): each a list of dicts with the target, condition, replicate, time and value."""
    conditions = dict(db.execute(select(models.Condition.id, models.Condition.condition_id)
                                 .where(models.Condition.study_id == study.id)).all())
    stored = (db.query(models.Observation, models.PTMTarget, models.Timepoint)
              .join(models.PTMTarget, models.Observation.ptm_target_id == models.PTMTarget.id)
              .join(models.Timepoint, models.Observation.timepoint_id == models.Timepoint.id)
              .filter(models.Timepoint.study_id == study.id))
    measured = (db.query(models.Measurement, models.PTMTarget)
                .join(models.PTMTarget, models.Measurement.ptm_target_id == models.PTMTarget.id)
                .filter(models.Measurement.study_id == study.id))
    if entity != "all":
        stored = stored.filter(models.PTMTarget.entity_kind == entity)
        measured = measured.filter(models.PTMTarget.entity_kind == entity)

    def row(target, condition_ref, replicate, time, value, extra=None):
        return {"target": target, "condition": conditions.get(condition_ref), "replicate": replicate, "time": time,
                "value": value, "m": extra}

    out = [row(t, m.condition_ref, m.replicate, m.time_value, m.value, m)
           for m, t in measured.order_by(models.Measurement.id)]
    imputed = []
    keep_observed = not out  # a study ingested before 1.2 has observations only, without replicates
    for obs, target, timepoint in stored.order_by(models.Observation.id):
        if obs.is_imputed:
            imputed.append(row(target, obs.condition_ref, None, timepoint.time_value, obs.log2fc))
        elif keep_observed:
            out.append(row(target, obs.condition_ref, "1", timepoint.time_value, obs.log2fc,
                           models.Measurement(error=obs.error, error_type=obs.error_type, n=obs.n,
                                              sigma_reason="stored before API 1.2: the level is not known"
                                              if obs.error is not None else None)))
    return out, imputed


def _sigmas(rows: List[Dict], study: models.Study) -> None:
    """Set row["sigma"] and row["sigma_reason"] for the served log2 value."""
    derived = study.input_value_type in ("intensity", "log2_intensity")
    base: Dict[tuple, list] = {}
    for r in rows:
        if r["time"] == study.baseline_time:
            base.setdefault((r["target"].id, r["condition"]), []).append(r)
    for r in rows:
        m = r["m"]
        own, reason = m.sigma if m is not None else None, m.sigma_reason if m is not None else None
        r["sigma"], r["sigma_reason"] = own, reason
        if not derived or r["time"] == study.baseline_time:
            if derived:
                r["sigma"], r["sigma_reason"] = None, None
            continue
        if own is None:
            continue
        candidates = base.get((r["target"].id, r["condition"]), [])
        if m.baseline_method == "paired":
            candidates = [b for b in candidates if b["replicate"] == r["replicate"]]
        if len(candidates) == 1 and candidates[0]["m"].sigma is not None:
            r["sigma"] = math.hypot(own, candidates[0]["m"].sigma)
        else:
            r["sigma"], r["sigma_reason"] = None, "the baseline has no single value with a known SD"


def records(db: Session, study: models.Study, entity: str = "ptm_site", include_imputed: bool = False) -> List[Dict]:
    """One record per measured value; imputed values only on request, and flagged."""
    measured, imputed = _rows(db, study, entity)
    _sigmas(measured, study)
    rows = [(r, False) for r in measured] + ([(r, True) for r in imputed] if include_imputed else [])
    out = []
    for r, is_imputed in rows:
        m = r["m"]
        out.append({
            "study_id": study.id, "study_key": study.author_year, "uniprot_id": r["target"].uniprot_id,
            **entity_parts(r["target"]),
            "condition": r["condition"], "replicate": r["replicate"], "time": r["time"],
            "time_unit": study.time_unit or _unit_of(db, study), "value": r["value"],
            "value_type": served_value_type(study), "baseline_time": study.baseline_time,
            "baseline_method": m.baseline_method if m is not None else None,
            "sigma": r.get("sigma"), "error": m.error if m is not None else None,
            "error_type": m.error_type if m is not None else None, "n": m.n if m is not None else None,
            "is_imputed": is_imputed,
        })
    return out


def _unit_of(db: Session, study: models.Study) -> Optional[str]:
    return db.execute(select(models.Timepoint.time_unit).where(models.Timepoint.study_id == study.id)
                      .limit(1)).scalar()


def _export_id(target: models.PTMTarget) -> str:
    """The canonical id, or an opaque id that says it is unmapped: an unmapped series is exported, not dropped."""
    if target.canonical_id:
        return target.canonical_id
    parts = [target.uniprot_id, target.gene_name, target.modification_type, target.residue]
    return "unmapped:" + ":".join(p for p in parts if p)


def ptmcurve_table(db: Session, study: models.Study, entity: str, value_type: Optional[str], api_version: str):
    """(CSV text, metadata) of one layer of one study as ptmcurve's long table. Raises ValueError if it cannot."""
    measured, imputed = _rows(db, study, entity)
    if not measured:
        raise ValueError(f"study {study.id} has no measured values for entity {entity!r}")
    value_type = value_type or served_value_type(study)
    absolute = value_type == "log2_intensity"
    if absolute:
        if any(r["m"] is None or r["m"].level is None for r in measured):
            raise ValueError("log2_intensity needs stored intensities: only studies ingested as intensities since 1.2")
    elif value_type != served_value_type(study):
        raise ValueError(f"this study's values are {served_value_type(study)}, not {value_type}")

    if absolute:
        for r in measured:
            r["value"], r["sigma"], r["sigma_reason"] = r["m"].level, r["m"].sigma, r["m"].sigma_reason
        skip = None
    else:
        _sigmas(measured, study)
        skip = study.baseline_time  # 0 by definition; not a measurement of change

    unit = study.time_unit or _unit_of(db, study)
    short, factor = PTMCURVE_TIME[unit]
    times: Dict[Optional[str], set] = {}
    series: Dict[tuple, Dict[float, dict]] = {}
    targets = {}
    for r in measured + imputed:
        if r["time"] != skip:
            times.setdefault(r["condition"], set()).add(r["time"])
    for r in measured:
        key = (_export_id(r["target"]), r["condition"], r["replicate"])
        other = targets.setdefault(key[0], r["target"])
        if other.id != r["target"].id:
            raise ValueError(f"two stored entities have the id {key[0]} (given as {other.uniprot_id} {other.gene_name} "
                             f"and {r['target'].uniprot_id} {r['target'].gene_name}); a table can hold only one of "
                             "them. /records serves both")
        series.setdefault(key, {})[r["time"]] = r

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(["site_id", "condition", "replicate", "time", "value", "sigma"])
    missing, rows, reasons = 0, 0, Counter()
    for key in sorted(series, key=lambda k: (k[0], k[1] or "", k[2])):
        for time in sorted(times.get(key[1], ())):
            r = series[key].get(time)
            if r is None:
                missing += 1
            elif r["sigma"] is None and r["sigma_reason"]:
                reasons[r["sigma_reason"]] += 1
            writer.writerow([key[0], key[1] or "default", key[2], repr(float(time) * factor),
                             "" if r is None else repr(float(r["value"])),
                             "" if r is None or r["sigma"] is None else repr(float(r["sigma"]))])
            rows += 1
    text = buffer.getvalue()

    try:
        stored = json.loads(study.study_metadata or "{}", parse_constant=lambda _: None)
    except ValueError:
        stored = {}
    metadata = {
        "schema": "chronosptm-ptmcurve/1", "api_version": api_version, "study_id": study.id,
        "study_key": study.author_year, "entity_kind": entity, "value_type": value_type,
        "input_value_type": study.input_value_type, "value_type_declared": study.value_type_declared,
        "time_unit": "hours" if unit == "days" else unit,
        "time_conversion": "days multiplied by 24 to hours" if unit == "days" else None,
        "baseline_time": None if study.baseline_time is None else study.baseline_time * factor,
        "baseline_rows": "included" if absolute else "left out (log2 value 0 by definition)",
        "baseline_methods": sorted({r["m"].baseline_method for r in measured
                                    if r["m"] is not None and r["m"].baseline_method}),
        "replicates_kept": study.replicates_kept, "stored_by_api": study.stored_by_api,
        "license": stored.get("license"), "redistribute": study.redistribute, "doi": stored.get("doi"),
        "source": stored.get("source"), "units_of_input": stored.get("units"),
        "sigma_rule": SIGMA_RULE, "sigma_left_empty": dict(reasons),
        "counts": {"series": len(series), "rows": rows, "missing": missing, "imputed_left_out": len(imputed)},
        "ids": {"by_status": dict(Counter(t.id_status or "not recorded" for t in targets.values())),
                "ptmweave_versions": dict(Counter(t.ptmweave_version or "not recorded" for t in targets.values()))},
        "unmapped": [{"site_id": i, "status": t.id_status, "reason": t.id_reason}
                     for i, t in sorted(targets.items()) if not t.canonical_id],
        "ptmcurve": {"value_type": value_type.replace("_", "-"), "time_unit": short},
        "table_sha256": hashlib.sha256(text.encode()).hexdigest(),
    }
    return text, metadata
