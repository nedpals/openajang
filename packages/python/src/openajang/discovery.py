"""Offline HTML link discovery, URL normalization, and refresh decision helpers.

No network fetches are performed. This is not an SSRF-safe production URL resolver.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser
from typing import Any, Mapping
from urllib.parse import urljoin, urlsplit, urlunsplit

import html5lib

from ._parser import MEDIA_TYPE, is_valid_url
from ._registration import event_id
from ._validator import validate
from .types import OpenAjangDiscoveryError, OpenAjangValidationError

_DISCOVERY_REFERENCE_RE = re.compile(
    r"^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$"
)
_DISCOVERY_AUTHORITY_RE = re.compile(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:)?//([^/?#]*)")
_DISCOVERY_SCHEME_RE = re.compile(r"^([A-Za-z][A-Za-z0-9+.-]*):")

__all__ = [
    "normalize_discovery_url",
    "extract_head_links",
    "discover_openajang_url",
    "refresh_decision",
]


class _TemplateStripper(HTMLParser):
    """Removes inert ``<template>`` contents before passing HTML to ``html5lib``.

    ``html5lib`` 1.1 does not implement the HTML5 template insertion mode and moves
    a head template into the body. This tokenizer pass drops template elements and
    their contents while letting ``html5lib`` own HTML5 head/implicit-head parsing.
    """

    CDATA_CONTENT_ELEMENTS = (
        "script",
        "style",
        "title",
        "textarea",
        "noscript",
        "noembed",
        "noframes",
        "iframe",
        "xmp",
    )

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.parts: list[str] = []
        self.template_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        raw = self.get_starttag_text()
        if tag == "template":
            self.template_depth += 1
            return
        if self.template_depth == 0 and raw is not None:
            self.parts.append(raw)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        raw = self.get_starttag_text()
        if tag == "template":
            # HTML5 does not treat a self-closing slash as closing <template>.
            self.template_depth += 1
            return
        if self.template_depth == 0 and raw is not None:
            self.parts.append(raw)

    def handle_endtag(self, tag: str) -> None:
        if tag == "template":
            if self.template_depth > 0:
                self.template_depth -= 1
            return
        if self.template_depth == 0:
            self.parts.append(f"</{tag}>")

    def handle_data(self, data: str) -> None:
        if self.template_depth == 0:
            self.parts.append(data)

    def handle_comment(self, data: str) -> None:
        if self.template_depth == 0:
            self.parts.append(f"<!--{data}-->")

    def handle_decl(self, decl: str) -> None:
        if self.template_depth == 0:
            self.parts.append(f"<!{decl}>")

    def handle_pi(self, data: str) -> None:
        if self.template_depth == 0:
            self.parts.append(f"<?{data}>")

    def handle_entityref(self, name: str) -> None:
        if self.template_depth == 0:
            self.parts.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if self.template_depth == 0:
            self.parts.append(f"&#{name};")

    def unknown_decl(self, data: str) -> None:
        if self.template_depth == 0:
            self.parts.append(f"<![{data}]>")


def _remove_dot_segments(path: str) -> str:
    inp = path
    out = ""
    while inp:
        if inp.startswith("../"):
            inp = inp[3:]
        elif inp.startswith("./"):
            inp = inp[2:]
        elif inp.startswith("/./"):
            inp = inp[2:]
        elif inp == "/.":
            inp = "/"
        elif inp.startswith("/../"):
            inp = inp[3:]
            out = out.rsplit("/", 1)[0]
        elif inp == "/..":
            inp = "/"
            out = out.rsplit("/", 1)[0]
        elif inp in (".", ".."):
            inp = ""
        else:
            cut = inp.find("/", 1 if inp.startswith("/") else 0)
            if cut < 0:
                out += inp
                inp = ""
            else:
                out += inp[:cut]
                inp = inp[cut:]
    return out


def _normalize_dot_escapes(path: str) -> str:
    parts: list[str] = []
    for segment in path.split("/"):
        key = segment.lower()
        if key == "%2e":
            parts.append(".")
        elif key in (".%2e", "%2e.", "%2e%2e"):
            parts.append("..")
        else:
            parts.append(segment)
    return "/".join(parts)


def _discovery_reference_issue(raw: str) -> str | None:
    if not isinstance(raw, str) or not raw:
        return "malformed"
    if raw.startswith("///"):
        return "malformed"
    authority = _DISCOVERY_AUTHORITY_RE.match(raw)
    if authority and "@" in authority.group(1):
        return "credentials"
    if not _DISCOVERY_REFERENCE_RE.fullmatch(raw):
        return "malformed"
    if re.search(r"[\[\]]", raw[authority.end() if authority else 0 :]):
        return "malformed"
    scheme = _DISCOVERY_SCHEME_RE.match(raw)
    if scheme:
        name = scheme.group(1).lower()
        if name not in ("http", "https"):
            return "scheme"
        if not re.match(r"^https?://[^/?#]", raw, re.I):
            return "malformed"
    return None


def _discovery_url_issue(raw: str) -> str | None:
    issue = _discovery_reference_issue(raw)
    if issue:
        return issue
    if not _DISCOVERY_SCHEME_RE.match(raw):
        return "malformed"
    if not is_valid_url(raw):
        return "malformed"
    return None


def _raise_discovery_error(issue: str) -> None:
    # Never echo raw URLs or credentials in error messages.
    if issue == "credentials":
        raise OpenAjangDiscoveryError("Discovery URL credentials are forbidden")
    if issue == "scheme":
        raise OpenAjangDiscoveryError("Invalid discovery URL scheme")
    raise OpenAjangDiscoveryError("Invalid discovery URL")


def _resolve_discovery_reference(href: str, final_url: str) -> str:
    issue = _discovery_reference_issue(href)
    if issue:
        _raise_discovery_error(issue)
    # Resolve strictly against the final HTML URL, ignoring <base>.
    resolved = urljoin(final_url, href)
    resolved_issue = _discovery_url_issue(resolved)
    if resolved_issue:
        _raise_discovery_error(resolved_issue)
    return resolved


def normalize_discovery_url(url: str) -> str:
    """Validate and normalize an HTTP(S) discovery URL.

    Rejects credentials, non-HTTP(S) schemes, and malformed URLs without echoing
    credentials. Normalizes scheme, host, default port, percent-encoded dot
    segments, dot segments, empty path (to ``/``), and strips fragments.
    """
    issue = _discovery_url_issue(url)
    if issue:
        _raise_discovery_error(issue)
    parsed = urlsplit(url)
    if parsed.hostname is None:
        raise OpenAjangDiscoveryError("Invalid discovery URL")
    scheme = parsed.scheme.lower()
    host = parsed.hostname.lower()
    if ":" in host:
        host = f"[{host}]"
    port = parsed.port
    if port and not ((scheme == "https" and port == 443) or (scheme == "http" and port == 80)):
        host = f"{host}:{port}"
    path = _remove_dot_segments(_normalize_dot_escapes(parsed.path)) or "/"
    return urlunsplit((scheme, host, path, parsed.query, ""))


def extract_head_links(html: str) -> list[dict[str, str]]:
    """Parse HTML5 ``<head>`` and return attribute dicts for its ``<link>`` elements.

    Inert ``<template>`` elements are stripped before parsing so head templates
    cannot leak links into the document head.
    """
    stripper = _TemplateStripper()
    stripper.feed(html)
    stripper.close()
    document = html5lib.parse(
        "".join(stripper.parts),
        treebuilder="etree",
        namespaceHTMLElements=False,
        scripting=True,
    )
    head = next((child for child in list(document) if getattr(child, "tag", None) == "head"), None)
    if head is None:
        return []
    return [dict(child.attrib) for child in list(head) if getattr(child, "tag", None) == "link"]


def discover_openajang_url(
    html: str,
    final_url: str,
    *,
    max_bytes: int = 1048576,
) -> str | None:
    """Discover a unique OpenAjang document URL from an HTML page's ``<head>``.

    Enforces ``max_bytes`` on the UTF-8 encoded HTML, ignores ``<base>`` and inert
    ``<template>`` elements, validates raw references and URLs without echoing
    credentials, deduplicates normalized URLs, and raises
    ``OpenAjangDiscoveryError`` when multiple distinct links are present.
    """
    if len(html.encode("utf-8")) > max_bytes:
        raise OpenAjangDiscoveryError(f"HTML discovery input exceeds {max_bytes} byte bound")
    normalize_discovery_url(final_url)

    candidates: set[str] = set()
    for attrs in extract_head_links(html):
        rel = (attrs.get("rel") or "").lower().split()
        media = (attrs.get("type") or "").split(";")[0].strip().lower()
        href = attrs.get("href")
        if "alternate" in rel and media == MEDIA_TYPE and href:
            candidates.add(normalize_discovery_url(_resolve_discovery_reference(href, final_url)))

    if len(candidates) > 1:
        raise OpenAjangDiscoveryError("Ambiguous OpenAjang links")
    return next(iter(candidates), None)


def refresh_decision(
    status_code: int,
    old: Mapping[str, Any],
    new: Mapping[str, Any] | None = None,
    *,
    source_continuity: bool = True,
) -> str:
    """Return the pure cache-refresh decision for an HTTP response status."""
    if status_code == 304:
        return "retain"
    if status_code == 200:
        try:
            validated_new = validate(new)
        except (OpenAjangValidationError, TypeError):
            return "retain-invalid"
        if event_id(old) != event_id(validated_new):
            return "identity-conflict"
        return "replace" if source_continuity else "unverified-source-conflict"
    if status_code == 404:
        return "rediscover-before-removal"
    if status_code == 410:
        return "document-removed-not-cancelled"
    return "retain-and-backoff"
