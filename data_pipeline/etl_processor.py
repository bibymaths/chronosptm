"""
ETL processor for ChronosPTM data ingestion and standardization.

This module provides a high‑level ``ETLProcessor`` class that transforms raw
quantitative proteomics data (such as MaxQuant output) into the normalized
format consumed by the ChronosPTM database. It handles messy column names,
replicate aggregation, PTM site parsing, baseline normalization, missing value
imputation, and bulk insertion into the Postgres database via SQLAlchemy.

Example usage::

    from data_pipeline.etl_processor import ETLProcessor
    from backend.database import SessionLocal
    from backend.models import Study

    # Define a column mapping from raw columns to timepoints (hours)
    column_mapping = {
        'Intensity A0 Rep1': 0,
        'Intensity A0 Rep2': 0,
        'Intensity A2 Rep1': 2,
        'Intensity A2 Rep2': 2,
        # ...
    }

    processor = ETLProcessor(column_mapping, time_unit='hour')
    with SessionLocal() as session:
        processor.process_file(
            path='path/to/quant_data.txt',
            study_id=1,
            disease_doid='DOID:162',
            condition='DrugX',
            session=session
        )

The ``process_file`` method reads the input file into a DataFrame, performs all
transformations, and writes results into the database. Rows with excessive
missing values are dropped, and imputed values are flagged accordingly.
"""

from __future__ import annotations

import os
import re
from collections import defaultdict
from typing import Dict, Iterable, List, Mapping, Tuple

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend import models

# What a data file may hold, declared as value_type. All are stored as log2 values (fold change or ratio).
VALUE_TYPES = ("intensity", "log2_intensity", "linear_fc", "log2_fc", "log2_ratio")
INTENSITIES = ("intensity", "log2_intensity")
FOLD_CHANGES = ("linear_fc", "log2_fc")
ENTITY_KINDS = ("ptm_site", "protein", "transcript")


