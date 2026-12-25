"""``python -m atlas.build gather CONFIG | seal SNAPSHOT | verify SNAPSHOT | pack SNAPSHOT OUT``
(docs/atlas/building.md)."""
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
    v = sub.add_parser("verify", help="check a sealed snapshot against its atlas.json (every size and sha256)")
    v.add_argument("snapshot", type=Path)
    p = sub.add_parser("pack", help="write the release assets of a sealed snapshot into a new folder")
    p.add_argument("snapshot", type=Path)
    p.add_argument("out", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "gather":
            from atlas.build.gather import gather

            out = gather(args.config)
            print(f"snapshot written to {out}", file=sys.stderr)
        elif args.command == "verify":
            from atlas.build.verify import main as verify_main

            return verify_main([str(args.snapshot)])
        elif args.command == "pack":
            from atlas.build.release import pack

            for path in pack(args.snapshot, args.out):
                print(path)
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
