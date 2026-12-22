#!/usr/bin/env python3
"""Sync or verify the bundled OpenAjang JSON Schema copy."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = PACKAGE_ROOT.parents[1]
SOURCE = REPO_ROOT / "schema" / "0.1" / "event.json"
DEST = PACKAGE_ROOT / "src" / "openajang" / "data" / "event.json"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify that the bundled schema matches the repository source without modifying it.",
    )
    args = parser.parse_args()

    if not SOURCE.is_file():
        print(f"Source schema not found: {SOURCE}", file=sys.stderr)
        return 1

    expected = SOURCE.read_bytes()

    if args.check:
        if not DEST.is_file():
            print(
                f"Bundled schema missing: {DEST}. Run packages/python/scripts/sync_schema.py to generate it.",
                file=sys.stderr,
            )
            return 1
        actual = DEST.read_bytes()
        if actual != expected:
            print(
                f"Bundled schema drift detected between {SOURCE} and {DEST}. "
                "Run packages/python/scripts/sync_schema.py to update it.",
                file=sys.stderr,
            )
            return 1
        return 0

    DEST.parent.mkdir(parents=True, exist_ok=True)
    DEST.write_bytes(expected)
    print(f"Synced {SOURCE} -> {DEST}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
