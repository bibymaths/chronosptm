#!/usr/bin/env python3
"""Fail if a tracked file must not be in a public repository. Standard library only (Python 3.11+).

Run by CI (job `public-safety`) and as a pre-commit hook. It looks at the names of tracked files (`git ls-files`, so a staged
file counts), not at their content; gitleaks looks for secrets, and tools/check_denylist.py for privately listed values."""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALLOWLIST = ROOT / "tools" / "public_safe_allowlist.txt"      # reviewed PDFs, one path per line
RULES = (
    (re.compile(r"(^|/)(private|fetched[^/]*)/", re.I), "private or fetched study data"),
    (re.compile(r"^assets/(?!logo\.svg$)"), "study folder (assets/ holds only logo.svg in git)"),
    (re.compile(r"\.(xlsx|xls)$", re.I), "spreadsheet"),
    (re.compile(r"\.(dump|sql|sql\.gz)$", re.I), "database dump"),
    (re.compile(r"\.(db|sqlite3?)(-wal|-shm|-journal)?$", re.I), "database file"),
    (re.compile(r"\.parquet$", re.I), "database archive"),
    (re.compile(r"(^|/)(env|\.env(\.(?!example$)[^/]+)?)$", re.I), "environment file"),
    (re.compile(r"\.(pem|key)$", re.I), "key file"),
)


def tracked() -> list[str]:
    out = subprocess.run(["git", "-C", str(ROOT), "ls-files", "-z"], check=True, capture_output=True).stdout
    return [p for p in out.decode().split("\0") if p]


def allowed_pdfs() -> set[str]:
    lines = ALLOWLIST.read_text().splitlines() if ALLOWLIST.is_file() else []
    return {line.strip() for line in lines if line.strip() and not line.startswith("#")}


def problems(paths: list[str]) -> list[str]:
    allowed = allowed_pdfs()
    found = []
    for path in paths:
        found += [f"{path}: {why}" for rule, why in RULES if rule.search(path)]
        if path.lower().endswith(".pdf") and path not in allowed:
            found.append(f"{path}: PDF that is not in {ALLOWLIST.relative_to(ROOT)}")
    return found


if __name__ == "__main__":
    paths = tracked()
    bad = problems(paths)
    if bad:
        print("\n".join([f"public-safety: {len(bad)} problem(s)", *("- " + b for b in bad)]))
    else:
        print(f"public-safety: {len(paths)} tracked files, none flagged")
    sys.exit(1 if bad else 0)
