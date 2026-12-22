"""API 1.3: which ptmweave mapped each id, which API stored each study, and no ids on numbered isoforms

Adds two nullable columns. ``ptmweave_version`` stays null for ids mapped before this was recorded (chronosptm 0.1.1
required ptmweave 0.2.x); ``python -m data_pipeline.resolve_ids`` maps them again and fills it. A site given on a
numbered isoform such as ``P04637-1`` loses its id here already: ptmweave 0.2.x mapped it to ``P04637``, 0.3.0 answers
``isoform``, whatever the mapping table. No stored value changes.

Revision ID: c85e2d7a4f13
Revises: b4d1f0a2c9e7
Create Date: 2026-12-23
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c85e2d7a4f13"
down_revision: Union[str, Sequence[str], None] = "b4d1f0a2c9e7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def columns(table):
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if "ptmweave_version" not in columns("ptm_targets"):
        with op.batch_alter_table("ptm_targets") as batch:
            batch.add_column(sa.Column("ptmweave_version", sa.String(length=24), nullable=True))
    if "stored_by_api" not in columns("studies"):
        with op.batch_alter_table("studies") as batch:
            batch.add_column(sa.Column("stored_by_api", sa.String(length=8), nullable=True))

    from ptmweave.ids import isoform_site

    from data_pipeline.ids import ptmweave_version

    bind = op.get_bind()
    studies = sa.table("studies", sa.column("stored_by_api", sa.String), sa.column("replicates_kept", sa.Boolean))
    fresh = studies.c.stored_by_api.is_(None)
    bind.execute(studies.update().where(fresh, studies.c.replicates_kept.is_(True)).values(stored_by_api="1.2"))
    bind.execute(studies.update().where(fresh, studies.c.replicates_kept.is_not(True)).values(stored_by_api="<1.2"))

    targets = sa.table("ptm_targets", sa.column("id", sa.Integer), *(sa.column(n, sa.String) for n in (
        "uniprot_id", "entity_kind", "canonical_id", "id_status", "id_reason", "ptmweave_version")))
    retracted = 0
    for row in bind.execute(sa.select(targets).where(targets.c.entity_kind == "ptm_site")).mappings().all():
        reason = isoform_site(row["uniprot_id"])
        if reason:
            retracted += row["canonical_id"] is not None
            bind.execute(targets.update().where(targets.c.id == row["id"]).values(
                canonical_id=None, id_status="isoform", id_reason=reason, ptmweave_version=ptmweave_version()))
    print(f"API 1.3: {retracted} site(s) on a numbered isoform lost their id. "
          "Run `python -m data_pipeline.resolve_ids` to map the other ids again.")


def downgrade() -> None:
    """Drop the two columns. Ids taken off isoform sites do not come back."""
    with op.batch_alter_table("studies") as batch:
        batch.drop_column("stored_by_api")
    with op.batch_alter_table("ptm_targets") as batch:
        batch.drop_column("ptmweave_version")
