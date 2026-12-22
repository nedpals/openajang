"""Event identity, pricing classification, timing, and action policy helpers."""

from __future__ import annotations

import datetime as dt
import math
import re
from typing import Any, Mapping
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ._parser import compare_stamps, is_full_date, parse_stamp
from .types import (
    ActionDescriptor,
    ActionLabel,
    EventActionPolicy,
    EventTiming,
    Freshness,
    OpenAjangValidationError,
    PricingClassification,
    RegistrationDisplayState,
)

_ZERO_AMOUNT_RE = re.compile(r"^0(\.0+)?$")
_POSITIVE_AMOUNT_RE = re.compile(r"^(0\.[0-9]*[1-9][0-9]*|[1-9][0-9]*(\.[0-9]+)?)$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_REGISTERED_STATES = frozenset(("not_yet_open", "open", "closed", "waitlist", "unknown"))


def event_id(event: Mapping[str, Any]) -> str:
    """Return the canonical event identifier (``id`` if present, otherwise ``url``)."""
    identifier = event.get("id")
    if identifier is not None:
        return identifier
    return event["url"]


def classify_pricing(event: Mapping[str, Any] | Any) -> PricingClassification:
    """Classify an event's published ticket pricing without inferring unstated prices."""
    if not isinstance(event, Mapping):
        return "unpublished"
    tickets = event.get("tickets")
    if not isinstance(tickets, list) or len(tickets) == 0:
        return "unpublished"

    all_valid_price = True
    has_zero = False
    has_positive = False

    for ticket in tickets:
        price = ticket.get("price") if isinstance(ticket, Mapping) else None
        amount = price.get("amount") if isinstance(price, Mapping) else None
        if isinstance(amount, str) and _ZERO_AMOUNT_RE.fullmatch(amount):
            has_zero = True
        elif isinstance(amount, str) and _POSITIVE_AMOUNT_RE.fullmatch(amount):
            has_positive = True
        else:
            all_valid_price = False

    if all_valid_price and has_zero and not has_positive:
        return "free"
    if has_zero and has_positive:
        return "mixed"
    if has_positive and not has_zero:
        return "paid"
    return "unpublished"


def registration_action(event: Mapping[str, Any]) -> ActionDescriptor | None:
    """Low-level lifecycle and registration-status helper for deterministic conversions.

    Ignores clock time, deadlines, and source freshness; use ``event_action_policy``
    for live display decisions.
    """
    status = event.get("status")
    if status in ("cancelled", "postponed", "completed"):
        return None
    reg = event.get("registration")
    if not isinstance(reg, Mapping):
        return None
    url = reg.get("url")
    if not url:
        return None
    st = reg.get("status") or "unknown"
    if st in ("closed", "not_yet_open"):
        return None
    label: ActionLabel = (
        "Register" if st == "open" else "Join waitlist" if st == "waitlist" else "View registration"
    )
    return ActionDescriptor(label=label, url=url)


def _valid_now(value: dt.datetime | int | float) -> dt.datetime | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, dt.datetime):
        if value.tzinfo is None or value.utcoffset() is None:
            return None
        return value.astimezone(dt.timezone.utc)
    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            return None
        try:
            return dt.datetime.fromtimestamp(value / 1000.0, tz=dt.timezone.utc)
        except (ValueError, OverflowError, OSError):
            return None
    return None


def _compare_stamp_to_now(stamp: Any, now: dt.datetime) -> int | None:
    if not isinstance(stamp, str):
        return None
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    try:
        return compare_stamps(stamp, now_iso)
    except OpenAjangValidationError:
        return None


def _local_date_in_zone(now: dt.datetime, time_zone: Any) -> str | None:
    if not isinstance(time_zone, str) or not time_zone.strip():
        return None
    try:
        zone = ZoneInfo(time_zone)
        return now.astimezone(zone).date().isoformat()
    except (ZoneInfoNotFoundError, ValueError, OverflowError):
        return None


def _shifted_utc_date(now: dt.datetime, hours: int) -> str | None:
    try:
        return (now + dt.timedelta(hours=hours)).date().isoformat()
    except OverflowError:
        return None


def _classify_date_only(starts: str, ends: Any, now: dt.datetime, time_zone: Any) -> EventTiming:
    if not is_full_date(starts):
        return "unknown"
    last_date = starts
    if ends is not None:
        if not isinstance(ends, str) or not _DATE_RE.fullmatch(ends) or not is_full_date(ends) or ends < starts:
            return "unknown"
        last_date = ends

    current = _local_date_in_zone(now, time_zone)
    if current is None:
        earliest_local_date = _shifted_utc_date(now, -12)
        latest_local_date = _shifted_utc_date(now, 14)
        if earliest_local_date is None or latest_local_date is None:
            return "unknown"
        if earliest_local_date > last_date:
            return "ended"
        if latest_local_date < starts:
            return "upcoming"
        return "date-only"

    if current > last_date:
        return "ended"
    if current < starts:
        return "upcoming"
    return "date-only"


