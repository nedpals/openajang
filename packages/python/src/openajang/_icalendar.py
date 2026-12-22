"""RFC 5545 single-event iCalendar conversion adapter for OpenAjang events."""

from __future__ import annotations

import datetime as dt
import re
from typing import Any, Mapping

from ._parser import STAMP_RE, is_full_date, parse_stamp
from ._registration import event_id
from ._validator import validate
from .types import ConversionResult

PRODID = "-//OpenAjang//iCalendar export 0.1//EN"
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_LINE_BREAK_RE = re.compile(r"\r\n|\r")
_NON_ZERO_RE = re.compile(r"[1-9]")


def _escape_text(value: str) -> str:
    return (
        _LINE_BREAK_RE.sub("\n", value)
        .replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\n", "\\n")
    )


def _fold(line: str) -> str:
    """Fold a content line to at most 75 UTF-8 octets per physical line.

    Never splits a multi-byte UTF-8 sequence; continuation lines begin with a single space.
    """
    if len(line.encode("utf-8")) <= 75:
        return line
    lines: list[str] = []
    current = ""
    size = 0
    for ch in line:
        octet_len = len(ch.encode("utf-8"))
        if size + octet_len > 75:
            lines.append(current)
            current = " "
            size = 1
        current += ch
        size += octet_len
    lines.append(current)
    return "\r\n".join(lines)


def _format_utc(epoch_seconds: int) -> str:
    instant = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc) + dt.timedelta(seconds=epoch_seconds)
    return (
        f"{instant.year:04d}{instant.month:02d}{instant.day:02d}"
        f"T{instant.hour:02d}{instant.minute:02d}{instant.second:02d}Z"
    )


def _stamp_parts(value: str) -> tuple[int, str]:
    """Return ``(whole_epoch_seconds, fractional_with_dot)`` for a validated timestamp."""
    parse_stamp(value)
    match = STAMP_RE.fullmatch(value)
    if match is None:
        raise ValueError("Expected known-offset date-time")
    offset = "+00:00" if match[3] == "Z" else match[3]
    base = dt.datetime.fromisoformat(match[1] + offset)
    utcoff = base.utcoffset() or dt.timedelta(0)
    delta = base.replace(tzinfo=None) - dt.datetime(1970, 1, 1)
    epoch_seconds = delta.days * 86400 + delta.seconds - int(utcoff.total_seconds())
    return epoch_seconds, match[2] or ""


def _has_subsecond(fractional: str) -> bool:
    return bool(_NON_ZERO_RE.search(fractional))


def _decline(reason: str) -> ConversionResult[str]:
    return ConversionResult(result=None, diagnostics=(f"Declined: {reason}",))


