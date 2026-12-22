"""Resolve the canonical ids of every stored entity again, for example with a UniProt mapping table.

    python -m data_pipeline.resolve_ids [--mapping FILE]      (or set PTMWEAVE_MAPPING)

Changes only ``canonical_id``, ``id_status`` and ``id_reason`` of ``ptm_targets``; no value is touched."""
from __future__ import annotations

import argparse
from collections import Counter

from backend.database import SessionLocal
from backend.models import PTMTarget
from data_pipeline.ids import STATUSES, resolve_many


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--mapping", help="mapping table: uniprot, entry_name, gene, synonyms, sequence")
    args = parser.parse_args(argv)
    lost, gained, changed = 0, 0, 0
    statuses: Counter = Counter()
    with SessionLocal() as db:
        targets = db.query(PTMTarget).order_by(PTMTarget.id).all()
        entities = [{"kind": t.entity_kind, "uniprot": t.uniprot_id, "gene": t.gene_name, "residue": t.residue,
                     "modification_type": t.modification_type, "annotation": t.ptm or t.modification_type}
                    for t in targets]
        for t, (new_id, status, note) in zip(targets, resolve_many(entities, args.mapping)):
            statuses[status] += 1
            lost += bool(t.canonical_id and not new_id)
            gained += bool(new_id and not t.canonical_id)
            changed += bool(new_id and t.canonical_id and new_id != t.canonical_id)
            if new_id is None:
                print(f"   {status} {t.gene_name} {t.modification_type} {t.residue}: {note}")
            t.canonical_id, t.id_status, t.id_reason = new_id, status, note
        db.commit()
    print(f"{len(targets)} entities: {gained} newly mapped, {changed} id changed, {lost} changed to unmapped")
    print("by status: " + ", ".join(f"{s} {statuses[s]}" for s in STATUSES if statuses[s]))


if __name__ == "__main__":
    main()