def _classify_timed(starts: str, ends: Any, now: dt.datetime) -> EventTiming:
    try:
        parse_stamp(starts)
    except OpenAjangValidationError:
        return "unknown"

    has_end = False
    if ends is not None:
        if not isinstance(ends, str) or _DATE_RE.fullmatch(ends):
            return "unknown"
        try:
            if compare_stamps(ends, starts) <= 0:
                return "unknown"
            has_end = True
        except OpenAjangValidationError:
            return "unknown"

    start_cmp = _compare_stamp_to_now(starts, now)
    if start_cmp is None:
        return "unknown"
    if start_cmp > 0:
        return "upcoming"
    if not has_end:
        return "started"
    end_cmp = _compare_stamp_to_now(ends, now)
    if end_cmp is None:
        return "unknown"
    return "ongoing" if end_cmp > 0 else "ended"


def classify_event_timing(event: Mapping[str, Any] | Any, now: dt.datetime | int | float) -> EventTiming:
    """Classify an event's timing relative to *now* without inventing clock times."""
    doc = event if isinstance(event, Mapping) else {}
    valid = _valid_now(now)
    starts = doc.get("starts_at")
    if valid is None or not isinstance(starts, str):
        return "unknown"
    if _DATE_RE.fullmatch(starts):
        return _classify_date_only(starts, doc.get("ends_at"), valid, doc.get("time_zone"))
    return _classify_timed(starts, doc.get("ends_at"), valid)


def event_action_policy(
    event: Mapping[str, Any] | Any,
    *,
    now: dt.datetime | int | float,
    freshness: Freshness,
) -> EventActionPolicy:
    """Evaluate live registration and purchase prompts from document, clock, and freshness."""
    doc = event if isinstance(event, Mapping) else {}
    valid = _valid_now(now)
    timing = classify_event_timing(doc, now)
    suppressed = EventActionPolicy(
        action=None,
        display_state="suppressed",
        allow_active_prompts=False,
        cautious=False,
        timing=timing,
    )

    # 1. Lifecycle gate.
    if doc.get("status") not in ("scheduled", "rescheduled"):
        return suppressed

    # 2. Clock timing gate.
    if timing in ("ended", "started", "unknown") or valid is None:
        return suppressed

    # 3. Registration presence and shape.
    reg = doc.get("registration")
    if reg is None:
        return EventActionPolicy(
            action=None,
            display_state="none",
            allow_active_prompts=freshness == "fresh",
            cautious=False,
            timing=timing,
        )
    if not isinstance(reg, Mapping):
        return suppressed

    published = "unknown"
    raw_status = reg.get("status")
    if raw_status is not None:
        if not isinstance(raw_status, str) or raw_status not in _REGISTERED_STATES:
            return suppressed
        published = raw_status

    # 4. Explicit closed / valid not_yet_open states.
    if published == "closed":
        return EventActionPolicy(
            action=None,
            display_state="closed",
            allow_active_prompts=freshness == "fresh",
            cautious=False,
            timing=timing,
        )

    raw_opens = reg.get("opens_at")
    raw_closes = reg.get("closes_at")
    opens = None if raw_opens is None else _compare_stamp_to_now(raw_opens, valid)
    closes = None if raw_closes is None else _compare_stamp_to_now(raw_closes, valid)
    deadlines_invalid = (opens is None and raw_opens is not None) or (closes is None and raw_closes is not None)

    if not deadlines_invalid and opens is not None and closes is not None:
        try:
            if compare_stamps(raw_closes, raw_opens) <= 0:
                deadlines_invalid = True
        except OpenAjangValidationError:
            deadlines_invalid = True

    if not deadlines_invalid and closes is not None and closes <= 0:
        deadlines_invalid = True

    if published == "not_yet_open":
        if not deadlines_invalid and not (opens is not None and opens <= 0):
            return EventActionPolicy(
                action=None,
                display_state="not_yet_open",
                allow_active_prompts=freshness == "fresh",
                cautious=False,
                timing=timing,
            )
        deadlines_invalid = True
    elif opens is not None and opens > 0:
        deadlines_invalid = True

    raw_url = reg.get("url")
    url = raw_url if isinstance(raw_url, str) and raw_url.strip() else None

    # 5. Contradictory/invalid deadlines or non-fresh source downgrade to cautious view.
    if deadlines_invalid or freshness != "fresh":
        return EventActionPolicy(
            action=ActionDescriptor(label="View registration", url=url) if url else None,
            display_state="view",
            allow_active_prompts=False,
            cautious=True,
            timing=timing,
        )

    # 6. Fresh and consistent.
    label: ActionLabel = (
        "Register"
        if published == "open"
        else "Join waitlist"
        if published == "waitlist"
        else "View registration"
    )
    display_state: RegistrationDisplayState = (
        "open" if published == "open" else "waitlist" if published == "waitlist" else "view"
    )
    return EventActionPolicy(
        action=ActionDescriptor(label=label, url=url) if url else None,
        display_state=display_state,
        allow_active_prompts=True,
        cautious=False,
        timing=timing,
    )