class ETLProcessor:
    """Encapsulates the ETL logic for transforming and loading PTM time‑series data.

    Parameters
    ----------
    column_mapping : Mapping[str, float]
        A dictionary mapping raw column names in the input file to a numeric
        time value (e.g. hours). Columns not present in this mapping will be
        ignored.
    time_unit : str, optional
        A string describing the unit of the provided time values (e.g. ``'hour'``).
    """

    def __init__(self, column_mapping: Mapping[str, float], time_unit: str = "hour", *, impute: bool = True,
                 error_mapping: Mapping[str, str] | None = None, error_type: str | None = None,
                 n_mapping: Mapping[str, str] | None = None, conditions: Iterable[Mapping] | None = None,
                 value_type: str = "intensity", baseline_time: float | None = None,
                 replicate_mapping: Mapping[str, str] | None = None) -> None:
        self.column_mapping = column_mapping
        self.time_unit = time_unit
        self.impute = impute
        self.error_mapping = dict(error_mapping or {})
        self.error_type = error_type
        self.n_mapping = dict(n_mapping or {})
        self.conditions = [dict(c) for c in conditions] if conditions is not None else None
        if value_type not in VALUE_TYPES:
            raise ValueError(f"value_type {value_type!r} is not one of {VALUE_TYPES}")
        if value_type in FOLD_CHANGES and baseline_time is None:
            raise ValueError(f"value_type {value_type} needs the baseline_time the fold changes are relative to")
        self.value_type = value_type
        self.baseline_time = baseline_time
        self.replicate_mapping = dict(replicate_mapping or {})
        # Filled by process_file: rows read and stored, and why each other row was dropped
        self.report: Dict[str, object] = {}

    # -------------------------------------------------------------------------
    # PTM Standardization
    # -------------------------------------------------------------------------
    # Words that name a modification, matched at the start of a word ("Phospho (STY)", "Acetyl (K)")
    _PTM_TYPE_PATTERNS: Dict[str, str] = {
        'phospho': 'Phosphorylation',
        'acetyl': 'Acetylation',
        'ubiquitin': 'Ubiquitination',
        'methyl': 'Methylation',
        'glyco': 'Glycosylation',
        'sumo': 'Sumoylation',
    }
    # Short forms, only directly before a residue ("pY694", "acK120"). Matched anywhere, "p" made "Palmitoyl"
    # a phosphorylation (C-08).
    _PTM_SHORT_FORMS: Dict[str, str] = {'p': 'Phosphorylation', 'ac': 'Acetylation', 'ub': 'Ubiquitination',
                                        'me': 'Methylation'}
    _SHORT_FORM_REGEX = re.compile(r'(?<![A-Za-z])(p|ac|ub|me)(?=[A-Z]\d+\b)')

    _RESIDUE_REGEX = re.compile(r'([A-Z])(\d+)')

    def _standardize_ptm(self, annotation: str) -> Tuple[str, str]:
        """Standardize a PTM annotation into a modification type and residue.

        Accepts strings like ``'Phospho (STY) S473'`` or ``'pS473'`` and
        returns a tuple ``(modification_type, residue)``. Unknown patterns
        default to ``('Unknown', annotation)``.

        Parameters
        ----------
        annotation : str
            The raw PTM annotation string.

        Returns
        -------
        (mod_type, residue) : Tuple[str, str]
            The standardized modification type (capitalized) and residue label
            (e.g. ``'S473'``).
        """
        if not isinstance(annotation, str):
            return ('Unknown', str(annotation))

        lower = annotation.lower()
        mod_type = 'Unknown'
        for key, human in self._PTM_TYPE_PATTERNS.items():
            if re.search(rf'(?<![a-z]){key}', lower):
                mod_type = human
                break
        else:
            short = self._SHORT_FORM_REGEX.search(annotation)
            if short:
                mod_type = self._PTM_SHORT_FORMS[short.group(1)]
        # Extract the first residue pattern (uppercase letter + digits)
        residue_match = self._RESIDUE_REGEX.search(annotation)
        residue = residue_match.group(0) if residue_match else annotation.strip()
        return mod_type, residue

    # -------------------------------------------------------------------------
    # Data Loading and Transformation
    # -------------------------------------------------------------------------
    def _read_input(self, path: str) -> pd.DataFrame:
        """Read a raw data file into a DataFrame.

        Supports CSV or tab‑delimited files based on extension. Assumes that
        rows correspond to PTM targets and columns correspond to samples. The
        DataFrame should contain columns for the UniProt identifier, gene name,
        and PTM annotation. All intensity/abundance columns should be included
        in the ``column_mapping`` provided at initialisation.
        """
        _, ext = os.path.splitext(path)
        if ext.lower() in ('.csv', '.txt', '.tsv'):
            # Attempt to sniff delimiter: default to tab for .txt/.tsv
            sep = ',' if ext.lower() == '.csv' else '\t'
            df = pd.read_csv(path, sep=sep, low_memory=False)
        else:
            raise ValueError(f"Unsupported file extension: {ext}")
        return df

    def _aggregate_replicates(self, df: pd.DataFrame) -> Tuple[pd.DataFrame, List[float]]:
        """Aggregate replicate columns into median values by timepoint.

        The ``column_mapping`` provided at construction maps raw column names to
        numeric time values. This function collects all columns belonging to
        the same timepoint, computes the row‑wise median of those replicates,
        and returns a new DataFrame with one column per timepoint along with the
        sorted list of unique time values.

        Columns not present in the mapping are ignored.
        """
        # Group raw columns by timepoint
        timepoint_cols: Dict[float, List[str]] = defaultdict(list)
        for raw_col, time_value in self.column_mapping.items():
            if raw_col in df.columns:
                timepoint_cols[time_value].append(raw_col)

        if not timepoint_cols:
            raise ValueError("No matching columns found for provided column mapping.")

        # Compute median across replicates for each timepoint
        aggregated = pd.DataFrame(index=df.index)
        sorted_timepoints = sorted(timepoint_cols.keys())
        for time_value in sorted_timepoints:
            cols = timepoint_cols[time_value]
            # Convert to numeric, coerce errors to NaN
            numeric_df = df[cols].apply(pd.to_numeric, errors='coerce')
            aggregated[time_value] = numeric_df.median(axis=1, skipna=True)
        return aggregated, sorted_timepoints

    def _baseline_normalize(self, df: pd.DataFrame, baseline_time: float) -> pd.DataFrame:
        """Compute log2 fold change relative to the baseline timepoint.

        Steps:
        1. Convert intensities/abundances to log2 scale. Values <= 0 become NaN.
        2. Subtract the baseline column values from all other timepoints for each row.
        3. Drop the baseline column itself to yield only fold changes at later times.

        Rows with NaN in all non‑baseline columns are dropped.

        Parameters
        ----------
        df : DataFrame
            DataFrame with numeric columns keyed by timepoint (float). Each row
            corresponds to a PTM target.
        baseline_time : float
            The timepoint to use as the baseline (e.g. 0.0).
        """
        # Convert to log2; ignore warnings for invalid values
        log_df = df.copy()
        log_df = log_df.map(lambda x: np.log2(x) if pd.notna(x) and x > 0 else np.nan)

        if baseline_time not in log_df.columns:
            raise ValueError(f"Baseline timepoint {baseline_time} not found in columns.")

        baseline_col = log_df[baseline_time]
        # Compute log2 fold change relative to baseline
        fc_df = log_df.subtract(baseline_col, axis=0)
        # Drop baseline column itself
        fc_df = fc_df.drop(columns=[baseline_time])
        # Drop rows with all NaN (i.e. no valid fold change measurements)
        fc_df = fc_df.dropna(how='all')
        return fc_df

    def _impute_missing(self, df: pd.DataFrame) -> Tuple[pd.DataFrame, pd.DataFrame]:
        """Linearly interpolate missing values and flag imputed entries.

        Uses pandas' interpolation on each row (axis=1) to fill NaN gaps.
        Values originally missing will be marked as imputed in a separate
        boolean DataFrame with the same shape. Rows with more than 50%
        missing values prior to imputation are removed entirely.

        Returns
        -------
        imputed_df : DataFrame
            DataFrame of the same shape as input with NaN replaced by
            interpolated values. Rows exceeding the missing threshold are
            omitted.
        imputed_flags : DataFrame
            Boolean DataFrame indicating where values were imputed. Same shape
            and index/columns as ``imputed_df``.
        """
        if not self.impute:
            return df.copy(), pd.DataFrame(False, index=df.index, columns=df.columns)
        # Identify rows with too many missing values (>50% missing)
        thresh = df.shape[1] * 0.5
        mask = df.isna().sum(axis=1) <= thresh
        filtered = df.loc[mask].copy()

        # Prepare a boolean mask for imputed values
        imputed_flags = pd.DataFrame(False, index=filtered.index, columns=filtered.columns)
        # For each row, interpolate missing values
        for idx, row in filtered.iterrows():
            na_mask = row.isna()
            # interpolate only if there is at least one non‑NaN value
            if na_mask.any():
                interpolated = row.interpolate(method='linear', limit_direction='both')
                imputed_flags.loc[idx, na_mask & interpolated.notna()] = True
                filtered.loc[idx] = interpolated
        return filtered, imputed_flags

    def _level(self, column: pd.Series) -> pd.Series:
        """The declared values as log2: of an intensity or fold change, or as given if already log2."""
        values = pd.to_numeric(column, errors='coerce').astype(float)
        if self.value_type.startswith("log2_"):
            return values.where(np.isfinite(values))
        return np.log2(values.where(values > 0))

    def _check_columns(self, df: pd.DataFrame) -> None:
        """Refuse a data file with a column nothing reads, or without a column the metadata names."""
        known = {'UniProt', 'Gene', 'PTM', 'Condition', 'Entity', *self.column_mapping,
                 *self.error_mapping.values(), *self.n_mapping.values()}
        unknown = [str(c) for c in df.columns if c not in known]
        if unknown:
            raise ValueError(f"unknown column(s) in the data file: {unknown}")
        missing = [c for c in self.column_mapping if c not in df.columns]
        if missing:
            raise ValueError(f"column_mapping names columns the data file lacks: {missing}")
        extra = [c for c in self.replicate_mapping if c not in self.column_mapping]
        if extra:
            raise ValueError(f"replicate_mapping names columns that column_mapping does not: {extra}")
        pairs = [(self.column_mapping[c], label) for c, label in self.replicate_mapping.items()]
        if len(pairs) != len(set(pairs)):
            raise ValueError("replicate_mapping gives one replicate two columns at the same time")

    def _read_entities(self, df: pd.DataFrame) -> pd.Series:
        """ptm_site (the default), protein or transcript per row; only a site has a PTM."""
        def text(name):
            return df[name].astype(object).where(df[name].notna(), "").astype(str).str.strip()

        kinds = text('Entity') if 'Entity' in df.columns else pd.Series("", index=df.index)
        kinds = kinds.replace("", "ptm_site")
        unknown = sorted(set(kinds) - set(ENTITY_KINDS))
        if unknown:
            raise ValueError(f"unknown Entity {unknown}; known: {ENTITY_KINDS}")
        has_ptm = text('PTM') != ""
        if ((kinds != "ptm_site") & has_ptm).any():
            raise ValueError("a protein or transcript row must leave PTM empty")
        if ((kinds == "ptm_site") & ~has_ptm).any():
            raise ValueError("a ptm_site row needs its PTM")
        return kinds

    def _measurements(self, df: pd.DataFrame, idx, level_df: pd.DataFrame,
                      baseline_time: float | None) -> List[Dict[str, object]]:
        """One entry per measured value of one row: the value of each replicate, relative to its own baseline.

        With ``replicate_mapping`` a replicate is paired with its own baseline value; otherwise (or if it has none)
        it is compared with the median baseline. Without the mapping, replicates are numbered in column order; the
        numbers are labels and imply no pairing between times.
        """
        ordered = sorted(self.column_mapping, key=lambda c: self.column_mapping[c])
        seen: Dict[float, int] = defaultdict(int)
        labels: Dict[str, str] = {}
        for column in ordered:
            seen[self.column_mapping[column]] += 1
            labels[column] = str(self.replicate_mapping.get(column, seen[self.column_mapping[column]]))
        row = df.loc[[idx]]
        levels = {c: self._level(row[c]).iloc[0] for c in ordered}
        paired = {labels[c]: levels[c] for c in ordered
                  if c in self.replicate_mapping and self.column_mapping[c] == baseline_time and pd.notna(levels[c])}
        out = []
        for column in ordered:
            level, time, label = levels[column], self.column_mapping[column], labels[column]
            if pd.isna(level):
                continue
            method = None
            value = level
            if self.value_type in INTENSITIES:
                if label in paired:
                    base, method = paired[label], "paired"
                else:
                    base, method = level_df.loc[idx, baseline_time], "median"
                if pd.isna(base):
                    continue
                value = level - base
            entry = {"replicate": label, "time_value": float(time), "value": float(value), "baseline_method": method,
                     "level": float(level) if self.value_type in INTENSITIES else None}
            entry.update(self._uncertainty(df, idx, column))
            out.append(entry)
        return out

    def _uncertainty(self, df: pd.DataFrame, idx, column: str) -> Dict[str, object]:
        """The stored error and n of one value, and the SD of that value on the log2 scale where it is known."""
        def cell(mapping):
            name = mapping.get(column)
            number = pd.to_numeric(df.loc[idx, name], errors='coerce') if name else np.nan
            return None if pd.isna(number) else float(number)

        error, n = cell(self.error_mapping), cell(self.n_mapping)
        out = {"error": error, "error_type": self.error_type if error is not None else None,
               "n": None if n is None else int(n), "sigma": None, "sigma_reason": None}
        if error is None:
            return out
        if self.error_type == "SEM":
            spread = error
        elif n is not None and n > 0:
            spread = error / np.sqrt(n)
        else:
            out["sigma_reason"] = "SD without n: not known whether it is the spread of the value"
            return out
        if not self.value_type.startswith("log2_"):
            # delta method: SD of log2(x) is SD(x) / (x ln 2)
            spread = spread / (float(pd.to_numeric(df.loc[idx, column])) * np.log(2))
        out["sigma"] = float(spread)
        return out

    _ERROR_TYPES = ("SD", "SEM")

    def _read_errors(self, df: pd.DataFrame, timepoints: List[float]):
        """Errors and counts per time from the columns that ``error_mapping`` and ``n_mapping`` name.

        Each maps a value column of ``column_mapping`` to a column of the file. A time with several value columns
        (replicates) is refused: the error would not belong to the median that is stored.
        """
        columns_of: Dict[float, List[str]] = defaultdict(list)
        for raw_col, time in self.column_mapping.items():
            columns_of[time].append(raw_col)
        if self.error_mapping and self.error_type not in self._ERROR_TYPES:
            raise ValueError(f"error_type must be one of {self._ERROR_TYPES} when error_mapping is given, "
                             f"not {self.error_type!r}")
        result = []
        for mapping in (self.error_mapping, self.n_mapping):
            per_time: Dict[float, pd.Series] = {}
            for value_col, extra_col in mapping.items():
                if value_col not in self.column_mapping:
                    raise ValueError(f"{value_col!r} is not a value column of column_mapping")
                if extra_col not in df.columns:
                    raise ValueError(f"column {extra_col!r} is missing from the data file")
                time = self.column_mapping[value_col]
                if len(columns_of[time]) > 1:
                    raise ValueError(f"time {time} has several value columns; errors and n need one column per time")
                per_time[time] = pd.to_numeric(df[extra_col], errors='coerce')
            result.append(per_time)
        return result

    def _read_conditions(self, df: pd.DataFrame, meta: pd.DataFrame):
        """The condition of each row, from a ``Condition`` column and the declared ``conditions``; None without both."""
        has_column = 'Condition' in df.columns
        if self.conditions is None and not has_column:
            return None
        if self.conditions is None or not has_column:
            raise ValueError("a Condition column and declared conditions go together; one of them is missing")
        declared = [c.get("condition_id") for c in self.conditions]
        if len(declared) != len(set(declared)) or not all(isinstance(c, str) and c.strip() for c in declared):
            raise ValueError(f"condition_id must be non-empty and unique: {declared}")
        allowed = {"condition_id", "stimulus", "perturbation", "dose", "description"}
        for c in self.conditions:
            if set(c) - allowed:
                raise ValueError(f"unknown keys in condition {c.get('condition_id')!r}: {sorted(set(c) - allowed)}")
        condition_of = df['Condition'].astype(str).str.strip()
        unknown = sorted(set(condition_of) - set(declared))
        if unknown:
            raise ValueError(f"conditions not declared in metadata.json: {unknown}")
        key = meta.assign(Condition=condition_of)
        repeated = key[key.duplicated(['UniProt', 'Gene', 'PTM', 'Condition'], keep=False)]
        if not repeated.empty:
            raise ValueError("a site appears twice in one condition: "
                             f"{sorted(set(map(tuple, repeated[['Gene', 'PTM', 'Condition']].values.tolist())))}")
        return condition_of

    # -------------------------------------------------------------------------
    # Main ETL entry point
    # -------------------------------------------------------------------------
    def process_file(
            self,
            path: str,
            study_id: int,
            disease_doid: str,
            condition: str,
            session: Session | None = None,
    ) -> None:
        """Load, transform and insert data into the database.

        Parameters
        ----------
        path : str
            Path to the raw data file (CSV/TSV).
        study_id : int
            Identifier of the ``Study`` record this data belongs to. The study
            and associated timepoints should already exist in the database.
        disease_doid : str
            Disease Ontology ID associated with the study. Used when creating
            missing ``Study`` or ``PTMTarget`` records.
        condition : str
            Experimental condition associated with the study.
        session : Session, optional
            SQLAlchemy session to use. If ``None``, a new session will be
            created and closed internally.
        """
        own_session = False
        if session is None:
            session = SessionLocal()
            own_session = True
        try:
            # -----------------------------------------------------------------
            # 1. Read and prepare the raw data
            # -----------------------------------------------------------------
            raw_df = self._read_input(path)
            # Assume the input has at least the following columns: 'UniProt', 'Gene', 'PTM'
            required = {'UniProt', 'Gene', 'PTM'}
            if not required.issubset(set(raw_df.columns)):
                missing = required - set(raw_df.columns)
                raise ValueError(f"Missing required columns in input file: {missing}")
            self._check_columns(raw_df)
            # Extract the PTM annotation separately
            meta_df = raw_df[['UniProt', 'Gene', 'PTM']].copy()
            entity_of = self._read_entities(raw_df)
            condition_of = self._read_conditions(raw_df, meta_df)

            # -----------------------------------------------------------------
            # 2. Aggregate replicates by timepoint
            # -----------------------------------------------------------------
            aggregated_df, timepoints = self._aggregate_replicates(raw_df)
            errors, counts = self._read_errors(raw_df, timepoints)

            # -----------------------------------------------------------------
            # 3. Turn the declared values into log2 fold changes (or ratios)
            # -----------------------------------------------------------------
            level_df = aggregated_df.apply(self._level)
            baseline_time = None
            if self.value_type in INTENSITIES:
                # The baseline is the earliest time; it is divided out and not stored
                baseline_time = min(timepoints)
                fc_df = level_df.subtract(level_df[baseline_time], axis=0).drop(columns=[baseline_time])
            elif self.value_type in FOLD_CHANGES:
                baseline_time = float(self.baseline_time)
                if min(timepoints) < baseline_time:
                    raise ValueError(f"a time lies before the declared baseline_time {baseline_time}")
                fc_df = level_df
                if baseline_time in level_df.columns:
                    at_baseline = level_df[baseline_time].dropna()
                    if not np.allclose(at_baseline, 0.0, atol=1e-9):
                        raise ValueError(f"values at the baseline of a {self.value_type} series must be "
                                         f"{1 if self.value_type == 'linear_fc' else 0}")
                    fc_df = level_df.drop(columns=[baseline_time])
            else:
                fc_df = level_df
            fc_df = fc_df.dropna(how='all')

            # -----------------------------------------------------------------
            # 4. Impute missing values and flag them
            # -----------------------------------------------------------------
            imputed_df, imputed_flags = self._impute_missing(fc_df)
            imputed_df = imputed_df.dropna(how='all')

            dropped = []
            for idx in meta_df.index:
                if idx in imputed_df.index:
                    continue
                if self.value_type in INTENSITIES and pd.isna(level_df.loc[idx, baseline_time]):
                    reason = "baseline value missing, zero or negative"
                elif idx not in fc_df.index:
                    reason = "no value after the baseline" if baseline_time is not None else "no value"
                else:
                    reason = "more than half of the values after the baseline missing; not imputed"
                dropped.append((str(meta_df.loc[idx, 'Gene']), str(meta_df.loc[idx, 'PTM']), reason))
            self.report = {"rows": len(meta_df), "stored": len(imputed_df), "dropped": dropped, "unmapped": [],
                           "imputed_values": int(imputed_flags.loc[imputed_df.index].to_numpy().sum())}

            # -----------------------------------------------------------------
            # 5. Prepare auxiliary lookup for PTM targets and timepoints
            # -----------------------------------------------------------------
            # Ensure the parent study exists (assumes simple id lookup)
            study = session.get(models.Study, study_id)
            if study is None:
                study = models.Study(
                    id=study_id,
                    name=f"Study {study_id}",
                    metadata=None,
                    disease_doid=disease_doid,
                    condition=condition,
                )
                session.add(study)
                session.commit()
                session.refresh(study)

            if study.baseline_time is None:  # ingest sets it; a direct caller may not
                study.baseline_time = baseline_time

            # Create or fetch timepoint rows for this study
            tp_entities: Dict[float, models.Timepoint] = {}
            for time in imputed_df.columns:
                tp = (
                    session.query(models.Timepoint)
                    .filter_by(study_id=study.id, time_value=time, time_unit=self.time_unit)
                    .first()
                )
                if tp is None:
                    tp = models.Timepoint(
                        study_id=study.id,
                        time_value=time,
                        time_unit=self.time_unit,
                    )
                    session.add(tp)
                    session.flush()  # flush to get primary key
                tp_entities[time] = tp

            # imported here so that this module also loads alone, as phoskintime-models' parity test does
            from data_pipeline.ids import ptm_of, ptmweave_version, resolve_many

            # Create or fetch PTM targets; use a cache to avoid redundant queries
            unresolved: Dict[int, Tuple[models.PTMTarget, str]] = {}   # targets that still need an id
            seen: List[Tuple[models.PTMTarget, str, str]] = []
            target_cache: Dict[Tuple[str, str, str, str, str], models.PTMTarget] = {}
            # Preload existing targets for this file's proteins if any
            existing_targets = (
                session.query(models.PTMTarget)
                .filter(models.PTMTarget.uniprot_id.in_(meta_df['UniProt'].tolist()))
                .all()
            )
            for tgt in existing_targets:
                key = (tgt.uniprot_id, tgt.gene_name, tgt.modification_type, tgt.residue, tgt.entity_kind)
                target_cache[key] = tgt

            condition_refs: Dict[str, int] = {}
            for declared in self.conditions or []:
                condition = models.Condition(study_id=study.id, **declared)
                session.add(condition)
                session.flush()
                condition_refs[condition.condition_id] = condition.id

            # -----------------------------------------------------------------
            # 6. Build Observation objects for bulk insert
            # -----------------------------------------------------------------
            observations_to_insert: List[models.Observation] = []
            for idx, row in imputed_df.iterrows():
                meta_row = meta_df.loc[idx]
                uni = meta_row['UniProt'] if pd.notna(meta_row['UniProt']) else ""
                gene = meta_row['Gene'] if pd.notna(meta_row['Gene']) else ""
                kind = entity_of[idx]
                ptm_annotation = meta_row['PTM'] if kind == "ptm_site" else ""
                mod_type, residue = self._standardize_ptm(ptm_annotation) if kind == "ptm_site" else ("", "")
                tgt_key = (uni, gene, mod_type, residue, kind)
                # Get or create PTMTarget
                ptm_target = target_cache.get(tgt_key)
                if ptm_target is None:
                    ptm_target = models.PTMTarget(
                        uniprot_id=uni,
                        gene_name=gene,
                        modification_type=mod_type,
                        residue=residue,
                        entity_kind=kind,
                        ptm=ptm_of(mod_type, str(ptm_annotation)) if kind == "ptm_site" else None,
                    )
                    session.add(ptm_target)
                    session.flush()
                    target_cache[tgt_key] = ptm_target
                if ptm_target.id_status in (None, "unresolved"):      # a refusal found with a table is kept
                    unresolved.setdefault(ptm_target.id, (ptm_target, str(ptm_annotation)))
                seen.append((ptm_target, gene, str(ptm_annotation)))
                for measured in self._measurements(raw_df, idx, level_df, baseline_time):
                    session.add(models.Measurement(
                        ptm_target_id=ptm_target.id, study_id=study.id,
                        condition_ref=condition_refs.get(condition_of[idx]) if condition_of is not None else None,
                        **measured))
                # For each timepoint (column), create an observation
                for time in imputed_df.columns:
                    log2fc = row[time]
                    imputed = bool(imputed_flags.loc[idx, time])
                    # Skip NaN values (should be none after imputation)
                    if pd.isna(log2fc):
                        continue
                    error = errors.get(time)
                    count = counts.get(time)
                    obs = models.Observation(
                        ptm_target_id=ptm_target.id,
                        timepoint_id=tp_entities[time].id,
                        log2fc=float(log2fc),
                        is_imputed=imputed,
                        condition_ref=condition_refs.get(condition_of[idx]) if condition_of is not None else None,
                        error=None if error is None or pd.isna(error[idx]) else float(error[idx]),
                        error_type=self.error_type if error is not None and pd.notna(error[idx]) else None,
                        n=None if count is None or pd.isna(count[idx]) else int(count[idx]),
                    )
                    observations_to_insert.append(obs)

            # Canonical ids: one ``ptmweave map`` call for all new entities of the file
            waiting = list(unresolved.values())
            resolved = resolve_many([{"kind": t.entity_kind, "uniprot": t.uniprot_id, "gene": t.gene_name,
                                      "residue": t.residue, "modification_type": t.modification_type,
                                      "annotation": annotation} for t, annotation in waiting])
            for (target, _), (canonical_id, status, note) in zip(waiting, resolved):
                target.canonical_id, target.id_status, target.id_reason = canonical_id, status, note
                target.ptmweave_version = ptmweave_version()
            self.report["unmapped"] = [(gene, annotation, t.id_reason) for t, gene, annotation in seen
                                       if t.canonical_id is None]

            # -----------------------------------------------------------------
            # 7. Bulk insert and commit
            # -----------------------------------------------------------------
            if observations_to_insert:
                session.bulk_save_objects(observations_to_insert)
            session.commit()
        finally:
            if own_session:
                session.close()
