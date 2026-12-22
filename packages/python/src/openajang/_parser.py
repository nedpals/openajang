"""Strict JSON parser, temporal parsing, and format validators for OpenAjang."""

from __future__ import annotations

import datetime as dt
import ipaddress
import json
import math
import re
import unicodedata
from decimal import Decimal, localcontext
from typing import Any
from urllib.parse import unquote, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from langcodes.tag_parser import parse_tag
from rfc3986_validator import validate_rfc3986

from .types import OpenAjangValidationError

MEDIA_TYPE = "application/vnd.openajang+json"

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
STAMP_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$")
URI_ASCII_RE = re.compile(r"^[\x21-\x7e]+$")
FORBIDDEN_HOST_CHARS = set("\x00\t\n\r #/:<>?@[\\]^|%")

_EMAIL_ATEXT_RE = re.compile(r"^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$")
_EMAIL_DOMAIN_LABEL_RE = re.compile(r"^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$")
_IPV4_LIKE_LABEL_RE = re.compile(r"^(?:0[xX][0-9a-fA-F]+|[0-9]+)$")


def is_full_date(value: str) -> bool:
    """Return True if *value* is a strict full calendar date (YYYY-MM-DD)."""
    if not isinstance(value, str) or not DATE_RE.fullmatch(value):
        return False
    try:
        dt.date.fromisoformat(value)
        return True
    except ValueError:
        return False


def parse_date(value: str) -> dt.date:
    """Parse a strict full calendar date (YYYY-MM-DD)."""
    if not is_full_date(value):
        raise OpenAjangValidationError("Expected full-date")
    return dt.date.fromisoformat(value)


def parse_stamp(value: str) -> Decimal:
    """Parse an RFC 3339 date-time with a known offset and up to 6 fractional digits.

    Returns exact epoch seconds as a ``Decimal`` with microsecond precision.
    Rejects leap seconds (:60), unknown offset (-00:00), and invalid offsets.
    """
    if not isinstance(value, str):
        raise OpenAjangValidationError("Expected known-offset date-time")
    match = STAMP_RE.fullmatch(value)
    if not match or match[3] == "-00:00":
        raise OpenAjangValidationError("Expected known-offset date-time")
    offset_str = match[3]
    if offset_str != "Z":
        off_h = int(offset_str[1:3])
        off_m = int(offset_str[4:])
        if off_h > 23 or off_m > 59:
            raise OpenAjangValidationError("Invalid offset")
    try:
        base = dt.datetime.fromisoformat(match[1] + ("+00:00" if offset_str == "Z" else offset_str))
    except ValueError as exc:
        raise OpenAjangValidationError("Invalid date-time instant") from exc

    offset = base.utcoffset() or dt.timedelta(0)
    delta = base.replace(tzinfo=None) - dt.datetime(1970, 1, 1)
    epoch = delta.days * 86400 + delta.seconds - int(offset.total_seconds())
    frac = (match[2] or "")[1:]
    if not frac:
        return Decimal(epoch)
    with localcontext() as ctx:
        ctx.prec = max(28, len(str(abs(epoch))) + len(frac) + 4)
        return Decimal(epoch) + Decimal("0." + frac)


def compare_stamps(a: str, b: str) -> int:
    """Compare two RFC 3339 date-time strings (-1, 0, or 1)."""
    sa = parse_stamp(a)
    sb = parse_stamp(b)
    if sa < sb:
        return -1
    if sa > sb:
        return 1
    return 0


def check_unicode_surrogates(value: Any, path: str = "") -> None:
    """Recursively reject unpaired Unicode surrogate code points."""
    if isinstance(value, str):
        if any(0xD800 <= ord(ch) <= 0xDFFF for ch in value):
            raise OpenAjangValidationError(f"Unpaired Unicode surrogate at {path or 'root'}")
    elif isinstance(value, list):
        for i, item in enumerate(value):
            check_unicode_surrogates(item, f"{path}[{i}]")
    elif isinstance(value, dict):
        for key, item in value.items():
            check_unicode_surrogates(key, f"{path}.{key}")
            check_unicode_surrogates(item, f"{path}.{key}")


