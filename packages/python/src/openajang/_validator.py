"""Schema and procedural validation for OpenAjang documents."""

from __future__ import annotations

import copy
import datetime as dt
import re
from typing import Any, Iterable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import jsonschema
import pycountry

from ._parser import (
    check_unicode_surrogates,
    compare_stamps,
    is_full_date,
    is_valid_email,
    is_valid_language_tag,
    is_valid_time_zone,
    is_valid_uri,
    is_valid_url,
    parse_date,
    parse_json_strict,
    parse_stamp,
)
from ._schema import EVENT_SCHEMA
from .types import (
    ConsumerValidationResult,
    Diagnostic,
    OpenAjangEvent,
    OpenAjangValidationError,
    ParseMode,
    ValidationResult,
)

STAMP_OFFSET_RE = re.compile(r"(Z|[+-]\d{2}:\d{2})$")
NON_BLANK_RE = re.compile(
    r"[^\u0009-\u000D\u001C-\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]"
)

TOP_LEVEL_OPTIONAL_FIELDS = (
    "$schema",
    "id",
    "summary",
    "description",
    "language",
    "status_note",
    "ends_at",
    "time_zone",
    "co_organizers",
    "publisher",
    "registration",
    "tickets",
    "image",
    "tags",
    "series",
    "same_as",
    "extensions",
)
PARTY_OPTIONAL_FIELDS = ("id", "url", "email", "phone")
ADDRESS_OPTIONAL_FIELDS = ("street", "locality", "region", "postal_code", "country")
VIRTUAL_OPTIONAL_FIELDS = ("status", "url", "platform", "instructions")
REGISTRATION_OPTIONAL_FIELDS = ("url", "status", "opens_at", "closes_at", "instructions")
TICKET_OPTIONAL_FIELDS = ("description", "url", "seller", "price", "availability", "sales_start", "sales_end")
IMAGE_OPTIONAL_FIELDS = ("alt", "width", "height")
SERIES_OPTIONAL_FIELDS = ("title", "url")
PLACEHOLDER_VENUES = frozenset(("tba", "tbd", "to be announced"))

FORMAT_CHECKER = jsonschema.FormatChecker()
for _name, _fn in {
    "oa-url": is_valid_url,
    "oa-uri": is_valid_uri,
    "oa-email": is_valid_email,
    "oa-language": is_valid_language_tag,
    "oa-zone": is_valid_time_zone,
    "oa-country": lambda s: isinstance(s, str) and pycountry.countries.get(alpha_2=s) is not None,
    "oa-currency": lambda s: isinstance(s, str) and pycountry.currencies.get(alpha_3=s) is not None,
    "oa-date": lambda s: bool(parse_date(s)),
    "oa-date-time": lambda s: parse_stamp(s) is not None,
}.items():
    FORMAT_CHECKER.checks(_name, raises=(ValueError, TypeError, OverflowError))(_fn)

jsonschema.Draft202012Validator.check_schema(EVENT_SCHEMA)
_VALIDATOR = jsonschema.Draft202012Validator(EVENT_SCHEMA, format_checker=FORMAT_CHECKER)


def _json_pointer(path: Iterable[Any]) -> str:
    parts = list(path)
    if not parts:
        return ""
    return "/" + "/".join(str(part).replace("~", "~0").replace("/", "~1") for part in parts)


def _is_blank_string(value: Any) -> bool:
    return isinstance(value, str) and not NON_BLANK_RE.search(value)


def _is_empty_optional(value: Any) -> bool:
    return value is None or _is_blank_string(value) or (isinstance(value, list) and len(value) == 0)


