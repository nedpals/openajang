"""Pytest suite for the Python OpenAjang storing consumer adapter."""

from __future__ import annotations

import gzip
import http.server
import json
import subprocess
import sys
import threading
import time
import zlib
from pathlib import Path
from typing import Any, Callable

import pytest

_THIS_DIR = Path(__file__).resolve().parent
CLI_PATH = _THIS_DIR / "cli.py"
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from http_client import FetchError, is_non_public_ip, is_valid_etag, validate_and_normalize_url  # noqa: E402


RouteHandler = Callable[[http.server.BaseHTTPRequestHandler], None]


class _FixtureServer:
    def __init__(self) -> None:
        self.routes: dict[str, RouteHandler] = {}
        self.requests: list[dict[str, Any]] = []
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_GET(self) -> None:  # noqa: N802
                outer.requests.append(
                    {
                        "path": self.path,
                        "headers": {k.lower(): v for k, v in self.headers.items()},
                    }
                )
                handler = outer.routes.get(self.path)
                if handler is None:
                    self.send_response(404)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Length", "9")
                    self.end_headers()
                    self.wfile.write(b"not found")
                    return
                handler(self)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self._thread.join(timeout=5)


def _send_bytes(
    handler: http.server.BaseHTTPRequestHandler,
    status: int,
    body: bytes,
    content_type: str,
    headers: dict[str, str] | None = None,
) -> None:
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    if headers:
        for k, v in headers.items():
            handler.send_header(k, v)
    handler.end_headers()
    if body:
        handler.wfile.write(body)


def _make_event(
    event_url: str,
    *,
    eid: str | None = None,
    title: str = "Community Summit",
    status: str = "scheduled",
    starts_at: str = "2027-05-15",
    ends_at: str | None = None,
    updated_at: str = "2026-12-20T10:00:00Z",
    venue_name: str = "Hall A",
    reg_url: str | None = "https://example.org/register",
    reg_status: str | None = "open",
) -> dict[str, Any]:
    ev: dict[str, Any] = {
        "openajang": "0.1",
        "type": "event",
        "url": event_url,
        "title": title,
        "status": status,
        "starts_at": starts_at,
        "location": {
            "type": "physical",
            "physical": {
                "status": "confirmed",
                "name": venue_name,
            },
        },
        "organizer": {"name": "Example Org"},
        "updated_at": updated_at,
    }
    if eid is not None:
        ev["id"] = eid
    if ends_at is not None:
        ev["ends_at"] = ends_at
    if reg_url is not None:
        reg: dict[str, Any] = {"required": True, "url": reg_url}
        if reg_status is not None:
            reg["status"] = reg_status
        ev["registration"] = reg
    return ev


def _run_cli(
    state_path: Path,
    *args: str,
    allow_private_ips: bool = True,
    timeout_ms: int = 5000,
    max_bytes: int = 1048576,
    max_redirects: int = 5,
    now: str = "2026-12-26T12:00:00Z",
) -> dict[str, Any]:
    cmd = [
        sys.executable,
        str(CLI_PATH),
        "--state",
        str(state_path),
        "--timeout-ms",
        str(timeout_ms),
        "--max-bytes",
        str(max_bytes),
        "--max-redirects",
        str(max_redirects),
        "--now",
        now,
    ]
    if allow_private_ips:
        cmd.append("--allow-private-ips")
    cmd.extend(args)
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"CLI exited {proc.returncode}: stderr={proc.stderr!r} stdout={proc.stdout!r}"
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    assert len(lines) == 1, f"Expected exactly 1 JSON line on stdout, got: {proc.stdout!r}"
    return json.loads(lines[0])


@pytest.fixture()
def origin_a() -> _FixtureServer:
    srv = _FixtureServer()
    try:
        yield srv
    finally:
        srv.close()


@pytest.fixture()
def origin_b() -> _FixtureServer:
    srv = _FixtureServer()
    try:
        yield srv
    finally:
        srv.close()


