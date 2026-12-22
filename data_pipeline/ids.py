"""Canonical ids for the stored entities, from ``ptmweave map`` (the ecosystem's one id scheme).

A protein or transcript is its (encoded) protein's UniProt accession; a site is ``ACCESSION-RESIDUE-POSITION-PTM``.
The mapping table is, in this order: ``PTMWEAVE_MAPPING`` (or the argument), or the UniProt table already in
ptmweave's cache (``ptmweave fetch uniprot``). Nothing is downloaded here.

An id is canonical only if a table confirmed it: the accession is in the table and, for a site, the residue is at
that position of its sequence. Anything that passed syntax checks alone is ``unresolved`` and gets no id. Nothing is
guessed: every entity without an id has a status and a reason.
"""
from __future__ import annotations

import os
import re
from typing import Dict, List, Optional, Tuple

import pandas as pd
from ptmweave.cache import OfflineError
from ptmweave.idmap import map_entities
from ptmweave.ids import ptm_name

# ok; unresolved (syntax checks only); and ptmweave's refusals
STATUSES = ("ok", "unresolved", "unknown", "isoform", "ambiguous_gene", "residue_mismatch")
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


def resolve_many(entities: List[Dict],
                 mapping: Optional[str] = None) -> List[Tuple[Optional[str], str, Optional[str]]]:
    """(canonical id or None, status, note or reason) for each entity: ``kind``, ``uniprot``, ``gene``, and for a site
    ``residue`` (such as ``S473``), ``modification_type`` and ``annotation``. The id is None unless the status is
    ``ok``."""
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
        reason = _text(reason)
        if status == "ok" and not checked:
            results.append((None, "unresolved", "only the syntax was checked: no mapping table"))
        elif status == "ok" and entity["kind"] == "ptm_site" and reason.startswith("residue not checked"):
            results.append((None, "unresolved", reason))
        elif status != "ok":
            unresolved = not checked and "no mapping table" in reason
            results.append((None, "unresolved" if unresolved else status, reason))
        else:
            results.append((identifier, status, reason or None))
    return results