def validate(data: Any) -> OpenAjangEvent:
    """Validate an OpenAjang document against the bundled schema and procedural rules.

    Collects all schema and procedural diagnostics before raising
    ``OpenAjangValidationError``.
    """
    if not isinstance(data, dict):
        raise OpenAjangValidationError("Document must be a single JSON object")

    check_unicode_surrogates(data)

    diagnostics: list[Diagnostic] = []
    messages: list[str] = []
    schema_paths: set[str] = set()

    errors = sorted(_VALIDATOR.iter_errors(data), key=lambda e: _json_pointer(e.absolute_path))
    for error in errors:
        path = _json_pointer(error.absolute_path)
        message = error.message
        code = str(error.validator)
        diagnostics.append(Diagnostic(code=code, path=path, message=message))
        messages.append(f"{path or '/'}: {message}")
        schema_paths.add(path)

    def procedural(code: str, path: str, message: str) -> None:
        diagnostics.append(Diagnostic(code=code, path=path, message=message))
        messages.append(message)

    def usable(path: str, value: Any) -> bool:
        return isinstance(value, str) and path not in schema_paths

    starts_at = data.get("starts_at")
    start_usable = usable("/starts_at", starts_at)
    start_is_date = start_usable and is_full_date(starts_at)

    ends_at = data.get("ends_at")
    if start_usable and usable("/ends_at", ends_at):
        end_is_date = is_full_date(ends_at)
        if start_is_date != end_is_date:
            procedural(
                "end-precision-mismatch",
                "/ends_at",
                "/ends_at: mixed start/end date-time precision is invalid",
            )
        elif (ends_at < starts_at) if start_is_date else (compare_stamps(ends_at, starts_at) <= 0):
            procedural("end-before-start", "/ends_at", "Event end does not follow start")

    reg = data.get("registration")
    if (
        isinstance(reg, dict)
        and usable("/registration/opens_at", reg.get("opens_at"))
        and usable("/registration/closes_at", reg.get("closes_at"))
        and compare_stamps(reg["closes_at"], reg["opens_at"]) <= 0
    ):
        procedural(
            "registration-close-before-open",
            "/registration/closes_at",
            "closes_at must follow opens_at",
        )

    previous_starts = data.get("previous_starts_at")
    if start_usable and isinstance(previous_starts, list):
        for i, old in enumerate(previous_starts):
            path = f"/previous_starts_at/{i}"
            if not usable(path, old) or is_full_date(old) != start_is_date:
                continue
            if (old == starts_at) if start_is_date else (compare_stamps(old, starts_at) == 0):
                procedural("history-contains-current-start", path, "History contains current start")

    tickets = data.get("tickets")
    if isinstance(tickets, list):
        ticket_ids: set[str] = set()
        for i, ticket in enumerate(tickets):
            if not isinstance(ticket, dict):
                continue
            sales_start = ticket.get("sales_start")
            sales_end = ticket.get("sales_end")
            if (
                usable(f"/tickets/{i}/sales_start", sales_start)
                and usable(f"/tickets/{i}/sales_end", sales_end)
                and compare_stamps(sales_end, sales_start) <= 0
            ):
                procedural(
                    "ticket-sales-end-before-start",
                    f"/tickets/{i}/sales_end",
                    "sales_end must follow sales_start",
                )
            tid = ticket.get("id")
            if usable(f"/tickets/{i}/id", tid):
                if tid in ticket_ids:
                    procedural("ticket-id-duplicate", f"/tickets/{i}/id", "Duplicate ticket IDs")
                ticket_ids.add(tid)

    tags = data.get("tags")
    if isinstance(tags, list):
        seen_tags: set[str] = set()
        for i, tag in enumerate(tags):
            if not usable(f"/tags/{i}", tag):
                continue
            folded = tag.casefold()
            if folded in seen_tags:
                procedural("tag-duplicate", f"/tags/{i}", "Duplicate tags after case folding")
            seen_tags.add(folded)

    if diagnostics:
        raise OpenAjangValidationError("; ".join(messages), tuple(diagnostics))

    return data  # type: ignore[return-value]


def validate_safe(data: Any) -> ValidationResult:
    """Validate *data* strictly without raising ``OpenAjangValidationError``."""
    try:
        event = validate(data)
        return ValidationResult(valid=True, event=event, errors=())
    except OpenAjangValidationError as exc:
        return ValidationResult(valid=False, event=None, errors=exc.diagnostics)


def _parse_encoded_offset_minutes(stamp: str) -> int | None:
    match = STAMP_OFFSET_RE.search(stamp)
    if not match:
        return None
    offset = match[1]
    if offset == "Z":
        return 0
    sign = -1 if offset[0] == "-" else 1
    hours = int(offset[1:3])
    minutes = int(offset[4:6])
    return sign * (hours * 60 + minutes)


def _zone_offset_minutes_at(stamp: str, time_zone: str) -> int | None:
    try:
        zone = ZoneInfo(time_zone)
        epoch_seconds = parse_stamp(stamp)
        instant = dt.datetime.fromtimestamp(int(epoch_seconds), tz=dt.timezone.utc)
        offset = instant.astimezone(zone).utcoffset()
        if offset is None:
            return None
        return round(offset.total_seconds() / 60)
    except (ZoneInfoNotFoundError, OpenAjangValidationError, ValueError, OverflowError, OSError):
        return None