def test_unit_url_and_ip_and_etag_validation() -> None:
    for bad in [
        "https://@example.com/a",
        "http://user:pass@example.com/a",
        "//@example.com/a",
    ]:
        with pytest.raises(FetchError) as exc:
            validate_and_normalize_url(bad)
        assert exc.value.code == "credentials-forbidden"

    for bad in [
        "///@example.com/a",
        "ftp://example.com/a",
        "javascript:alert(1)",
        "https://example.com/a b",
        "https://example.com/%ZZ",
        "https://example.com/a\\b",
        "relative/path",
    ]:
        with pytest.raises(FetchError) as exc:
            validate_and_normalize_url(bad)
        assert exc.value.code == "invalid-url"

    for ip in [
        "127.0.0.1",
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "100.127.255.254",
        "0.0.0.0",
        "224.0.0.1",
        "::1",
        "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
        "fe80::1",
        "fc00::1",
    ]:
        assert is_non_public_ip(ip) is True, f"Expected non-public: {ip}"

    assert is_non_public_ip("93.184.216.34") is False

    assert is_valid_etag('"v1"') is True
    assert is_valid_etag('W/"weak-1"') is True
    assert is_valid_etag("*") is False
    assert is_valid_etag("unquoted") is False
    assert is_valid_etag('"bad space"') is False


