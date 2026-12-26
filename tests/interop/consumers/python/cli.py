"""CLI entrypoint for the Python OpenAjang storing consumer adapter."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Sequence

_THIS_DIR = Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from consumer import StoringConsumer  # noqa: E402


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="openajang-python-consumer",
        description="OpenAjang 0.1 interoperability storing consumer adapter (Python)",
    )
    parser.add_argument("--state", required=True, help="Path to JSON state file")
    parser.add_argument(
        "--allow-private-ips",
        action="store_true",
        help="Allow private/loopback IP addresses (test fixtures only)",
    )
    parser.add_argument(
        "--timeout-ms",
        type=int,
        default=10000,
        help="End-to-end request deadline in milliseconds",
    )
    parser.add_argument(
        "--max-bytes",
        type=int,
        default=1048576,
        help="Maximum wire and decompressed body size in bytes",
    )
    parser.add_argument(
        "--max-redirects",
        type=int,
        default=5,
        help="Maximum HTTP redirects to follow",
    )
    parser.add_argument(
        "--now",
        default=None,
        help="Reference ISO 8601 timestamp for deterministic action policy evaluation",
    )

    subparsers = parser.add_subparsers(dest="command", required=True)

    p_import = subparsers.add_parser("import", help="Import an event from a URL")
    p_import.add_argument("url")

    p_refresh = subparsers.add_parser("refresh", help="Refresh a stored event")
    p_refresh.add_argument("event_id")
    p_refresh.add_argument("--url", dest="candidate_url", default=None)

    p_feed = subparsers.add_parser("ingest-feed", help="Ingest an Atom 1.0 feed")
    p_feed.add_argument("feed_url")

    p_inspect = subparsers.add_parser("inspect", help="Inspect stored event state")
    p_inspect.add_argument("event_id")

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    consumer = StoringConsumer(
        args.state,
        allow_private_ips=args.allow_private_ips,
        timeout_ms=args.timeout_ms,
        max_bytes=args.max_bytes,
        max_redirects=args.max_redirects,
        now=args.now,
    )

    if args.command == "import":
        result = consumer.import_url(args.url)
    elif args.command == "refresh":
        result = consumer.refresh(args.event_id, candidate_url=args.candidate_url)
    elif args.command == "ingest-feed":
        result = consumer.ingest_feed(args.feed_url)
    elif args.command == "inspect":
        result = consumer.inspect(args.event_id)
    else:  # pragma: no cover - argparse enforces valid subcommand
        parser.error(f"Unknown command: {args.command}")
        return 2

    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
