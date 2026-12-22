"""Command-line interface for validating and converting OpenAjang documents."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Sequence

from ._validator import parse_event
from .adapters import to_icalendar, to_jscalendar, to_schema_org
from .types import OpenAjangError


def _diagnostic_to_dict(diag: Any) -> dict[str, Any]:
    out: dict[str, Any] = {
        "code": diag.code,
        "path": diag.path,
        "message": diag.message,
    }
    if diag.params is not None:
        out["params"] = diag.params
    return out


def _cmd_validate(args: argparse.Namespace) -> int:
    mode = "resilient" if args.resilient else "strict"
    results: list[dict[str, Any]] = []
    failed = False

    for name in args.files:
        try:
            raw_text = Path(name).read_text(encoding="utf-8")
        except (OSError, UnicodeError) as exc:
            failed = True
            if args.json:
                results.append(
                    {
                        "file": name,
                        "valid": False,
                        "errors": [{"code": "io", "path": "", "message": str(exc)}],
                        "warnings": [],
                    }
                )
            else:
                print(f"FAIL {name}: {exc}", file=sys.stderr)
            continue

        res = parse_event(raw_text, mode=mode)
        if args.json:
            results.append(
                {
                    "file": name,
                    "valid": res.valid,
                    "errors": [_diagnostic_to_dict(d) for d in res.errors],
                    "warnings": [_diagnostic_to_dict(d) for d in res.warnings],
                }
            )
            if not res.valid:
                failed = True
        else:
            if res.valid:
                print(f"PASS {name}")
                for warning in res.warnings:
                    print(f"WARN {name}: {warning.path or '/'}: {warning.message}", file=sys.stderr)
            else:
                failed = True
                details = "; ".join(d.message for d in res.errors)
                print(f"FAIL {name}: {details}", file=sys.stderr)

    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2))
    return 1 if failed else 0


def _cmd_convert(args: argparse.Namespace) -> int:
    try:
        raw_text = Path(args.file).read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        print(f"FAIL {args.file}: {exc}", file=sys.stderr)
        return 1

    res = parse_event(raw_text, mode="strict")
    if not res.valid or res.event is None:
        details = "; ".join(d.message for d in res.errors)
        print(f"FAIL {args.file}: {details}", file=sys.stderr)
        return 1

    try:
        if args.format == "schema-org":
            converted = to_schema_org(res.event)
        elif args.format == "jscalendar":
            converted = to_jscalendar(res.event)
        elif args.format == "icalendar":
            converted = to_icalendar(res.event, sequence=args.sequence)
        else:
            print(f"Unknown format: {args.format}", file=sys.stderr)
            return 2
    except (OpenAjangError, ValueError) as exc:
        print(f"FAIL {args.file}: {exc}", file=sys.stderr)
        return 1

    for note in converted.diagnostics:
        print(note, file=sys.stderr)

    if converted.result is None:
        return 1

    if args.format == "icalendar":
        payload = converted.result
    else:
        payload = json.dumps(converted.result, ensure_ascii=False, indent=2) + "\n"

    if args.output:
        try:
            mode = "wb" if args.format == "icalendar" else "w"
            if mode == "wb":
                with Path(args.output).open("wb") as fh:
                    fh.write(payload.encode("utf-8"))
            else:
                Path(args.output).write_text(payload, encoding="utf-8")
        except OSError as exc:
            print(f"FAIL {args.output}: {exc}", file=sys.stderr)
            return 1
    else:
        if args.format == "icalendar" and hasattr(sys.stdout, "buffer"):
            sys.stdout.buffer.write(payload.encode("utf-8"))
            sys.stdout.buffer.flush()
        else:
            sys.stdout.write(payload)

    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="openajang",
        description="Validate and convert OpenAjang event documents.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    p_validate = subparsers.add_parser("validate", help="Validate one or more OpenAjang JSON files.")
    p_validate.add_argument(
        "--resilient",
        action="store_true",
        help="Normalize harmless optional-field slips and emit warnings.",
    )
    p_validate.add_argument(
        "--json",
        action="store_true",
        help="Output structured JSON validation results.",
    )
    p_validate.add_argument("files", nargs="+", help="Paths to OpenAjang JSON files.")

    p_convert = subparsers.add_parser("convert", help="Convert an OpenAjang JSON file to another format.")
    p_convert.add_argument("file", help="Path to an OpenAjang JSON file.")
    p_convert.add_argument(
        "--format",
        required=True,
        choices=("schema-org", "jscalendar", "icalendar"),
        help="Target output format.",
    )
    p_convert.add_argument(
        "--sequence",
        type=int,
        default=None,
        help="Optional non-negative iCalendar SEQUENCE counter.",
    )
    p_convert.add_argument(
        "--output",
        default=None,
        help="Optional output file path (defaults to stdout).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "validate":
        return _cmd_validate(args)
    if args.command == "convert":
        return _cmd_convert(args)
    parser.error(f"Unknown command: {args.command}")
    return 2