def _format_utc_offset(offset_minutes: int) -> str:
    sign = "-" if offset_minutes < 0 else "+"
    total = abs(offset_minutes)
    hours, minutes = divmod(total, 60)
    return f"{sign}{hours:02d}:{minutes:02d}"


def _check_timezone_offset(
    warnings: list[Diagnostic],
    stamp: Any,
    path: str,
    time_zone: str,
) -> None:
    if not isinstance(stamp, str) or is_full_date(stamp):
        return
    encoded = _parse_encoded_offset_minutes(stamp)
    expected = _zone_offset_minutes_at(stamp, time_zone)
    if encoded is None or expected is None or encoded == expected:
        return
    warnings.append(
        Diagnostic(
            code="timezone-offset-mismatch",
            path=path,
            message=(
                f"Timestamp offset {_format_utc_offset(encoded)} does not match "
                f"{time_zone} offset {_format_utc_offset(expected)} at this instant"
            ),
        )
    )


def validate_for_consumer(data: Any) -> ConsumerValidationResult:
    """Deep-copy *data*, normalize harmless optional-field slips, and validate strictly.

    Never mutates the caller's input. Emits non-fatal warnings for normalizations
    and publisher-quality issues (placeholder venue, missing time zone, and
    timezone offset mismatches).
    """
    if not isinstance(data, dict):
        return ConsumerValidationResult(
            valid=False,
            event=None,
            errors=(Diagnostic(code="invalid", path="", message="Document must be a single JSON object"),),
            warnings=(),
        )

    normalized = copy.deepcopy(data)
    warnings: list[Diagnostic] = []

    def strip_empty(obj: dict[str, Any], base_path: str, fields: tuple[str, ...]) -> None:
        for field in fields:
            if field in obj and _is_empty_optional(obj[field]):
                del obj[field]
                warnings.append(
                    Diagnostic(
                        code="normalized-empty-optional",
                        path=f"{base_path}/{field}",
                        message=f"Removed empty optional field {base_path}/{field}",
                    )
                )

    strip_empty(normalized, "", TOP_LEVEL_OPTIONAL_FIELDS)
    if (
        normalized.get("status") != "rescheduled"
        and "previous_starts_at" in normalized
        and _is_empty_optional(normalized["previous_starts_at"])
    ):
        del normalized["previous_starts_at"]
        warnings.append(
            Diagnostic(
                code="normalized-empty-optional",
                path="/previous_starts_at",
                message="Removed empty optional field /previous_starts_at",
            )
        )

    if "tags" in normalized and isinstance(normalized["tags"], list):
        seen_tags: set[str] = set()
        next_tags: list[Any] = []
        for i, entry in enumerate(normalized["tags"]):
            if entry is None or _is_blank_string(entry):
                warnings.append(
                    Diagnostic(
                        code="normalized-empty-optional",
                        path=f"/tags/{i}",
                        message=f"Removed empty tag entry at /tags/{i}",
                    )
                )
                continue
            if isinstance(entry, str):
                folded = entry.casefold()
                if folded in seen_tags:
                    warnings.append(
                        Diagnostic(
                            code="tag-duplicate-deduped",
                            path=f"/tags/{i}",
                            message=f"Removed duplicate tag after case folding at /tags/{i}",
                        )
                    )
                    continue
                seen_tags.add(folded)
            next_tags.append(entry)
        if not next_tags:
            del normalized["tags"]
            warnings.append(
                Diagnostic(
                    code="normalized-empty-optional",
                    path="/tags",
                    message="Removed empty optional field /tags",
                )
            )
        else:
            normalized["tags"] = next_tags

    if isinstance(normalized.get("organizer"), dict):
        strip_empty(normalized["organizer"], "/organizer", PARTY_OPTIONAL_FIELDS)
    if isinstance(normalized.get("publisher"), dict):
        strip_empty(normalized["publisher"], "/publisher", PARTY_OPTIONAL_FIELDS)
    if isinstance(normalized.get("co_organizers"), list):
        for i, party in enumerate(normalized["co_organizers"]):
            if isinstance(party, dict):
                strip_empty(party, f"/co_organizers/{i}", PARTY_OPTIONAL_FIELDS)

    loc = normalized.get("location")
    if isinstance(loc, dict):
        phys = loc.get("physical")
        if isinstance(phys, dict):
            phys_fields = (
                ("status", "name", "id", "url", "address", "coordinates", "instructions")
                if phys.get("status") == "to_be_announced"
                else ("status", "id", "url", "address", "coordinates", "instructions")
            )
            strip_empty(phys, "/location/physical", phys_fields)
            addr = phys.get("address")
            if isinstance(addr, dict):
                strip_empty(addr, "/location/physical/address", ADDRESS_OPTIONAL_FIELDS)
                country = addr.get("country")
                if isinstance(country, str) and re.fullmatch(r"[a-zA-Z]{2}", country):
                    upper = country.upper()
                    if country != upper and pycountry.countries.get(alpha_2=upper) is not None:
                        addr["country"] = upper
                        warnings.append(
                            Diagnostic(
                                code="normalized-country",
                                path="/location/physical/address/country",
                                message=f"Normalized country code to uppercase {upper}",
                            )
                        )
        virt = loc.get("virtual")
        if isinstance(virt, dict):
            strip_empty(virt, "/location/virtual", VIRTUAL_OPTIONAL_FIELDS)

    if isinstance(normalized.get("registration"), dict):
        strip_empty(normalized["registration"], "/registration", REGISTRATION_OPTIONAL_FIELDS)

    if isinstance(normalized.get("tickets"), list):
        for i, ticket in enumerate(normalized["tickets"]):
            if not isinstance(ticket, dict):
                continue
            base = f"/tickets/{i}"
            strip_empty(ticket, base, TICKET_OPTIONAL_FIELDS)
            if isinstance(ticket.get("seller"), dict):
                strip_empty(ticket["seller"], f"{base}/seller", PARTY_OPTIONAL_FIELDS)
            price = ticket.get("price")
            if isinstance(price, dict):
                currency = price.get("currency")
                if isinstance(currency, str) and re.fullmatch(r"[a-zA-Z]{3}", currency):
                    upper = currency.upper()
                    if currency != upper and pycountry.currencies.get(alpha_3=upper) is not None:
                        price["currency"] = upper
                        warnings.append(
                            Diagnostic(
                                code="normalized-currency",
                                path=f"{base}/price/currency",
                                message=f"Normalized currency code to uppercase {upper}",
                            )
                        )

    if isinstance(normalized.get("image"), dict):
        strip_empty(normalized["image"], "/image", IMAGE_OPTIONAL_FIELDS)
    if isinstance(normalized.get("series"), dict):
        strip_empty(normalized["series"], "/series", SERIES_OPTIONAL_FIELDS)

    result = validate_safe(normalized)
    if result.valid and result.event is not None:
        event = result.event
        venue = event.get("location", {}).get("physical", {}).get("name")
        if isinstance(venue, str) and venue.strip().casefold() in PLACEHOLDER_VENUES:
            warnings.append(
                Diagnostic(
                    code="placeholder-venue",
                    path="/location/physical/name",
                    message="Use physical.status, not a placeholder venue",
                )
            )
        if is_full_date(event["starts_at"]) and "time_zone" not in event:
            warnings.append(
                Diagnostic(
                    code="missing-time-zone",
                    path="/time_zone",
                    message="Date-only event omits time_zone; consumers must apply conservative date bounds",
                )
            )
        time_zone = event.get("time_zone")
        if isinstance(time_zone, str):
            _check_timezone_offset(warnings, event.get("starts_at"), "/starts_at", time_zone)
            _check_timezone_offset(warnings, event.get("ends_at"), "/ends_at", time_zone)

    return ConsumerValidationResult(
        valid=result.valid,
        event=result.event,
        errors=result.errors,
        warnings=tuple(warnings),
    )


def parse_event(input_data: str | Any, *, mode: ParseMode = "strict") -> ConsumerValidationResult:
    """Parse a JSON string or mapping and validate in strict or resilient mode.

    Never raises for JSON syntax or validation failures.
    """
    parsed = input_data
    if isinstance(input_data, str):
        try:
            parsed = parse_json_strict(input_data)
        except OpenAjangValidationError as exc:
            return ConsumerValidationResult(valid=False, event=None, errors=exc.diagnostics, warnings=())

    if mode == "resilient":
        return validate_for_consumer(parsed)
    res = validate_safe(parsed)
    return ConsumerValidationResult(valid=res.valid, event=res.event, errors=res.errors, warnings=())
