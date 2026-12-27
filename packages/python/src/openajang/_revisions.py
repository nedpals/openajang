"""Event revision comparison helper."""

from __future__ import annotations

import math
from typing import Any, Mapping

from ._parser import compare_stamps
from ._registration import event_id
from .types import ChangeImpact, EventRevisionComparison, OpenAjangValidationError

_IGNORED_FIELDS = frozenset(("updated_at", "$schema"))

_HIGH_IMPACT_FIELDS = frozenset(
    (
        "status",
        "starts_at",
        "ends_at",
        "time_zone",
        "previous_starts_at",
        "location",
        "url",
        "id",
    )
)

_IMPORTANT_FIELDS = frozenset(
    (
        "registration",
        "tickets",
        "status_note",
        "organizer",
        "co_organizers",
        "publisher",
        "extensions",
    )
)


def _deep_equal(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a is b
    if isinstance(a, float) and isinstance(b, float) and math.isnan(a) and math.isnan(b):
        return True
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if type(a) is not type(b):
        if isinstance(a, Mapping) and isinstance(b, Mapping):
            pass
        else:
            return False
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_deep_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, Mapping) and isinstance(b, Mapping):
        if len(a) != len(b):
            return False
        for key in a:
            if key not in b or not _deep_equal(a[key], b[key]):
                return False
        return True
    return a == b


def _classify_impact(changed_fields: list[str]) -> ChangeImpact:
    if not changed_fields:
        return "none"
    if any(field in _HIGH_IMPACT_FIELDS for field in changed_fields):
        return "high-impact"
    if any(field in _IMPORTANT_FIELDS for field in changed_fields):
        return "important"
    return "minor"


def _is_stale_updated_at(previous: Mapping[str, Any], next_event: Mapping[str, Any]) -> bool:
    prev_updated = previous.get("updated_at")
    next_updated = next_event.get("updated_at")
    if not isinstance(prev_updated, str) or not isinstance(next_updated, str):
        return False
    try:
        return compare_stamps(next_updated, prev_updated) <= 0
    except OpenAjangValidationError:
        return False


def compare_event_revisions(
    previous: Mapping[str, Any],
    next_event: Mapping[str, Any],
) -> EventRevisionComparison:
    """Compare two OpenAjang event revisions by meaningful top-level fields.

    Ignores ``updated_at`` and ``$schema`` and classifies the change impact.
    """
    same_id = event_id(previous) == event_id(next_event)
    keys = set(previous.keys()) | set(next_event.keys())
    changed_fields: list[str] = []

    for key in keys:
        if key in _IGNORED_FIELDS:
            continue
        in_prev = key in previous
        in_next = key in next_event
        if in_prev != in_next or not _deep_equal(previous[key], next_event[key]):
            changed_fields.append(key)

    changed_fields.sort()
    changed = len(changed_fields) > 0
    return EventRevisionComparison(
        same_id=same_id,
        changed=changed,
        impact=_classify_impact(changed_fields),
        changed_fields=tuple(changed_fields),
        stale_updated_at=_is_stale_updated_at(previous, next_event) if changed else False,
    )
