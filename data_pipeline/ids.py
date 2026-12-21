"""Canonical ids for the stored entities, from ``ptmweave map`` (the ecosystem's one id scheme).

A protein or transcript is its (encoded) protein's UniProt accession; a site is ``ACCESSION-RESIDUE-POSITION-PTM``.
The mapping table is, in this order: ``PTMWEAVE_MAPPING`` (or the argument), the UniProt table already in ptmweave's
cache (``ptmweave fetch uniprot``), or none, in which case only the accession's syntax is checked and the note says
so. Nothing is downloaded here, and nothing is guessed: an entity that cannot be mapped gets no id and a reason.
"""
from __future__ import annotations

import os
import re
from typing import Dict, List, Optional, Tuple

import pandas as pd
from ptmweave.cache import OfflineError
from ptmweave.idmap import map_entities
from ptmweave.ids import ptm_name

_RESIDUE = re.compile(r"^([A-Z])(\d+)$")
_NO_TABLE = pd.DataFrame(columns=["uniprot", "entry_name", "gene", "synonyms", "sequence"])


def ptm_of(modification_type: str, annotation: str = "") -> Optional[str]:
    """ptmweave's PTM name from the stored modification type, or else from a word of the file's annotation."""
    name = ptm_name(modification_type)
    if name:
        return name
    for word in re.split(r"[\s()\[\],;:]+", annotation or ""):
        if len(word) > 2 and ptm_name(word):
            return ptm_name(word)
    return None


def _text(value) -> str:
    return "" if value is None or (isinstance(value, float) and pd.isna(value)) else str(value).strip()


def _row(entity: Dict) -> Dict[str, str]:
    """One row of ``ptmweave map``'s input. A protein or transcript has no residue, position or ptm."""
    row = {"uniprot": _text(entity.get("uniprot")), "gene": _text(entity.get("gene")),
           "residue": "", "position": "", "ptm": ""}
    if entity["kind"] == "ptm_site":
        residue = _text(entity.get("residue"))
        site = _RESIDUE.match(residue)
        annotation = _text(entity.get("annotation")) or _text(entity.get("modification_type"))
        row["ptm"] = ptm_of(_text(entity.get("modification_type")), annotation) or annotation
        row["residue"], row["position"] = (site[1], site[2]) if site else (residue, "")
    return row


def resolve_many(entities: List[Dict], mapping: Optional[str] = None) -> List[Tuple[Optional[str], Optional[str]]]:
    """(canonical id, note) or (None, reason) for each entity: ``kind``, ``uniprot``, ``gene``, and for a site
    ``residue`` (such as ``S473``), ``modification_type`` and ``annotation``."""
    if not entities:
        return []
    table = pd.DataFrame([_row(e) for e in entities])
    path = mapping or os.environ.get("PTMWEAVE_MAPPING")
    checked = True
    try:
        out = map_entities(table, mapping=path or None, offline=True)
    except OfflineError:  # no mapping given and no UniProt table cached
        out, checked = map_entities(table, mapping=_NO_TABLE, offline=True), False
    results = []
    for entity, (identifier, status, reason) in zip(entities, out[["id", "status", "reason"]].itertuples(index=False)):
        if status != "ok":
            results.append((None, _text(reason)))
        elif not checked:
            what = "residue" if entity["kind"] == "ptm_site" else "accession"
            results.append((identifier, f"{what} not checked: no mapping table"))
        else:
            results.append((identifier, _text(reason) or None))
    return results
