"""The versions named in docs/architecture.md are the ones the repository uses."""
import json
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(name):
    return (ROOT / name).read_text()


def major(requirement):
    return re.search(r"\d+", requirement)[0]


def test_version_table_matches_the_files():
    table = dict(re.findall(r"^\| ([^|]+?) \| ([\d., ]+?) \| `", read("docs/architecture.md"), re.M))
    ci = read(".github/workflows/ci.yml")
    pixi = tomllib.loads(read("pyproject.toml"))["tool"]["pixi"]["dependencies"]
    manifest = json.loads(read("frontend/package.json"))
    packages = manifest["dependencies"] | manifest["devDependencies"]
    assert table == {
        "Python in pixi": pixi["python"].removesuffix(".*"),
        "Python tested in CI": ", ".join(re.findall(r'[\d.]+', re.search(r"python: \[(.*?)\]", ci)[1])),
        "Node.js": pixi["nodejs"].removesuffix(".*"),
        "Next.js": major(packages["next"]),
        "React": major(packages["react"]),
        "Tailwind CSS": major(packages["tailwindcss"]),
        "TypeScript": major(packages["typescript"]),
    }
    assert re.search(r'node-version: "(\d+)"', ci)[1] == table["Node.js"]