def to_icalendar(
    event: Mapping[str, Any] | Any,
    *,
    sequence: int | None = None,
) -> ConversionResult[str]:
    """Convert an OpenAjang event to a single-event RFC 5545 iCalendar document.

    Declines when exact instants cannot be preserved: date-only starts or ends,
    postponed events, unknown ends, zero-length events, and instants with
    sub-second precision.
    """
    d = validate(event)

    if sequence is not None and (isinstance(sequence, bool) or not isinstance(sequence, int) or sequence < 0):
        raise ValueError("sequence must be a non-negative integer")

    if is_full_date(d["starts_at"]) or ("ends_at" in d and is_full_date(d["ends_at"])):
        return _decline("clock times unpublished; no invented midnight or all-day event")
    if d["status"] == "postponed":
        return _decline("postponed start is not active confirmed attendance")
    if "ends_at" not in d:
        return _decline("unknown end cannot be preserved; no zero-duration or invented end")

    start_sec, start_frac = _stamp_parts(d["starts_at"])
    end_sec, end_frac = _stamp_parts(d["ends_at"])
    if _has_subsecond(start_frac) or _has_subsecond(end_frac):
        return _decline("iCalendar DATE-TIME has no sub-second precision; start/end not truncated")
    if end_sec <= start_sec:
        return _decline("iCalendar requires DTEND later than DTSTART")

    diagnostics: list[str] = []
    updated_sec, updated_frac = _stamp_parts(d["updated_at"])
    if _has_subsecond(updated_frac):
        diagnostics.append("updated_at sub-second precision truncated in DTSTAMP and LAST-MODIFIED")
    stamp = _format_utc(updated_sec)

    desc_parts: list[str] = [d.get("description", d.get("summary", ""))]
    notes: list[str] = []
    stripped_controls = False

    def text(value: str) -> str:
        nonlocal stripped_controls
        if _CONTROL_CHARS_RE.search(value):
            stripped_controls = True
        return _escape_text(_CONTROL_CHARS_RE.sub("", value))

    desc_parts.append("Organizer: " + d["organizer"]["name"])
    if d.get("co_organizers"):
        desc_parts.append("Co-organizers: " + ", ".join(p["name"] for p in d["co_organizers"]))
    if "status_note" in d:
        desc_parts.append(d["status_note"])
    if d["status"] in ("rescheduled", "completed"):
        desc_parts.append("OpenAjang status: " + d["status"])
        diagnostics.append(f"{d['status']} mapped to STATUS:CONFIRMED; original status preserved descriptively")

    lines: list[str] = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:" + PRODID,
        "CALSCALE:GREGORIAN",
        "BEGIN:VEVENT",
        "UID:" + text(event_id(d)),
        "DTSTAMP:" + stamp,
        "LAST-MODIFIED:" + stamp,
        "DTSTART:" + _format_utc(start_sec),
        "DTEND:" + _format_utc(end_sec),
        "SUMMARY:" + text(d["title"]),
        "STATUS:" + ("CANCELLED" if d["status"] == "cancelled" else "CONFIRMED"),
        "URL:" + d["url"],
    ]
    if sequence is not None:
        lines.append(f"SEQUENCE:{sequence}")
    else:
        diagnostics.append(
            "SEQUENCE omitted: no revision counter supplied; updated_at is not a monotonic revision number"
        )

    if "physical" in d["location"]:
        p = d["location"]["physical"]
        address = p.get("address")
        addr_parts = (
            [address.get(k) for k in ("street", "locality", "region", "postal_code", "country")]
            if isinstance(address, Mapping)
            else []
        )
        loc = ", ".join(part for part in [p.get("name"), *addr_parts] if part)
        if loc:
            lines.append("LOCATION:" + text(loc))
        if "coordinates" in p:
            lines.append(f"GEO:{p['coordinates']['latitude']};{p['coordinates']['longitude']}")
        if "instructions" in p:
            notes.append("Venue instructions: " + p["instructions"])
        if p.get("status", "confirmed") != "confirmed":
            notes.append("Venue status: " + p["status"])
            diagnostics.append("Venue certainty preserved descriptively only")

    if "virtual" in d["location"]:
        v = d["location"]["virtual"]
        label = v.get("platform") or "attendance information"
        status_suffix = f" [{v['status']}]" if v.get("status", "confirmed") != "confirmed" else ""
        if "url" in v:
            notes.append(f"Online ({label}){status_suffix}: {v['url']}")
        else:
            notes.append(f"Online ({label}){status_suffix}: link not published")
        if "instructions" in v:
            notes.append(v["instructions"])
        if v.get("status", "confirmed") != "confirmed":
            diagnostics.append("Virtual venue certainty preserved descriptively only")
        diagnostics.append("Virtual attendance retained descriptively; the page may not be a direct join URL")
    desc_parts.extend(notes)

    if "registration" in d:
        reg = d["registration"]
        active = d["status"] not in ("cancelled", "completed")
        state = reg.get("status", "unknown")
        line = f"Registration: {state}."
        if "instructions" in reg:
            line += " " + reg["instructions"]
        if reg.get("url") and active and state not in ("closed", "not_yet_open"):
            line += " " + reg["url"]
        desc_parts.append(line)
        diagnostics.append("Registration retained descriptively; iCalendar has no registration semantics")

    if d.get("tickets"):
        for t in d["tickets"]:
            line = f"{t['name']}: {t.get('description', '')}".rstrip()
            if "price" in t:
                line += f" Price {t['price']['amount']} {t['price']['currency']}."
            else:
                line += " Price not published."
            line += f" Availability: {t.get('availability', 'unknown')}."
            desc_parts.append(line)
        diagnostics.append(
            "Ticket prices/availability/coverage have no native mapping; descriptive text only; seller omitted"
        )

    desc_parts.append("Source: " + d["url"])
    lines.append("DESCRIPTION:" + text("\n\n".join(filter(None, desc_parts))))

    if d.get("tags"):
        lines.append("CATEGORIES:" + ",".join(text(tag) for tag in d["tags"]))

    lines.extend(["END:VEVENT", "END:VCALENDAR"])

    diagnostics.append(
        "Organizer retained descriptively; no ORGANIZER, ATTENDEE, or METHOD emitted (not an invitation)"
    )
    if "time_zone" in d:
        diagnostics.append("Separate civil time_zone omitted; exact instants exported as UTC")
    for k in ("previous_starts_at", "publisher", "series", "extensions", "image", "same_as", "language"):
        if k in d:
            diagnostics.append(f"{k} not preserved structurally")
    if stripped_controls:
        diagnostics.append("Unsupported control characters removed from text values")

    return ConversionResult(
        result="\r\n".join(_fold(line) for line in lines) + "\r\n",
        diagnostics=tuple(diagnostics),
    )
