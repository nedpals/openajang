"""Hardened stdlib HTTP(S) client for OpenAjang interoperability testing.

Enforces raw URL/redirect validation, DNS + peer IP SSRF checks, direct-to-IP
connections preserving Host and TLS SNI, HTTPS-to-HTTP downgrade blocking,
redirect limits, end-to-end deadlines, streaming wire and decompressed byte
caps, hop-0 conditional headers, strict ETag validation, and zero cookie state.
"""

from __future__ import annotations

import http.client
import ipaddress
import re
import socket
import ssl
import time
import zlib
from dataclasses import dataclass, field
from typing import Mapping
from urllib.parse import urljoin, urlsplit

from openajang._parser import is_valid_url
from openajang.discovery import normalize_discovery_url

_ALLOWED_REF_RE = re.compile(
    r"^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$"
)
_AUTHORITY_RE = re.compile(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:)?//([^/?#]*)")
_SCHEME_RE = re.compile(r"^([A-Za-z][A-Za-z0-9+.-]*):")
_HTTP_ABS_AUTHORITY_RE = re.compile(r"^https?://[^/?#]", re.IGNORECASE)
_ETAG_RE = re.compile(r'^(?:W/)?"[\x21\x23-\x7E\x80-\xFF]*"$')
_REDIRECT_STATUSES = frozenset((301, 302, 303, 307, 308))
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_MAX_CHUNK_BYTES = 16384


class FetchError(Exception):
    """Structured fetch failure carrying a canonical ADAPTER-PROTOCOL error code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True, slots=True)
class FetchResult:
    """Completed HTTP response with validated validators and redirect history."""

    status: int
    url: str
    headers: dict[str, str]
    body: bytes
    content_type: str | None
    validators: dict[str, str] = field(default_factory=dict)
    redirect_history: list[str] = field(default_factory=list)


def is_valid_etag(value: str | None) -> bool:
    """Return True if *value* is a syntactically valid strong or weak HTTP ETag."""
    if not isinstance(value, str):
        return False
    return bool(_ETAG_RE.fullmatch(value))


def extract_validators(headers: Mapping[str, str]) -> dict[str, str]:
    """Extract syntactically valid ETag and Last-Modified validators."""
    out: dict[str, str] = {}
    etag_raw = headers.get("etag")
    if etag_raw is not None:
        etag = etag_raw.strip()
        if is_valid_etag(etag):
            out["etag"] = etag
    last_mod_raw = headers.get("last-modified")
    if last_mod_raw is not None:
        last_mod = last_mod_raw.strip()
        if last_mod and not any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in last_mod):
            out["lastModified"] = last_mod
    return out


def validate_raw_reference(raw: str, *, allow_relative: bool = False) -> None:
    """Validate a raw URL or reference before normalization (never echoes raw URL)."""
    if not isinstance(raw, str) or not raw:
        raise FetchError("invalid-url", "URL must be a non-empty string")
    if any(ord(ch) <= 0x20 or ord(ch) == 0x7F for ch in raw):
        raise FetchError("invalid-url", "URL contains forbidden whitespace or control characters")
    if raw.startswith("///"):
        raise FetchError("invalid-url", "Extra-slash network-path URL is forbidden")
    if "\\" in raw:
        raise FetchError("invalid-url", "URL contains forbidden backslash")

    authority = _AUTHORITY_RE.match(raw)
    if authority and "@" in authority.group(1):
        raise FetchError("credentials-forbidden", "URL credentials are forbidden")

    if not _ALLOWED_REF_RE.fullmatch(raw):
        raise FetchError("invalid-url", "URL contains invalid characters or malformed percent escapes")

    rest_start = authority.end() if authority else 0
    if "[" in raw[rest_start:] or "]" in raw[rest_start:]:
        raise FetchError("invalid-url", "URL contains brackets outside authority")

    scheme_match = _SCHEME_RE.match(raw)
    if scheme_match:
        scheme = scheme_match.group(1).lower()
        if scheme not in ("http", "https"):
            raise FetchError("invalid-url", f"Forbidden URL scheme: {scheme}")
        if not _HTTP_ABS_AUTHORITY_RE.match(raw):
            raise FetchError("invalid-url", "HTTP(S) URL must include a host authority")
    elif not allow_relative:
        raise FetchError("invalid-url", "URL must use http or https scheme")
    elif raw.startswith("//") and not re.match(r"^//[^/?#]", raw):
        raise FetchError("invalid-url", "Network-path reference must include a host authority")


def validate_and_normalize_url(raw: str) -> str:
    """Validate a raw absolute HTTP(S) URL and return its normalized form."""
    validate_raw_reference(raw, allow_relative=False)
    if not is_valid_url(raw):
        raise FetchError("invalid-url", "Invalid HTTP(S) URL syntax")
    try:
        return normalize_discovery_url(raw)
    except Exception as exc:
        msg = str(exc).lower()
        if "credential" in msg:
            raise FetchError("credentials-forbidden", "URL credentials are forbidden") from exc
        raise FetchError("invalid-url", "Invalid HTTP(S) URL") from exc


def resolve_and_validate_reference(raw_ref: str, base_url: str) -> str:
    """Validate a raw reference (e.g. redirect Location or Atom link href) and resolve it."""
    validate_raw_reference(raw_ref, allow_relative=True)
    resolved = urljoin(base_url, raw_ref)
    return validate_and_normalize_url(resolved)


def origin_of(url: str) -> str:
    """Return normalized ``scheme://host[:non-default-port]`` origin string."""
    parsed = urlsplit(url)
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if ":" in host:
        host = f"[{host}]"
    port = parsed.port
    if port and not ((scheme == "https" and port == 443) or (scheme == "http" and port == 80)):
        return f"{scheme}://{host}:{port}"
    return f"{scheme}://{host}"


