"""Map the canonical ids of every stored entity again with the installed ptmweave.

    python -m data_pipeline.resolve_ids [--mapping FILE]      (or set PTMWEAVE_MAPPING, or ptmweave's cache)

Run it after a ptmweave upgrade and whenever a UniProt table becomes available. It needs a mapping table: without one
no id could be confirmed, and every stored id would be lost. Changes only ``canonical_id``, ``id_status``,
``id_reason`` and ``ptmweave_version`` of ``ptm_targets``; no value is touched."""
from __future__ import annotations

import argparse
from collections import Counter

from backend.database import SessionLocal
from backend.models import PTMTarget
from data_pipeline.ids import STATUSES, has_mapping_table, ptmweave_version, resolve_many


def _counts(targets) -> str:
    found = Counter(t.id_status or "not mapped yet" for t in targets)
    return ", ".join(f"{s} {found[s]}" for s in (*STATUSES, "not mapped yet") if found[s])


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--mapping", help="mapping table: uniprot, entry_name, gene, synonyms, sequence")
    args = parser.parse_args(argv)
    if not has_mapping_table(args.mapping):
        raise SystemExit("no mapping table: give --mapping or PTMWEAVE_MAPPING, or run `ptmweave fetch uniprot`. "
                         "Nothing changed.")
    with SessionLocal() as db:
        targets = db.query(PTMTarget).order_by(PTMTarget.id).all()
        before, versions = _counts(targets), Counter(t.ptmweave_version or "not recorded" for t in targets)
        entities = [{"kind": t.entity_kind, "uniprot": t.uniprot_id, "gene": t.gene_name, "residue": t.residue,
                     "modification_type": t.modification_type, "annotation": t.ptm or t.modification_type}
                    for t in targets]
        lost, gained, changed, isoform_1 = 0, 0, 0, 0
        for t, (new_id, status, note) in zip(targets, resolve_many(entities, args.mapping)):
            lost += bool(t.canonical_id and not new_id)
            isoform_1 += bool(t.canonical_id and not new_id and t.entity_kind == "ptm_site"
                              and (t.uniprot_id or "").endswith("-1"))
            gained += bool(new_id and not t.canonical_id)
            changed += bool(new_id and t.canonical_id and new_id != t.canonical_id)
            if new_id is None:
                print(f"   {status} {t.uniprot_id} {t.gene_name} {t.modification_type} {t.residue}: {note}")
            t.canonical_id, t.id_status, t.id_reason, t.ptmweave_version = new_id, status, note, ptmweave_version()
        after = _counts(targets)
        db.commit()
    print(f"{len(targets)} entities mapped with ptmweave {ptmweave_version()}; mapped before by: "
          + ", ".join(f"{v} {n}" for v, n in sorted(versions.items())))
    print(f"{gained} newly mapped, {changed} id changed, {lost} changed to unmapped")
    print(f"sites on ACC-1 that lost their id: {isoform_1}")
    print(f"before: {before}")
    print(f"after:  {after}")


if __name__ == "__main__":
    main()
