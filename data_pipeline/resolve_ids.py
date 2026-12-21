"""Resolve the canonical ids of every stored entity again, for example with a UniProt mapping table.

    python -m data_pipeline.resolve_ids [--mapping FILE]      (or set PTMWEAVE_MAPPING)

Changes only ``canonical_id`` and ``id_reason`` of ``ptm_targets``; no value is touched."""
from __future__ import annotations

import argparse

from backend.database import SessionLocal
from backend.models import PTMTarget
from data_pipeline.ids import load_resolver, resolve


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--mapping", help="mapping table: uniprot, entry_name, gene, synonyms, sequence")
    args = parser.parse_args(argv)
    resolver = load_resolver(args.mapping)
    lost, gained, changed, total = 0, 0, 0, 0
    with SessionLocal() as db:
        for t in db.query(PTMTarget).order_by(PTMTarget.id):
            # "Unknown" types were named by the file's annotation at ingest; an existing id keeps that name
            annotation = t.canonical_id.split("-")[-1] if t.canonical_id and t.entity_kind == "ptm_site" \
                else t.modification_type
            new_id, note = resolve(resolver, t.entity_kind, t.uniprot_id, t.gene_name, t.modification_type, t.residue,
                                   annotation)
            total += 1
            lost += bool(t.canonical_id and not new_id)
            gained += bool(new_id and not t.canonical_id)
            changed += bool(new_id and t.canonical_id and new_id != t.canonical_id)
            if new_id is None:
                print(f"   unmapped {t.gene_name} {t.modification_type} {t.residue}: {note}")
            t.canonical_id, t.id_reason = new_id, note
        db.commit()
    print(f"{total} entities: {gained} newly mapped, {changed} id changed, {lost} changed to unmapped")


if __name__ == "__main__":
    main()
