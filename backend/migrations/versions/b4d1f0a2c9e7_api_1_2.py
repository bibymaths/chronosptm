"""API 1.2: canonical ids, entity kinds, declared value types, and measurements per replicate

Adds nullable columns (``entity_kind`` defaults to ``ptm_site``) and the ``measurements`` table; no stored value
changes. Existing studies were ingested as intensities without declaring it, so they are marked as such; their
targets get canonical ids from ptmweave (accession syntax only unless ``PTMWEAVE_MAPPING`` is set). Skips what the
API already created at startup.

Revision ID: b4d1f0a2c9e7
Revises: 7f3a9c1e2b40
Create Date: 2026-12-22
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b4d1f0a2c9e7"
down_revision: Union[str, Sequence[str], None] = "7f3a9c1e2b40"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

STUDY_COLUMNS = [
    sa.Column("input_value_type", sa.String(length=16), nullable=True),
    sa.Column("value_type_declared", sa.Boolean(), nullable=True),
    sa.Column("time_unit_declared", sa.Boolean(), nullable=True),
    sa.Column("replicates_kept", sa.Boolean(), nullable=True),
]
TARGET_COLUMNS = [
    sa.Column("entity_kind", sa.String(length=16), nullable=False, server_default="ptm_site"),
    sa.Column("canonical_id", sa.String(length=64), nullable=True),
    sa.Column("id_reason", sa.String(), nullable=True),
    sa.Column("id_status", sa.String(length=24), nullable=True),
    sa.Column("ptm", sa.String(length=32), nullable=True),
]


def columns(table):
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    present = columns("studies")
    with op.batch_alter_table("studies") as batch:
        for column in STUDY_COLUMNS:
            if column.name not in present:
                batch.add_column(column.copy())
    present = columns("ptm_targets")
    with op.batch_alter_table("ptm_targets") as batch:
        for column in TARGET_COLUMNS:
            if column.name not in present:
                batch.add_column(column.copy())
        if "canonical_id" not in present:
            batch.create_index("ix_ptm_targets_canonical_id", ["canonical_id"])
    if "measurements" not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            "measurements",
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("ptm_target_id", sa.Integer(), nullable=False),
            sa.Column("study_id", sa.Integer(), nullable=False),
            sa.Column("condition_ref", sa.Integer(), nullable=True),
            sa.Column("replicate", sa.String(length=64), nullable=False),
            sa.Column("time_value", sa.Float(), nullable=False),
            sa.Column("value", sa.Float(), nullable=False),
            sa.Column("baseline_method", sa.String(length=8), nullable=True),
            sa.Column("level", sa.Float(), nullable=True),
            sa.Column("sigma", sa.Float(), nullable=True),
            sa.Column("sigma_reason", sa.String(length=96), nullable=True),
            sa.Column("error", sa.Float(), nullable=True),
            sa.Column("error_type", sa.String(length=8), nullable=True),
            sa.Column("n", sa.Integer(), nullable=True),
            sa.ForeignKeyConstraint(["ptm_target_id"], ["ptm_targets.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["study_id"], ["studies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["condition_ref"], ["conditions.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        for name in ("ptm_target_id", "study_id", "condition_ref"):
            op.create_index(f"ix_measurements_{name}", "measurements", [name])
    backfill()


def backfill() -> None:
    from data_pipeline.ids import ptm_of, resolve_many

    bind = op.get_bind()
    studies = sa.table("studies", sa.column("id", sa.Integer), sa.column("input_value_type", sa.String),
                       sa.column("value_type_declared", sa.Boolean), sa.column("time_unit_declared", sa.Boolean))
    timepoints = sa.table("timepoints", sa.column("study_id", sa.Integer))
    bind.execute(studies.update().where(
        studies.c.input_value_type.is_(None), studies.c.id.in_(sa.select(timepoints.c.study_id))
    ).values(input_value_type="intensity", value_type_declared=False, time_unit_declared=False))

    targets = sa.table("ptm_targets", *(sa.column(n, sa.String) for n in (
        "uniprot_id", "gene_name", "modification_type", "residue", "entity_kind", "canonical_id", "id_reason",
        "id_status", "ptm")),
        sa.column("id", sa.Integer))
    rows = bind.execute(sa.select(targets).where(targets.c.id_status.is_(None))).mappings().all()
    resolved = resolve_many([{"kind": r["entity_kind"], "uniprot": r["uniprot_id"], "gene": r["gene_name"],
                              "residue": r["residue"], "modification_type": r["modification_type"]} for r in rows])
    for row, (canonical_id, status, note) in zip(rows, resolved):
        ptm = ptm_of(row["modification_type"]) if row["entity_kind"] == "ptm_site" else None
        bind.execute(targets.update().where(targets.c.id == row["id"]).values(
            canonical_id=canonical_id, id_status=status, id_reason=note, ptm=ptm))


def downgrade() -> None:
    """Remove what 1.2 added: ids, entity kinds and replicate values are lost; observations stay."""
    op.drop_table("measurements")
    targets = sa.table("ptm_targets", sa.column("id", sa.Integer), sa.column("entity_kind", sa.String))
    observations = sa.table("observations", sa.column("ptm_target_id", sa.Integer))
    layers = sa.select(targets.c.id).where(targets.c.entity_kind != "ptm_site")
    op.get_bind().execute(observations.delete().where(observations.c.ptm_target_id.in_(layers)))
    op.get_bind().execute(targets.delete().where(targets.c.entity_kind != "ptm_site"))
    with op.batch_alter_table("ptm_targets") as batch:
        batch.drop_index("ix_ptm_targets_canonical_id")
        for column in reversed(TARGET_COLUMNS):
            batch.drop_column(column.name)
    with op.batch_alter_table("studies") as batch:
        for column in reversed(STUDY_COLUMNS):
            batch.drop_column(column.name)