def _host_header(parsed_host: str, scheme: str, port: int | None) -> str:
    host = parsed_host.lower()
    if ":" in host:
        host = f"[{host}]"
    default_port = 443 if scheme == "https" else 80
    if port is not None and port != default_port:
        return f"{host}:{port}"
    return host


def is_non_public_ip(ip_str: str) -> bool:
    """Return True if *ip_str* falls in any non-public / SSRF-restricted address range."""
    if "%" in ip_str:
        return True
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return True

    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            return is_non_public_ip(str(addr.ipv4_mapped))
        if addr.sixtofour is not None and is_non_public_ip(str(addr.sixtofour)):
            return True
        if addr.teredo is not None:
            server, client = addr.teredo
            if is_non_public_ip(str(server)) or is_non_public_ip(str(client)):
                return True
    elif addr in _CGNAT_NET:
        return True

    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_unspecified
        or addr.is_reserved
        or not addr.is_global
    )


def _remaining_timeout(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise FetchError("timeout", "Request deadline exceeded")
    return remaining


class _BoundHTTPConnection(http.client.HTTPConnection):
    """HTTPConnection bound directly to a pre-validated, already-connected socket."""

    def __init__(self, sock: socket.socket, host: str, port: int, timeout: float) -> None:
        super().__init__(host, port, timeout=timeout)
        self.sock = sock

    def connect(self) -> None:  # pragma: no cover - socket is pre-connected
        return


def _resolve_and_validate_addrs(
    hostname: str,
    port: int,
    *,
    allow_private_ips: bool,
) -> list[tuple[int, int, int, str, tuple]]:
    try:
        infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise FetchError("network-error", f"DNS resolution failed: {exc}") from exc
    except OSError as exc:
        raise FetchError("network-error", f"Address lookup failed: {exc}") from exc

    if not infos:
        raise FetchError("network-error", "DNS resolution returned no addresses")

    if not allow_private_ips:
        for info in infos:
            ip_str = str(info[4][0])
            if is_non_public_ip(ip_str):
                raise FetchError("ssrf-blocked", "Target resolves to a non-public IP address")
    return infos


def _open_validated_socket(
    hostname: str,
    port: int,
    scheme: str,
    *,
    allow_private_ips: bool,
    deadline: float,
) -> socket.socket:
    infos = _resolve_and_validate_addrs(hostname, port, allow_private_ips=allow_private_ips)
    last_exc: OSError | None = None

    for family, socktype, proto, _canonname, sockaddr in infos:
        remaining = _remaining_timeout(deadline)
        raw_sock: socket.socket | None = None
        try:
            raw_sock = socket.socket(family, socktype, proto)
            raw_sock.settimeout(remaining)
            raw_sock.connect(sockaddr)
            peer_ip = str(raw_sock.getpeername()[0])
            if not allow_private_ips and is_non_public_ip(peer_ip):
                raw_sock.close()
                raise FetchError("ssrf-blocked", "Connected peer IP is non-public")

            if scheme == "https":
                remaining = _remaining_timeout(deadline)
                raw_sock.settimeout(remaining)
                ctx = ssl.create_default_context()
                return ctx.wrap_socket(raw_sock, server_hostname=hostname)
            return raw_sock
        except FetchError:
            raise
        except (TimeoutError, socket.timeout) as exc:
            if raw_sock is not None:
                raw_sock.close()
            raise FetchError("timeout", "Connection timed out") from exc
        except ssl.SSLError as exc:
            if raw_sock is not None:
                raw_sock.close()
            raise FetchError("network-error", f"TLS handshake failed: {exc}") from exc
        except OSError as exc:
            if raw_sock is not None:
                raw_sock.close()
            last_exc = exc

    raise FetchError("network-error", f"Connection failed: {last_exc}")


class _BoundedDecompressor:
    """Streaming decompressor enforcing a strict output byte cap per chunk."""

    def __init__(self, encoding: str, max_bytes: int) -> None:
        self.encoding = encoding
        self.max_bytes = max_bytes
        self.output_bytes = 0
        self._zlib_mode: str | None = None
        self._obj: zlib._Decompress | None = None
        self._raw_fallback_buf = bytearray()
        if encoding in ("gzip", "x-gzip"):
            self._obj = zlib.decompressobj(16 + zlib.MAX_WBITS)
        elif encoding == "deflate":
            self._zlib_mode = "zlib"
            self._obj = zlib.decompressobj(zlib.MAX_WBITS)
        else:
            raise FetchError("network-error", f"Unsupported Content-Encoding: {encoding}")

    def _account(self, piece: bytes, out: list[bytes]) -> None:
        self.output_bytes += len(piece)
        if self.output_bytes > self.max_bytes:
            raise FetchError("size-limit", f"Decompressed response exceeds {self.max_bytes} bytes")
        if piece:
            out.append(piece)

    def feed(self, data: bytes, out: list[bytes]) -> None:
        if not data:
            return
        if self._zlib_mode == "zlib" and self.output_bytes == 0 and len(self._raw_fallback_buf) < 4096:
            self._raw_fallback_buf.extend(data)

        pending = data
        while pending:
            assert self._obj is not None
            remaining = self.max_bytes - self.output_bytes
            try:
                piece = self._obj.decompress(pending, remaining + 1)
            except zlib.error as exc:
                if self._zlib_mode == "zlib" and self.output_bytes == 0:
                    # Retry as raw deflate (RFC 1951) per common HTTP server behavior.
                    self._zlib_mode = "raw"
                    self._obj = zlib.decompressobj(-zlib.MAX_WBITS)
                    pending = bytes(self._raw_fallback_buf)
                    self._raw_fallback_buf.clear()
                    continue
                raise FetchError("network-error", f"Failed to decompress response: {exc}") from exc

            self._account(piece, out)
            if self._obj.unconsumed_tail:
                pending = self._obj.unconsumed_tail
            elif self._obj.eof and self._obj.unused_data and self.encoding in ("gzip", "x-gzip"):
                pending = self._obj.unused_data
                self._obj = zlib.decompressobj(16 + zlib.MAX_WBITS)
            else:
                pending = b""

    def finish(self, out: list[bytes]) -> None:
        if self._obj is None:
            return
        try:
            piece = self._obj.flush()
        except zlib.error as exc:
            raise FetchError("network-error", f"Failed to finalize decompression: {exc}") from exc
        self._account(piece, out)


def _read_bounded_body(
    resp: http.client.HTTPResponse,
    sock: socket.socket,
    *,
    max_bytes: int,
    deadline: float,
    content_encoding: str | None,
) -> bytes:
    if resp.status in (204, 304) or (100 <= resp.status < 200):
        return b""

    content_length_raw = resp.getheader("Content-Length")
    if content_length_raw is not None:
        try:
            content_length = int(content_length_raw.strip())
        except ValueError:
            content_length = -1
        if content_length > max_bytes:
            raise FetchError("size-limit", f"Response Content-Length exceeds {max_bytes} bytes")

    encodings: list[str] = []
    if content_encoding:
        for item in content_encoding.split(","):
            enc = item.strip().lower()
            if enc and enc != "identity":
                encodings.append(enc)

    decompressors = [_BoundedDecompressor(enc, max_bytes) for enc in reversed(encodings)]

    wire_bytes = 0
    raw_chunks: list[bytes] = []
    decomp_chunks: list[bytes] = []

    while True:
        if resp.isclosed():
            break
        remaining = _remaining_timeout(deadline)
        if sock.fileno() != -1:
            sock.settimeout(remaining)
        try:
            chunk = resp.read(_MAX_CHUNK_BYTES)
        except (TimeoutError, socket.timeout) as exc:
            raise FetchError("timeout", "Response body read timed out") from exc
        except (http.client.HTTPException, OSError) as exc:
            raise FetchError("network-error", f"Response body read failed: {exc}") from exc

        if not chunk:
            break

        wire_bytes += len(chunk)
        if wire_bytes > max_bytes:
            raise FetchError("size-limit", f"Wire response exceeds {max_bytes} bytes")

        if not decompressors:
            raw_chunks.append(chunk)
            continue

        stage = [chunk]
        for decomp in decompressors:
            next_stage: list[bytes] = []
            for item in stage:
                decomp.feed(item, next_stage)
            stage = next_stage
        decomp_chunks.extend(stage)

    if not decompressors:
        return b"".join(raw_chunks)

    stage = decomp_chunks
    for idx, decomp in enumerate(decompressors):
        flushed: list[bytes] = []
        decomp.finish(flushed)
        if flushed:
            for downstream in decompressors[idx + 1 :]:
                next_flushed: list[bytes] = []
                for item in flushed:
                    downstream.feed(item, next_flushed)
                flushed = next_flushed
            stage.extend(flushed)
    return b"".join(stage)


def _flatten_headers(resp: http.client.HTTPResponse) -> dict[str, str]:
    headers: dict[str, str] = {}
    for key, value in resp.getheaders():
        low = key.lower()
        if low == "set-cookie":
            continue
        if low in headers:
            if low in ("location", "etag", "last-modified", "content-type"):
                # Keep the first value for single-valued critical headers.
                continue
            headers[low] = f"{headers[low]}, {value}"
        else:
            headers[low] = value
    return headers


def fetch(
    url: str,
    *,
    allow_private_ips: bool = False,
    timeout_ms: int = 10000,
    max_bytes: int = 1048576,
    max_redirects: int = 5,
    accept: str | None = None,
    if_none_match: str | None = None,
    if_modified_since: str | None = None,
) -> FetchResult:
    """Fetch an HTTP(S) URL with full SSRF, redirect, deadline, and size hardening."""
    current_url = validate_and_normalize_url(url)
    deadline = time.monotonic() + (max(1, timeout_ms) / 1000.0)
    redirect_history: list[str] = []

    hop = 0
    while True:
        _remaining_timeout(deadline)
        parsed = urlsplit(current_url)
        scheme = parsed.scheme.lower()
        hostname = parsed.hostname
        if not hostname:
            raise FetchError("invalid-url", "Missing hostname in URL")
        port = parsed.port if parsed.port is not None else (443 if scheme == "https" else 80)

        sock = _open_validated_socket(
            hostname,
            port,
            scheme,
            allow_private_ips=allow_private_ips,
            deadline=deadline,
        )
        conn = _BoundHTTPConnection(sock, hostname, port, _remaining_timeout(deadline))
        try:
            target = parsed.path or "/"
            if parsed.query:
                target = f"{target}?{parsed.query}"

            sock.settimeout(_remaining_timeout(deadline))
            conn.putrequest("GET", target, skip_host=True, skip_accept_encoding=True)
            conn.putheader("Host", _host_header(hostname, scheme, parsed.port))
            conn.putheader("Accept-Encoding", "gzip, deflate")
            conn.putheader("Connection", "close")
            conn.putheader("User-Agent", "openajang-python-interop/0.1")
            if accept:
                conn.putheader("Accept", accept)
            # Conditional headers are sent on hop 0 ONLY (stripped on redirects).
            if hop == 0:
                if if_none_match and is_valid_etag(if_none_match.strip()):
                    conn.putheader("If-None-Match", if_none_match.strip())
                if if_modified_since:
                    ims = if_modified_since.strip()
                    if ims and not any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in ims):
                        conn.putheader("If-Modified-Since", ims)
            conn.endheaders()

            sock.settimeout(_remaining_timeout(deadline))
            resp = conn.getresponse()
            headers = _flatten_headers(resp)
            location = headers.get("location")

            if resp.status in _REDIRECT_STATUSES and location is not None:
                if hop >= max_redirects:
                    raise FetchError("redirect-limit", f"Exceeded maximum redirects ({max_redirects})")
                next_url = resolve_and_validate_reference(location, current_url)
                next_scheme = urlsplit(next_url).scheme.lower()
                if scheme == "https" and next_scheme == "http":
                    raise FetchError("downgrade-blocked", "HTTPS-to-HTTP redirect downgrade is blocked")
                redirect_history.append(current_url)
                current_url = next_url
                hop += 1
                continue

            body = _read_bounded_body(
                resp,
                sock,
                max_bytes=max_bytes,
                deadline=deadline,
                content_encoding=headers.get("content-encoding"),
            )
            return FetchResult(
                status=resp.status,
                url=current_url,
                headers=headers,
                body=body,
                content_type=headers.get("content-type"),
                validators=extract_validators(headers),
                redirect_history=redirect_history,
            )
        except FetchError:
            raise
        except (TimeoutError, socket.timeout) as exc:
            raise FetchError("timeout", "Request timed out") from exc
        except (http.client.HTTPException, OSError, ssl.SSLError) as exc:
            raise FetchError("network-error", f"HTTP request failed: {exc}") from exc
        finally:
            try:
                conn.close()
            except OSError:
                pass
