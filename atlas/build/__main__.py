"""``python -m atlas.build gather CONFIG`` and ``python -m atlas.build seal SNAPSHOT`` (docs/atlas/building.md)."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from atlas.build.common import GatherError


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m atlas.build", description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    g = sub.add_parser("gather", help="collect the released inputs named in CONFIG into a new snapshot folder")
    g.add_argument("config", type=Path)
    s = sub.add_parser("seal", help="list every file of a snapshot with its size and sha256, and check the limits")
    s.add_argument("snapshot", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "gather":
            from atlas.build.gather import gather

            out = gather(args.config)
            print(f"snapshot written to {out}", file=sys.stderr)
        else:
            from atlas.build.seal import seal

            report = seal(args.snapshot)
            for line in report["warnings"]:
                print(f"warning: {line}", file=sys.stderr)
            print(f"sealed {args.snapshot}: {report['files']} files, {report['bytes']} bytes", file=sys.stderr)
    except GatherError as error:
        print(f"refused: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
