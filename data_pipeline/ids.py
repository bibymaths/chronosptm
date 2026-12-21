"""Canonical ids for the stored entities, resolved with ptmweave (the ecosystem's one id scheme).

A protein or transcript is its (encoded) protein's UniProt accession; a site is ``ACCESSION-RESIDUE-POSITION-PTM``.
A mapping table (``PTMWEAVE_MAPPING``: columns ``uniprot``, ``entry_name``, ``gene``, ``synonyms``, ``sequence``)
adds the residue and gene checks. Without one, only the accession's syntax is checked, and the note says so.
Nothing is guessed: an entity that cannot be mapped gets no id and a reason. This follows ``ptmweave map`` of
ptmweave 0.2 (not yet released), on ptmweave 0.1's resolver.
"""
from __future__ import annotations

import os
import re
from typing import Optional, Tuple

import pandas as pd
from ptmweave.ids import ACCESSION, ISOFORM, Resolver, ptm_name

_RESIDUE = re.compile(r"^([A-Z])(\d+)$")


def load_resolver(mapping: Optional[str] = None) -> Resolver:
    path = mapping or os.environ.get("PTMWEAVE_MAPPING")
    if not path:
        return Resolver.from_table(None)
    return Resolver.from_table(pd.read_csv(path, sep=None, engine="python", dtype=str))


def ptm_of(modification_type: str, annotation: str = "") -> Optional[str]:
    """ptmweave's PTM name from the stored modification type, or else from a word of the file's annotation."""
    name = ptm_name(modification_type)
    if name:
        return name
    for word in re.split(r"[\s()\[\],;:]+", annotation or ""):
        if len(word) > 2 and ptm_name(word):
            return ptm_name(word)
    return None


def resolve(resolver: Resolver, kind: str, uniprot, gene, modification_type: str = "", residue: str = "",
            annotation: str = "") -> Tuple[Optional[str], Optional[str]]:
    """(canonical id, note) or (None, reason) for one stored entity."""
    text = "" if uniprot is None or (isinstance(uniprot, float) and pd.isna(uniprot)) else str(uniprot).strip()
    gene = "" if gene is None or (isinstance(gene, float) and pd.isna(gene)) else str(gene).strip()
    accession, why = resolver.protein(text or gene)
    if accession is None:
        return None, why
    if not text and not resolver.accessions:
        return None, "no accession"
    if text and resolver.accessions and gene:
        hits = resolver.by_gene.get(gene.upper(), set()) | resolver.by_synonym.get(gene.upper(), set())
        if hits and accession not in hits:
            return None, f"gene {gene} names {', '.join(sorted(hits))}, not {accession}"
    unchecked = "residue not checked: no sequence in the mapping table" if resolver.accessions else \
        "residue not checked: no mapping table"
    if kind != "ptm_site":
        return accession, None if resolver.accessions else "accession not checked: no mapping table"
    site = _RESIDUE.match(residue or "")
    if not site:
        return None, f"no residue and position in {residue!r}"
    ptm = ptm_of(modification_type, annotation)
    if ptm is None:
        return None, f"PTM {annotation or modification_type!r} is not known to ptmweave"
    iso = ISOFORM.match(text)
    protein = text if iso and ACCESSION.match(iso["acc"]) else accession
    site_id, why = resolver.site(protein, site[1], int(site[2]), ptm)
    if site_id is None:
        return None, why
    return site_id, None if resolver.sequence_of.get(accession) else unchecked