def _unique_object_pairs(items: list[tuple[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in items:
        if key in out:
            raise OpenAjangValidationError(f"Duplicate JSON property: {key}")
        out[key] = value
    return out


def _reject_constant(token: str) -> None:
    raise OpenAjangValidationError(f"Invalid JSON constant {token}")


def _check_finite_number(raw: str) -> None:
    try:
        num = float(raw)
    except (OverflowError, ValueError) as exc:
        raise OpenAjangValidationError(f"JSON number is not finite: {raw}") from exc
    if not math.isfinite(num):
        raise OpenAjangValidationError(f"JSON number is not finite: {raw}")


def _parse_int(raw: str) -> int:
    _check_finite_number(raw)
    return int(raw)


def _parse_float(raw: str) -> float:
    _check_finite_number(raw)
    return float(raw)


def parse_json_strict(text: str) -> Any:
    """Parse JSON strictly, rejecting duplicate keys, NaN/Infinity, overflow, and surrogates."""
    if not isinstance(text, str):
        raise OpenAjangValidationError("JSON input must be a string")
    try:
        result = json.loads(
            text,
            object_pairs_hook=_unique_object_pairs,
            parse_constant=_reject_constant,
            parse_int=_parse_int,
            parse_float=_parse_float,
        )
    except OpenAjangValidationError:
        raise
    except (json.JSONDecodeError, ValueError, TypeError, RecursionError) as exc:
        raise OpenAjangValidationError(str(exc)) from exc
    check_unicode_surrogates(result)
    return result


def is_valid_uri(value: str) -> bool:
    """Validate RFC 3986 absolute URI syntax (ASCII visible characters only)."""
    if not isinstance(value, str) or not URI_ASCII_RE.fullmatch(value):
        return False
    return validate_rfc3986(value, rule="URI") is not None


def _parse_whatwg_ipv4_number(part: str) -> int | None:
    if not part:
        return None
    base = 10
    digits = part
    if len(digits) >= 2 and digits[0] == "0" and digits[1] in ("x", "X"):
        base = 16
        digits = digits[2:]
        if not digits:
            return 0
    elif len(digits) >= 2 and digits[0] == "0":
        base = 8
        digits = digits[1:]
    try:
        return int(digits, base)
    except ValueError:
        return None


def _ends_in_number(hostname: str) -> bool:
    parts = hostname.split(".")
    if parts and parts[-1] == "":
        if len(parts) == 1:
            return False
        parts.pop()
    last = parts[-1]
    if last and last.isascii() and last.isdigit():
        return True
    return bool(re.fullmatch(r"0[xX][0-9a-fA-F]*", last))


def _is_valid_whatwg_ipv4(hostname: str) -> bool:
    parts = hostname.split(".")
    if parts and parts[-1] == "":
        if len(parts) > 1:
            parts.pop()
        else:
            return False
    if len(parts) > 4:
        return False
    numbers: list[int] = []
    for part in parts:
        num = _parse_whatwg_ipv4_number(part)
        if num is None:
            return False
        numbers.append(num)
    if any(num > 255 for num in numbers[:-1]):
        return False
    if numbers[-1] >= 256 ** (5 - len(numbers)):
        return False
    return True


def is_valid_url(value: str) -> bool:
    """Validate HTTP or HTTPS URL per OpenAjang rules."""
    if not isinstance(value, str) or not is_valid_uri(value) or "\\" in value:
        return False
    match = re.match(r"^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#]*)", value)
    if not match or match[1].lower() not in ("http", "https"):
        return False
    authority = match[2]
    if not authority or "@" in authority:
        return False
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
            return False
        if parsed.username is not None or parsed.password is not None:
            return False
        port = parsed.port
        if port is not None and not (0 < port < 65536):
            return False
        if authority.startswith("["):
            if not _is_valid_ip_address(parsed.hostname, ipv6=True):
                return False
        else:
            hostname = unquote(parsed.hostname, errors="strict")
            if any(
                ch.isspace()
                or ord(ch) < 0x20
                or 0x7F <= ord(ch) <= 0x9F
                or ch in FORBIDDEN_HOST_CHARS
                for ch in hostname
            ):
                return False
            if _ends_in_number(hostname) and not _is_valid_whatwg_ipv4(hostname):
                return False
        return True
    except (ValueError, UnicodeError):
        return False


def is_valid_language_tag(value: str) -> bool:
    """Validate BCP 47 language tag syntax."""
    if not isinstance(value, str) or not value or not re.fullmatch(r"[A-Za-z0-9-]+", value):
        return False
    try:
        parse_tag(value)
        return True
    except (ValueError, TypeError):
        return False


def is_valid_time_zone(value: str) -> bool:
    """Validate an IANA Time Zone Database identifier."""
    if not isinstance(value, str) or not value.strip() or value[0] in "+-":
        return False
    try:
        ZoneInfo(value)
        return True
    except (ZoneInfoNotFoundError, ValueError):
        return False


def _strip_email_comments(value: str) -> str | None:
    out: list[str] = []
    in_quotes = False
    depth = 0
    i = 0
    length = len(value)
    while i < length:
        ch = value[i]
        if in_quotes:
            out.append(ch)
            if ch == "\\" and i + 1 < length:
                i += 1
                out.append(value[i])
            elif ch == '"':
                in_quotes = False
        elif ch == '"':
            in_quotes = True
            out.append(ch)
        elif ch == "(":
            depth += 1
        elif ch == ")":
            if depth == 0:
                return None
            depth -= 1
        elif depth == 0:
            out.append(ch)
        i += 1
    if depth != 0 or in_quotes:
        return None
    return "".join(out)


def _split_email_local_words(local: str) -> list[str] | None:
    words: list[str] = []
    current: list[str] = []
    in_quotes = False
    i = 0
    length = len(local)
    while i < length:
        ch = local[i]
        if in_quotes:
            current.append(ch)
            if ch == "\\" and i + 1 < length:
                i += 1
                current.append(local[i])
            elif ch == '"':
                in_quotes = False
        elif ch == '"':
            in_quotes = True
            current.append(ch)
        elif ch == ".":
            words.append("".join(current))
            current = []
        else:
            current.append(ch)
        i += 1
    if in_quotes:
        return None
    words.append("".join(current))
    return words


def _is_valid_quoted_local_part(word: str) -> bool:
    if len(word) < 2 or not word.startswith('"') or not word.endswith('"'):
        return False
    i = 1
    end = len(word) - 1
    while i < end:
        code = ord(word[i])
        if code == 0x5C:  # backslash
            if i + 1 >= end:
                return False
            nxt = ord(word[i + 1])
            if nxt < 0x20 or nxt == 0x7F:
                return False
            i += 2
            continue
        if code == 0x22 or code == 0x7F or (code < 0x20 and code != 0x09):
            return False
        i += 1
    return True


def _is_valid_email_local_part(local: str) -> bool:
    words = _split_email_local_words(local)
    if not words or any(len(word) == 0 for word in words):
        return False
    return all(
        _is_valid_quoted_local_part(word) if word.startswith('"') else bool(_EMAIL_ATEXT_RE.fullmatch(word))
        for word in words
    )


def _is_valid_ip_address(value: str, *, ipv6: bool) -> bool:
    if ipv6 and "%" in value:
        return False
    try:
        ipaddress.IPv6Address(value) if ipv6 else ipaddress.IPv4Address(value)
        return True
    except ValueError:
        return False


def _is_allowed_domain_char(ch: str) -> bool:
    if ch in "._-":
        return True
    cat = unicodedata.category(ch)
    return cat[0] in ("L", "N", "M")


def _encode_domain_ascii(domain: str) -> str | None:
    if not domain:
        return None
    has_trailing_dot = domain.endswith(".")
    trimmed = domain[:-1] if has_trailing_dot else domain
    if not trimmed:
        return None
    labels = trimmed.split(".")
    encoded_labels: list[str] = []
    for label in labels:
        if not label:
            return None
        if label.isascii():
            encoded_labels.append(label.lower())
        else:
            try:
                encoded = label.encode("idna").decode("ascii").lower()
            except UnicodeError:
                return None
            encoded_labels.append(encoded)
    ascii_domain = ".".join(encoded_labels)
    if not ascii_domain or len(ascii_domain) > 253:
        return None
    return ascii_domain


def _is_valid_email_domain(domain: str) -> bool:
    if domain.startswith("[") and domain.endswith("]"):
        literal = domain[1:-1]
        if literal.startswith("IPv6:"):
            return _is_valid_ip_address(literal[5:], ipv6=True)
        return _is_valid_ip_address(literal, ipv6=False)

    if any(not _is_allowed_domain_char(ch) for ch in domain):
        return False

    ascii_domain = _encode_domain_ascii(domain)
    if ascii_domain is None:
        return False

    if _is_valid_ip_address(ascii_domain, ipv6=False) or _is_valid_ip_address(ascii_domain, ipv6=True):
        return False

    labels = ascii_domain.split(".")
    # Reject bare decimal/octal/hex IPv4-like hostnames (e.g. 1.2.3.4, 0x7f.1).
    if all(_IPV4_LIKE_LABEL_RE.fullmatch(label) for label in labels):
        return False

    return all(
        0 < len(label) <= 63 and bool(_EMAIL_DOMAIN_LABEL_RE.fullmatch(label))
        for label in labels
    )


def is_valid_email(value: str) -> bool:
    """Validate public email address syntax with parity to ``@openajang/core``.

    Supports RFC 5322 quoted local parts, comments outside quoted strings,
    IDN/punycoded domains, single-label domains, and bracketed address literals.
    Rejects control characters, line breaks, and bare IP/numeric-IP domains.
    """
    if not isinstance(value, str) or len(value) > 254 or "\r" in value or "\n" in value:
        return False

    cleaned = _strip_email_comments(value)
    if cleaned is None:
        return False

    at = -1
    in_quotes = False
    i = 0
    length = len(cleaned)
    while i < length:
        ch = cleaned[i]
        if in_quotes and ch == "\\":
            i += 2
            continue
        if ch == '"':
            in_quotes = not in_quotes
        elif ch == "@" and not in_quotes:
            at = i
        i += 1

    if in_quotes or at <= 0 or at == len(cleaned) - 1:
        return False

    local = cleaned[:at]
    domain = cleaned[at + 1 :]
    if len(local) > 64:
        return False
    return _is_valid_email_local_part(local) and _is_valid_email_domain(domain)
