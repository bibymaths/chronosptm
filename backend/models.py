"""
SQLAlchemy models for the ChronosPTM backend.

The database schema is normalized into four core tables:

* ``Study`` – holds high-level metadata about each time‑series experiment, including the
  disease ontology ID and any experimental condition.
* ``Timepoint`` – represents a single time measurement within a study. Each timepoint
  belongs to a specific study and captures the numeric value and unit (e.g., hours, days).
* ``PTMTarget`` – uniquely identifies a modified protein residue. It stores the
  UniProt accession, gene name, modification type (e.g., phosphorylation,
  acetylation), and the specific residue (e.g., ``S473``).
* ``Observation`` – captures the quantitative measurement (log2 fold change) for a
  specific PTM target at a given timepoint. An ``Observation`` also flags whether the
  value was imputed during data processing.

Relationships are defined to enable convenient joins between studies, timepoints,
targets and observations. Cascading deletes ensure that removing a study will
cascade to its timepoints and observations, preserving referential integrity.
"""

from sqlalchemy import Boolean, Column, Float, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import relationship

from backend.database import Base


class Study(Base):
    """Represents a single experiment or dataset.

    Attributes
    ----------
    id : int
        Primary key.
    name : str
        Optional human‑readable name for the study.
    metadata : str | None
        Freeform JSON or text with additional metadata about the study.
    disease_doid : str
        Disease Ontology Identifier (DOID) associated with the study.
    condition : str | None
        Experimental condition (e.g., drug treatment).
    timepoints : list[Timepoint]
        Collection of timepoints associated with this study.
    """

    __tablename__ = "studies"

    id: int = Column(Integer, primary_key=True, index=True)
    name: str = Column(String(255), nullable=True)
    author_year: str | None = Column(String(64), nullable=True)
    study_metadata: str | None = Column(String, nullable=True)
    disease_doid: str = Column(String(64), nullable=False, index=True)
    condition: str | None = Column(String(255), nullable=True)
    # API 1.1. Null in a study stored before: the migration fills them from study_metadata where it can.
    baseline_time: float | None = Column(Float, nullable=True)        # in time_unit; its own values are not stored
    time_unit: str | None = Column(String(32), nullable=True)
    redistribute: bool | None = Column(Boolean, nullable=True)        # the licence allows serving the values publicly
    impute: bool | None = Column(Boolean, nullable=True)              # missing values were interpolated at ingest
    # API 1.2. What was ingested, whether the pack said so, and whether each replicate was kept (null: unknown).
    input_value_type: str | None = Column(String(16), nullable=True)
    value_type_declared: bool | None = Column(Boolean, nullable=True)
    time_unit_declared: bool | None = Column(Boolean, nullable=True)
    replicates_kept: bool | None = Column(Boolean, nullable=True)
    stored_by_api: str | None = Column(String(8), nullable=True)      # API 1.3: the version whose ingest stored it

    # Relationship to timepoints; cascade deletes to remove orphaned rows
    timepoints = relationship(
        "Timepoint",
        back_populates="study",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    conditions = relationship(
        "Condition",
        back_populates="study",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Condition.id",
    )


class Condition(Base):
    """One experiment of a study, in the columns of PhosKinTime's DATA_SCHEMA v1.1 (API 1.1)."""

    __tablename__ = "conditions"
    __table_args__ = (UniqueConstraint("study_id", "condition_id", name="uq_conditions_study_condition"),)

    id: int = Column(Integer, primary_key=True)
    study_id: int = Column(Integer, ForeignKey("studies.id", ondelete="CASCADE"), nullable=False, index=True)
    condition_id: str = Column(String(128), nullable=False)
    stimulus: str | None = Column(String, nullable=True)
    perturbation: str | None = Column(String, nullable=True)          # e.g. "inhibit:JAK1@0.5"
    dose: float | None = Column(Float, nullable=True)
    description: str | None = Column(String, nullable=True)

    study = relationship("Study", back_populates="conditions")


class Timepoint(Base):
    """Represents a discrete time measurement within a study."""

    __tablename__ = "timepoints"

    id: int = Column(Integer, primary_key=True, index=True)
    study_id: int = Column(
        Integer,
        ForeignKey("studies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    time_value: float = Column(Float, nullable=False)
    time_unit: str = Column(String(32), nullable=False)

    # Relationship back to the owning study
    study = relationship("Study", back_populates="timepoints")

    # Observations recorded at this timepoint
    observations = relationship(
        "Observation",
        back_populates="timepoint",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class PTMTarget(Base):
    """Represents a protein post‑translational modification site."""

    __tablename__ = "ptm_targets"
    # For a protein or transcript (entity_kind), modification_type and residue are empty strings.

    id: int = Column(Integer, primary_key=True, index=True)
    uniprot_id: str = Column(String(32), nullable=False, index=True)
    gene_name: str = Column(String(64), nullable=False, index=True)
    modification_type: str = Column(String(64), nullable=False, index=True)
    residue: str = Column(String(8), nullable=False, index=True)
    # API 1.2: ptm_site, protein or transcript; ptmweave's canonical id, or why there is none
    entity_kind: str = Column(String(16), nullable=False, default="ptm_site", server_default="ptm_site")
    canonical_id: str | None = Column(String(64), nullable=True, index=True)
    id_reason: str | None = Column(String, nullable=True)             # reason for no id, or a note on a mapped one
    id_status: str | None = Column(String(24), nullable=True)         # ok only if a mapping table confirmed the id
    ptm: str | None = Column(String(32), nullable=True)               # ptmweave's PTM name, with or without an id
    ptmweave_version: str | None = Column(String(24), nullable=True)  # which one gave id_status; null: before 1.3

    # Observations linking this PTM target to specific timepoints
    observations = relationship(
        "Observation",
        back_populates="ptm_target",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class Observation(Base):
    """Quantitative measurement of a PTM target at a given timepoint."""

    __tablename__ = "observations"

    id: int = Column(Integer, primary_key=True, index=True)
    ptm_target_id: int = Column(
        Integer,
        ForeignKey("ptm_targets.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    timepoint_id: int = Column(
        Integer,
        ForeignKey("timepoints.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    log2fc: float = Column(Float, nullable=False)
    is_imputed: bool = Column(Boolean, default=False, nullable=False)
    # API 1.1, all optional
    condition_ref: int | None = Column(Integer, ForeignKey("conditions.id", ondelete="CASCADE"), nullable=True, index=True)
    error: float | None = Column(Float, nullable=True)                # on the original scale (units), not log2
    error_type: str | None = Column(String(8), nullable=True)         # "SD" or "SEM"
    n: int | None = Column(Integer, nullable=True)

    # Back‑references for easy joins
    ptm_target = relationship("PTMTarget", back_populates="observations")
    timepoint = relationship("Timepoint", back_populates="observations")


class Measurement(Base):
    """One measured value of one replicate (API 1.2). Never holds imputed values.

    ``observations`` keeps one median per site, condition and time, as before; this table keeps the replicates.
    """

    __tablename__ = "measurements"

    id: int = Column(Integer, primary_key=True)
    ptm_target_id: int = Column(Integer, ForeignKey("ptm_targets.id", ondelete="CASCADE"), nullable=False, index=True)
    study_id: int = Column(Integer, ForeignKey("studies.id", ondelete="CASCADE"), nullable=False, index=True)
    condition_ref: int | None = Column(Integer, ForeignKey("conditions.id", ondelete="CASCADE"), nullable=True, index=True)
    replicate: str = Column(String(64), nullable=False)
    time_value: float = Column(Float, nullable=False)
    value: float = Column(Float, nullable=False)                      # log2 fold change or log2 ratio
    baseline_method: str | None = Column(String(8), nullable=True)    # "paired" or "median"; null for ratios
    level: float | None = Column(Float, nullable=True)                # log2 intensity, if intensities were ingested
    sigma: float | None = Column(Float, nullable=True)                # SD of this value's own level, log2 scale
    sigma_reason: str | None = Column(String(96), nullable=True)      # why there is no sigma although errors were given
    error: float | None = Column(Float, nullable=True)
    error_type: str | None = Column(String(8), nullable=True)
    n: int | None = Column(Integer, nullable=True)
