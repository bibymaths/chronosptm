"""tools/check_public_safe.py on throwaway git repositories. Invented content only."""
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

GUARD = Path(__file__).resolve().parents[1] / "tools" / "check_public_safe.py"


@pytest.fixture
def repo(tmp_path):
    (tmp_path / "tools").mkdir()
    if GUARD.exists():
        shutil.copy(GUARD, tmp_path / "tools")

    def git(*args):
        subprocess.run(["git", "-C", str(tmp_path), *args], check=True, capture_output=True)

    git("init", "-q")

    def check(files=None):
        for name, text in (files or {}).items():
            path = tmp_path / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
            git("add", "-f", name)
        return subprocess.run([sys.executable, str(tmp_path / "tools" / "check_public_safe.py")],
                              capture_output=True, text=True)

    check.root = tmp_path
    return check


def test_clean_repository_passes(repo):
    result = repo({"docs/a.md": "x", ".env.example": "KEY=", "assets/logo.svg": "x", "backend/migrations/env.py": "x"})
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("path", [
    "private/a.csv", "sub/private/a.txt", "fetched/rows.csv", "fetched_x/a.json", "t.xlsx", "T.XLS", "d.dump", "d.sql",
    "d.sql.gz", ".env", "app/.env", ".env.local", "env", "k.pem", "k.key", "paper.pdf", "assets/Synthetic2026/data.csv",
    "assets/chronosptm-data",
])
def test_unsafe_path_fails_and_is_named(repo, path):
    result = repo({path: "x"})
    assert result.returncode == 1
    assert path in result.stdout


def test_untracked_files_are_not_checked(repo):
    (repo.root / "private").mkdir()
    (repo.root / "private" / "a.csv").write_text("x")
    assert repo().returncode == 0


def test_pdf_passes_only_when_allowlisted(repo):
    allowlist = {"tools/public_safe_allowlist.txt": "# reviewed\ndocs/ours.pdf\n"}
    assert repo({"docs/ours.pdf": "x", **allowlist}).returncode == 0
    result = repo({"docs/other.pdf": "x"})
    assert result.returncode == 1
    assert "docs/other.pdf" in result.stdout and "ours.pdf" not in result.stdout


def test_allowlist_covers_pdfs_only(repo):
    result = repo({"private/a.csv": "x", "tools/public_safe_allowlist.txt": "private/a.csv\n"})
    assert result.returncode == 1


def test_this_repository_passes():
    result = subprocess.run([sys.executable, str(GUARD)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout


@pytest.mark.parametrize("name", ["data/chronosptm.db", "backups/copy.db", "x.sqlite", "x.sqlite3", "data/chronosptm.db-wal"])
def test_database_file_fails(repo, name):
    result = repo({name: "x"})
    assert result.returncode == 1 and "database file" in result.stdout, result.stdout + result.stderr


def test_archive_file_fails(repo):
    result = repo({"archives/2026-01-01/studies.parquet": "x"})
    assert result.returncode == 1 and "database archive" in result.stdout, result.stdout + result.stderr