def test_ssrf_blocked_without_allow_private_ips(origin_a: _FixtureServer, tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    res = _run_cli(state, "import", f"{origin_a.base_url}/event.json", allow_private_ips=False)
    assert res["ok"] is False
    assert res["outcome"] == "error"
    assert res["errorCode"] == "ssrf-blocked"


def test_html_discovery_source_linked_and_canonical_and_ignores_base_and_template(
    origin_a: _FixtureServer, tmp_path: Path
) -> None:
    state = tmp_path / "state.json"
    page_url = f"{origin_a.base_url}/events/conf"
    canonical_url = f"{origin_a.base_url}/events/conf-canonical"
    json_url = f"{origin_a.base_url}/events/conf.openajang.json"
    ev = _make_event(canonical_url, reg_status="open")

    html = f"""<!doctype html>
<html>
<head>
  <base href="http://evil.invalid/">
  <template><link rel="alternate" type="application/vnd.openajang+json" href="/events/decoy.json"></template>
  <link rel="canonical" href="/events/conf-canonical">
  <link rel="alternate" type="application/vnd.openajang+json" href="/events/conf.openajang.json">
</head>
<body><link rel="alternate" type="application/vnd.openajang+json" href="/events/body.json"></body>
</html>"""

    origin_a.routes["/events/conf"] = lambda h: _send_bytes(
        h, 200, html.encode("utf-8"), "text/html; charset=utf-8", {"ETag": '"html-etag"', "Set-Cookie": "sid=secret"}
    )
    origin_a.routes["/events/conf.openajang.json"] = lambda h: _send_bytes(
        h,
        200,
        json.dumps(ev).encode("utf-8"),
        "application/vnd.openajang+json; charset=utf-8",
        {"ETag": 'W/"json-v1"', "Last-Modified": "Mon, 01 Jun 2026 00:00:00 GMT", "Set-Cookie": "a=b"},
    )

    res = _run_cli(state, "import", page_url)
    assert res["ok"] is True
    assert res["outcome"] == "imported"
    assert res["viaDiscovery"] is True
    assert res["sourceRelationship"] == "source-linked"
    assert res["relationshipWarnings"] == []
    assert res["documentUrl"] == json_url
    assert res["finalFetchedUrl"] == page_url
    assert res["validators"] == {"etag": 'W/"json-v1"', "lastModified": "Mon, 01 Jun 2026 00:00:00 GMT"}
    assert res["actionLabel"] == "Register"
    assert res["registrationSuppressed"] is False

    # Confirm no Cookie header was sent on the JSON fetch.
    json_req = [r for r in origin_a.requests if r["path"] == "/events/conf.openajang.json"][0]
    assert "cookie" not in json_req["headers"]


def test_html_discovery_relationship_mismatch_and_ambiguous_links(
    origin_a: _FixtureServer, origin_b: _FixtureServer, tmp_path: Path
) -> None:
    state = tmp_path / "state.json"
    ev = _make_event(f"{origin_b.base_url}/events/other")
    origin_a.routes["/mismatch"] = lambda h: _send_bytes(
        h,
        200,
        b'<link rel="alternate" type="application/vnd.openajang+json" href="/mismatch.json">',
        "text/html",
    )
    origin_a.routes["/mismatch.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev).encode("utf-8"), "application/json"
    )
    origin_a.routes["/ambig"] = lambda h: _send_bytes(
        h,
        200,
        b'<head><link rel="alternate" type="application/vnd.openajang+json" href="/a.json">'
        b'<link rel="alternate" type="application/vnd.openajang+json" href="/b.json"></head>',
        "text/html",
    )

    res = _run_cli(state, "import", f"{origin_a.base_url}/mismatch")
    assert res["ok"] is True
    assert res["sourceRelationship"] == "relationship-mismatch"
    assert len(res["relationshipWarnings"]) >= 1

    ambig = _run_cli(state, "import", f"{origin_a.base_url}/ambig")
    assert ambig["ok"] is False
    assert ambig["errorCode"] == "ambiguous-links"


def test_direct_import_and_conditional_refresh_304_rebuild_update_and_hop0_strip(
    origin_a: _FixtureServer, origin_b: _FixtureServer, tmp_path: Path
) -> None:
    state = tmp_path / "state.json"
    eid = "https://origin-a.example/events/conf"
    ev_v1 = _make_event(f"{origin_a.base_url}/conf", eid=eid, venue_name="Hall A", updated_at="2026-12-20T10:00:00Z")
    mode = {"state": "v1"}

    def handle_json(h: http.server.BaseHTTPRequestHandler) -> None:
        s = mode["state"]
        if s == "v1":
            _send_bytes(h, 200, json.dumps(ev_v1).encode("utf-8"), "application/vnd.openajang+json", {"ETag": '"v1"'})
        elif s == "304":
            assert h.headers.get("If-None-Match") == '"v1"'
            h.send_response(304)
            h.send_header("Last-Modified", "Tue, 02 Jun 2026 00:00:00 GMT")
            h.end_headers()
        elif s == "rebuild":
            ev_rebuild = _make_event(
                f"{origin_a.base_url}/conf", eid=eid, venue_name="Hall A", updated_at="2026-12-21T10:00:00Z"
            )
            _send_bytes(
                h, 200, json.dumps(ev_rebuild).encode("utf-8"), "application/vnd.openajang+json", {"ETag": '"v1-r"'}
            )
        elif s == "stale-update":
            # Meaningful venue change, but updated_at did NOT advance!
            ev_v2 = _make_event(
                f"{origin_a.base_url}/conf", eid=eid, venue_name="Hall B", updated_at="2026-12-20T10:00:00Z"
            )
            _send_bytes(h, 200, json.dumps(ev_v2).encode("utf-8"), "application/vnd.openajang+json", {"ETag": '"v2"'})
        elif s == "redirect-to-b":
            h.send_response(302)
            h.send_header("Location", f"{origin_b.base_url}/moved.json")
            h.end_headers()

    origin_a.routes["/conf.json"] = handle_json
    ev_b = _make_event(f"{origin_a.base_url}/conf", eid=eid, venue_name="Hall C", updated_at="2026-12-22T10:00:00Z")
    origin_b.routes["/moved.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev_b).encode("utf-8"), "application/vnd.openajang+json", {"ETag": '"v3"'}
    )

    imp = _run_cli(state, "import", f"{origin_a.base_url}/conf.json")
    assert imp["ok"] is True
    assert imp["viaDiscovery"] is False
    assert imp["sourceRelationship"] == "unverified-direct"
    assert imp["validators"] == {"etag": '"v1"'}

    mode["state"] = "304"
    r304 = _run_cli(state, "refresh", eid)
    assert r304["outcome"] == "unchanged"
    assert r304["httpStatus"] == 304
    assert r304["materialChange"] is False
    assert r304["validators"] == {"etag": '"v1"', "lastModified": "Tue, 02 Jun 2026 00:00:00 GMT"}

    mode["state"] = "rebuild"
    rreb = _run_cli(state, "refresh", eid)
    assert rreb["outcome"] == "unchanged-rebuild"
    assert rreb["materialChange"] is False
    assert rreb["notify"] is False
    assert rreb["validators"] == {"etag": '"v1-r"'}

    mode["state"] = "stale-update"
    rupd = _run_cli(state, "refresh", eid)
    assert rupd["outcome"] == "updated"
    assert rupd["materialChange"] is True
    assert rupd["notify"] is True
    assert rupd["venueName"] == "Hall B"
    assert "non-advancing-updated-at" in rupd["publisherWarnings"]

    # Confirmed redirect to origin B must strip If-None-Match / If-Modified-Since on hop 1!
    mode["state"] = "redirect-to-b"
    rred = _run_cli(state, "refresh", eid)
    assert rred["outcome"] == "updated"
    assert rred["venueName"] == "Hall C"
    assert rred["documentUrl"] == f"{origin_b.base_url}/moved.json"
    b_req = origin_b.requests[-1]
    assert "if-none-match" not in b_req["headers"]
    assert "if-modified-since" not in b_req["headers"]


def test_404_rediscovery_410_gone_and_error_retention(origin_a: _FixtureServer, tmp_path: Path) -> None:
    state = tmp_path / "state.json"
    eid = "https://origin-a.example/events/life"
    page_url = f"{origin_a.base_url}/life"
    ev = _make_event(page_url, eid=eid, venue_name="Original Hall")
    ev_moved = _make_event(f"{origin_a.base_url}/life-new", eid=eid, venue_name="New Hall", updated_at="2026-12-23T00:00:00Z")

    page_state = {"mode": "v1"}

    def handle_page(h: http.server.BaseHTTPRequestHandler) -> None:
        if page_state["mode"] == "v1":
            _send_bytes(
                h,
                200,
                b'<head><link rel="alternate" type="application/vnd.openajang+json" href="/v1.json"></head>',
                "text/html",
            )
        else:
            h.send_response(301)
            h.send_header("Location", f"{origin_a.base_url}/life-new")
            h.end_headers()

    origin_a.routes["/life"] = handle_page
    origin_a.routes["/life-new"] = lambda h: _send_bytes(
        h,
        200,
        b'<head><link rel="alternate" type="application/vnd.openajang+json" href="/v2.json"></head>',
        "text/html",
    )
    origin_a.routes["/v1.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev).encode("utf-8"), "application/vnd.openajang+json", {"ETag": '"v1"'}
    )
    origin_a.routes["/v2.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev_moved).encode("utf-8"), "application/vnd.openajang+json", {"ETag": '"v2"'}
    )

    assert _run_cli(state, "import", page_url)["outcome"] == "imported"

    # v1.json now 404s, HTML page redirects to /life-new pointing to /v2.json.
    page_state["mode"] = "moved"
    origin_a.routes["/v1.json"] = lambda h: _send_bytes(h, 404, b"gone?", "text/plain")
    redisc = _run_cli(state, "refresh", eid)
    assert redisc["outcome"] == "rediscovered"
    assert redisc["rediscovered"] is True
    assert redisc["venueName"] == "New Hall"
    assert redisc["documentUrl"] == f"{origin_a.base_url}/v2.json"

    # 500 error retains stored event and validators, marks stale.
    origin_a.routes["/v2.json"] = lambda h: _send_bytes(h, 500, b"boom", "text/plain")
    err = _run_cli(state, "refresh", eid)
    assert err["outcome"] == "retained-on-error"
    assert err["stale"] is True
    assert err["venueName"] == "New Hall"
    assert err["validators"] == {"etag": '"v2"'}

    # 410 Gone marks removed=True, cancelled=False, suppresses registration.
    origin_a.routes["/v2.json"] = lambda h: _send_bytes(h, 410, b"removed", "text/plain")
    gone = _run_cli(state, "refresh", eid)
    assert gone["outcome"] == "gone"
    assert gone["removed"] is True
    assert gone["cancelled"] is False
    assert gone["actionLabel"] is None
    assert gone["registrationSuppressed"] is True


def test_competing_origin_quarantine_and_identity_conflict(
    origin_a: _FixtureServer, origin_b: _FixtureServer, tmp_path: Path
) -> None:
    state = tmp_path / "state.json"
    eid = "https://origin-a.example/events/secure"
    good = _make_event(f"{origin_a.base_url}/s", eid=eid, reg_url="https://origin-a.example/reg")
    evil = _make_event(f"{origin_b.base_url}/s", eid=eid, reg_url="https://evil.example/phish")
    other_id = _make_event(f"{origin_a.base_url}/other", eid="https://origin-a.example/events/different")

    origin_a.routes["/s.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(good).encode("utf-8"), "application/vnd.openajang+json"
    )
    origin_b.routes["/s.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(evil).encode("utf-8"), "application/vnd.openajang+json"
    )
    origin_a.routes["/other.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(other_id).encode("utf-8"), "application/vnd.openajang+json"
    )

    assert _run_cli(state, "import", f"{origin_a.base_url}/s.json")["outcome"] == "imported"

    # Competing origin import quarantined.
    c1 = _run_cli(state, "import", f"{origin_b.base_url}/s.json")
    assert c1["outcome"] == "conflict-unverified-source"
    assert c1["replaced"] is False

    # Competing origin refresh --url quarantined.
    c2 = _run_cli(state, "refresh", eid, "--url", f"{origin_b.base_url}/s.json")
    assert c2["outcome"] == "conflict-unverified-source"
    assert c2["replaced"] is False

    # Identity mismatch on refresh --url.
    c3 = _run_cli(state, "refresh", eid, "--url", f"{origin_a.base_url}/other.json")
    assert c3["outcome"] == "conflict-identity"
    assert c3["replaced"] is False

    insp = _run_cli(state, "inspect", eid)
    assert insp["found"] is True
    assert insp["registrationUrl"] == "https://origin-a.example/reg"
    assert len(insp["conflicts"]) == 3


def test_atom_feed_ingestion_strict_link_type_and_disappearance(
    origin_a: _FixtureServer, tmp_path: Path
) -> None:
    state = tmp_path / "state.json"
    ev1 = _make_event(f"{origin_a.base_url}/e1", eid="https://origin-a.example/e1", title="Event One")
    ev2 = _make_event(f"{origin_a.base_url}/e2", eid="https://origin-a.example/e2", title="Event Two")
    origin_a.routes["/e1.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev1).encode("utf-8"), "application/vnd.openajang+json"
    )
    origin_a.routes["/e2.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev2).encode("utf-8"), "application/json"
    )

    feed_v1 = f"""<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>https://origin-a.example/feed</id>
  <title>Test Feed</title>
  <updated>2026-12-20T00:00:00Z</updated>
  <entry>
    <id>https://origin-a.example/e1</id>
    <title>Event One</title>
    <updated>2026-12-20T00:00:00Z</updated>
    <link rel="alternate" type="application/vnd.openajang+json" href="/e1.json" />
  </entry>
  <entry>
    <id>https://origin-a.example/e2</id>
    <title>Event Two (bare json ignored)</title>
    <updated>2026-12-20T00:00:00Z</updated>
    <link rel="alternate" type="application/json" href="/e2.json" />
  </entry>
</feed>"""

    feed_v2 = """<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>https://origin-a.example/feed</id>
  <title>Test Feed</title>
  <updated>2026-12-21T00:00:00Z</updated>
</feed>"""

    origin_a.routes["/events.atom"] = lambda h: _send_bytes(
        h, 200, feed_v1.encode("utf-8"), "application/atom+xml; charset=utf-8"
    )
    r1 = _run_cli(state, "ingest-feed", f"{origin_a.base_url}/events.atom")
    assert r1["ok"] is True
    assert r1["importedIds"] == ["https://origin-a.example/e1"]
    assert r1["retainedMissingIds"] == []

    # Entry 1 disappears from feed v2 -> MUST remain stored and not cancelled/removed.
    origin_a.routes["/events.atom"] = lambda h: _send_bytes(
        h, 200, feed_v2.encode("utf-8"), "application/atom+xml; charset=utf-8"
    )
    r2 = _run_cli(state, "ingest-feed", f"{origin_a.base_url}/events.atom")
    assert r2["ok"] is True
    assert r2["retainedMissingIds"] == ["https://origin-a.example/e1"]

    insp = _run_cli(state, "inspect", "https://origin-a.example/e1")
    assert insp["found"] is True
    assert insp["removed"] is False
    assert insp["cancelled"] is False
    assert len(insp["feedProvenance"]) == 1
    assert insp["provenance"]["documentUrl"] == f"{origin_a.base_url}/e1.json"


def test_action_policy_redirect_limit_decompression_bomb_and_timeout(
    origin_a: _FixtureServer, tmp_path: Path
) -> None:
    state = tmp_path / "state.json"

    # Cancelled / postponed / past / waitlist / closed action policy checks.
    cases = [
        ("/c", _make_event(f"{origin_a.base_url}/c", status="cancelled"), None, True),
        ("/p", _make_event(f"{origin_a.base_url}/p", status="postponed"), None, True),
        ("/past", _make_event(f"{origin_a.base_url}/past", starts_at="2026-12-25"), None, True),
        ("/w", _make_event(f"{origin_a.base_url}/w", reg_status="waitlist"), "Join waitlist", False),
        ("/cl", _make_event(f"{origin_a.base_url}/cl", reg_status="closed"), "View registration", False),
        ("/noreg", _make_event(f"{origin_a.base_url}/noreg", reg_url=None), None, False),
    ]
    for path, ev, expected_label, expected_suppressed in cases:
        origin_a.routes[path] = lambda h, e=ev: _send_bytes(
            h, 200, json.dumps(e).encode("utf-8"), "application/vnd.openajang+json"
        )
        res = _run_cli(state, "import", f"{origin_a.base_url}{path}", now="2026-12-26T12:00:00Z")
        assert res["actionLabel"] == expected_label, f"Mismatch for {path}"
        assert res["registrationSuppressed"] is expected_suppressed, f"Mismatch for {path}"

    # Redirect loop hits redirect-limit.
    def redir_loop(h: http.server.BaseHTTPRequestHandler) -> None:
        h.send_response(302)
        h.send_header("Location", f"{origin_a.base_url}/loop")
        h.end_headers()

    origin_a.routes["/loop"] = redir_loop
    rl = _run_cli(state, "import", f"{origin_a.base_url}/loop", max_redirects=2)
    assert rl["ok"] is False
    assert rl["errorCode"] == "redirect-limit"

    # Gzip decompression bomb hits size-limit without exhausting RAM.
    bomb_gz = gzip.compress(b"A" * (512 * 1024), compresslevel=9)
    origin_a.routes["/bomb-gz"] = lambda h: _send_bytes(
        h, 200, bomb_gz, "application/vnd.openajang+json", {"Content-Encoding": "gzip"}
    )
    rb = _run_cli(state, "import", f"{origin_a.base_url}/bomb-gz", max_bytes=4096)
    assert rb["ok"] is False
    assert rb["errorCode"] == "size-limit"

    # Raw deflate bomb also hits size-limit.
    comp = zlib.compressobj(level=9, wbits=-zlib.MAX_WBITS)
    bomb_deflate = comp.compress(b"B" * (256 * 1024)) + comp.flush()
    origin_a.routes["/bomb-deflate"] = lambda h: _send_bytes(
        h, 200, bomb_deflate, "application/vnd.openajang+json", {"Content-Encoding": "deflate"}
    )
    rd = _run_cli(state, "import", f"{origin_a.base_url}/bomb-deflate", max_bytes=4096)
    assert rd["ok"] is False
    assert rd["errorCode"] == "size-limit"

    # Slow endpoint hits timeout.
    def slow(h: http.server.BaseHTTPRequestHandler) -> None:
        time.sleep(0.5)
        _send_bytes(h, 200, b"{}", "application/json")

    origin_a.routes["/slow"] = slow
    rt = _run_cli(state, "import", f"{origin_a.base_url}/slow", timeout_ms=150)
    assert rt["ok"] is False
    assert rt["errorCode"] == "timeout"

    # Duplicate JSON keys rejected as invalid-document.
    origin_a.routes["/dup"] = lambda h: _send_bytes(
        h, 200, b'{"openajang":"0.1","openajang":"0.1"}', "application/vnd.openajang+json"
    )
    rdup = _run_cli(state, "import", f"{origin_a.base_url}/dup")
    assert rdup["ok"] is False
    assert rdup["errorCode"] == "invalid-document"

    # Inspect missing event returns found: false.
    miss = _run_cli(state, "inspect", "https://missing.example/event")
    assert miss == {"ok": True, "found": False, "eventId": "https://missing.example/event"}

    # Refresh missing event returns ok: false, outcome: not-stored.
    not_stored = _run_cli(state, "refresh", "https://missing.example/event")
    assert not_stored["ok"] is False
    assert not_stored["outcome"] == "not-stored"


def test_redirect_location_security_and_unsolicited_304_and_wire_cap(
    origin_a: _FixtureServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import http_client

    state = tmp_path / "state.json"

    # Malformed / credentialed / forbidden-scheme redirect Location headers rejected.
    bad_locations = [
        ("/redir-cred", "https://@evil.example/x", "credentials-forbidden"),
        ("/redir-user", "http://u:p@evil.example/x", "credentials-forbidden"),
        ("/redir-scheme", "javascript:alert(1)", "invalid-url"),
        ("/redir-slashes", "///@evil.example/x", "invalid-url"),
        ("/redir-space", "http://127.0.0.1/a b", "invalid-url"),
    ]
    for path, loc, expected_code in bad_locations:
        origin_a.routes[path] = lambda h, target=loc: (
            h.send_response(302),
            h.send_header("Location", target),
            h.end_headers(),
        )
        res = _run_cli(state, "import", f"{origin_a.base_url}{path}")
        assert res["ok"] is False
        assert res["errorCode"] == expected_code, f"Unexpected code for {path}: {res}"

    # HTTPS-to-HTTP redirect downgrade blocked even with allow_private_ips=True.
    class _DummySock:
        def settimeout(self, _t: float) -> None:
            pass

        def close(self) -> None:
            pass

    class _DummyResp:
        status = 302

        def getheaders(self) -> list[tuple[str, str]]:
            return [("Location", "http://127.0.0.1:41001/downgraded.json")]

    class _DummyConn:
        def __init__(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        def putrequest(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        def putheader(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        def endheaders(self) -> None:
            pass

        def getresponse(self) -> _DummyResp:
            return _DummyResp()

        def close(self) -> None:
            pass

    monkeypatch.setattr(http_client, "_open_validated_socket", lambda *a, **kw: _DummySock())
    monkeypatch.setattr(http_client, "_BoundHTTPConnection", _DummyConn)
    with pytest.raises(FetchError) as exc:
        http_client.fetch("https://example.org/start.json", allow_private_ips=True)
    assert exc.value.code == "downgrade-blocked"

    # Unsolicited 304 (when no validators were stored) becomes retained-on-error.
    eid = "https://origin-a.example/events/noval"
    ev = _make_event(f"{origin_a.base_url}/noval", eid=eid)
    origin_a.routes["/noval.json"] = lambda h: _send_bytes(
        h, 200, json.dumps(ev).encode("utf-8"), "application/vnd.openajang+json"
    )
    assert _run_cli(state, "import", f"{origin_a.base_url}/noval.json")["validators"] == {}
    origin_a.routes["/noval.json"] = lambda h: (h.send_response(304), h.end_headers())
    r304 = _run_cli(state, "refresh", eid)
    assert r304["outcome"] == "retained-on-error"
    assert r304["stale"] is True

    # Wire byte cap without Content-Length (chunked / raw stream) hits size-limit.
    origin_a.routes["/big"] = lambda h: _send_bytes(
        h, 200, b'{"x":"' + b"A" * 5000 + b'"}', "application/vnd.openajang+json"
    )
    rbig = _run_cli(state, "import", f"{origin_a.base_url}/big", max_bytes=1024)
    assert rbig["ok"] is False
    assert rbig["errorCode"] == "size-limit"

