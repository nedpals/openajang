#!/usr/bin/env python3
"""Thin compatibility shim delegating to the ``openajang`` Python package.

Retains ``validate <files...>`` and ``generate`` commands used by repo checks.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_THIS_DIR = str(Path(__file__).resolve().parent)

# Avoid shadowing the installed `openajang` package with this script file.
_removed_self_dir = False
if sys.path and sys.path[0] == _THIS_DIR:
    sys.path.pop(0)
    _removed_self_dir = True

try:
    from openajang import parse_event, validate
    from openajang.adapters import to_jscalendar, to_schema_org
    from openajang.cli import main as cli_main
except ImportError:
    SRC = ROOT / "packages" / "python" / "src"
    if str(SRC) not in sys.path:
        sys.path.insert(0, str(SRC))
    from openajang import parse_event, validate
    from openajang.adapters import to_jscalendar, to_schema_org
    from openajang.cli import main as cli_main
finally:
    if _removed_self_dir and _THIS_DIR not in sys.path:
        sys.path.append(_THIS_DIR)


def generate() -> None:
    folder = ROOT / "generated"
    folder.mkdir(exist_ok=True)
    diagnostics: dict[str, dict[str, object]] = {}
    for path in sorted((ROOT / "examples").glob("*.openajang.json")):
        res = parse_event(path.read_text(encoding="utf-8"), mode="strict")
        if not res.valid or res.event is None:
            details = "; ".join(d.message for d in res.errors)
            raise SystemExit(f"FAIL {path}: {details}")
        event = validate(res.event)
        stem = path.name.removesuffix(".openajang.json")
        s_res = to_schema_org(event)
        j_res = to_jscalendar(event)
        (folder / f"{stem}.schemaorg.json").write_text(
            json.dumps(s_res.result, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        jp = folder / f"{stem}.jscalendar.json"
        if j_res.result is None:
            jp.unlink(missing_ok=True)
        else:
            jp.write_text(
                json.dumps(j_res.result, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
        diagnostics[stem] = {
            "schema_org": {"generated": True, "diagnostics": list(s_res.diagnostics)},
            "jscalendar": {
                "generated": j_res.result is not None,
                "diagnostics": list(j_res.diagnostics),
            },
        }
    (folder / "conversion-diagnostics.json").write_text(
        json.dumps(diagnostics, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        json.dumps(
            {
                "validated_examples": len(diagnostics),
                "schema_org_outputs": len(diagnostics),
                "jscalendar_outputs": sum(
                    1 for entry in diagnostics.values() if entry["jscalendar"]["generated"]
                ),
            }
        )
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="tools/openajang.py",
        description="Local OpenAjang CLI shim delegating to the openajang package.",
    )
    parser.add_argument("command", choices=("validate", "generate"))
    parser.add_argument("files", nargs="*")
    args = parser.parse_args()
    if args.command == "generate":
        generate()
        return 0
    if not args.files:
        parser.error("validate requires one or more files")
    return cli_main(["validate", *args.files])


if __name__ == "__main__":
    raise SystemExit(main())
