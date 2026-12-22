"""Public adapter and policy seam mirroring ``@openajang/core/adapters``."""

from __future__ import annotations

from ._icalendar import to_icalendar
from ._lifecycle import to_jscalendar, to_schema_org
from ._registration import (
    classify_event_timing,
    classify_pricing,
    event_action_policy,
    registration_action,
)
from .types import ConversionResult

__all__ = [
    "ConversionResult",
    "to_schema_org",
    "to_jscalendar",
    "to_icalendar",
    "registration_action",
    "classify_pricing",
    "classify_event_timing",
    "event_action_policy",
]
