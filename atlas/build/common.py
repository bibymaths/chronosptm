"""Shared helpers of the gather: checksums, deterministic files, and the record of what did not join."""
from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

FORMAT = "chronosptm-atlas/1"
MINUTES = {"seconds": 1 / 60, "s": 1 / 60, "minutes": 1.0, "min": 1.0, "hours": 60.0, "h": 60.0, "days": 1440.0,
           "d": 1440.0}
HOME = re.compile(r"(/home/|/Users/|/root/|[A-Za-z]:\\Users\\)[^/\\\s'\"]+")


class GatherError(ValueError):
    """An input is not what its source says it is (a checksum, a format or a licence): nothing is written."""


def bundle_root(names: Iterable[str], bundle: str) -> str:
    """The folder of a PhosKinTime bundle's members (``""`` or ``"<folder>/"``): where its manifest.json is, at the top
    or one folder deep. ``bundle`` names the bundle in the error."""
    roots = sorted((n for n in names if n.endswith("manifest.json") and n.count("/") <= 1), key=len)
    if not roots:
        raise GatherError(f"{bundle}: no manifest.json at the top or one folder deep")
    return roots[0][: -len("manifest.json")]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_sha256(path: Path, expected: str | None, what: str) -> str:
    """The file's sha256; raises GatherError if ``expected`` is given and differs."""
    got = sha256_file(path)
    if expected is not None and got != expected:
        raise GatherError(f"{what}: {path} has sha256 {got}, not {expected} as its source states")
    return got


def to_minutes(value: float, unit: str) -> float:
    if unit not in MINUTES:
        raise GatherError(f"time unit {unit!r} is not one the atlas converts (seconds, minutes, hours, days)")
    return float(value) * MINUTES[unit]


def clean(value: Any) -> Any:
    """NaN and infinities to None (JSON has no NaN; a missing value is null)."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    return value


def write_json(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean(obj), indent=1, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n")


def write_parquet(path: Path, rows: list[dict], schema, sort_by: list[str], row_group_size: int = 4096) -> int:
    """Rows to Parquet, sorted (null first), without pandas metadata: the same rows give the same bytes."""
    import pyarrow as pa
    import pyarrow.parquet as pq

    def key(row):
        return tuple((row.get(c) is not None, row.get(c) if row.get(c) is not None else "") for c in sort_by)

    rows = sorted(rows, key=key)
    path.parent.mkdir(parents=True, exist_ok=True)
    table = pa.Table.from_pylist(rows, schema=schema)
    pq.write_table(table, path, row_group_size=row_group_size, compression="zstd", compression_level=9,
                   use_dictionary=True, write_statistics=True, data_page_version="1.0")
    return table.num_rows


def shorten_home(text: str) -> str:
    """A home folder in a recorded command becomes ``~``: the atlas publishes no user name or local path."""
    return HOME.sub("~", text)


@dataclass
class Record:
    """What did not join and what was left out, with reasons; nothing is dropped without an entry here."""

    joins: list[dict] = field(default_factory=list)
    left_out: dict[tuple[str, str], int] = field(default_factory=dict)
    licences: list[dict] = field(default_factory=list)

    def join_failed(self, section: str, item: str, reason: str) -> None:
        self.joins.append({"section": section, "item": item, "reason": reason})

    def leave_out(self, section: str, reason: str, count: int = 1) -> None:
        """Counted only: the item's licence may not allow even its name to be published."""
        self.left_out[(section, reason)] = self.left_out.get((section, reason), 0) + count

    def as_json(self) -> dict:
        joins = sorted({json.dumps(j, sort_keys=True) for j in self.joins})
        licences = sorted({json.dumps(lic, sort_keys=True) for lic in self.licences})
        return {"joins": [json.loads(j) for j in joins],
                "left_out": [{"section": s, "reason": r, "count": n} for (s, r), n in sorted(self.left_out.items())],
                "licences": [json.loads(lic) for lic in licences]}


def files_of(root: Path, skip: Iterable[str] = ("atlas.json",)) -> list[Path]:
    skip = set(skip)
    return sorted(p for p in root.rglob("*") if p.is_file() and p.relative_to(root).as_posix() not in skip)
