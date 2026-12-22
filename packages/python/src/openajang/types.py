"""Public types, result dataclasses, and exception classes for OpenAjang."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Generic, Literal, Required, TypedDict, TypeVar

EventStatus = Literal["scheduled", "postponed", "rescheduled", "cancelled", "completed"]
AttendanceMode = Literal["physical", "virtual", "hybrid"]
VenueStatus = Literal["confirmed", "tentative", "to_be_announced"]
PhysicalVenueStatus = VenueStatus
VirtualVenueStatus = VenueStatus
PricingClassification = Literal["free", "paid", "mixed", "unpublished"]
RegistrationStatus = Literal["not_yet_open", "open", "closed", "waitlist", "unknown"]
TicketAvailability = Literal["available", "limited", "sold_out", "unavailable", "unknown"]
Freshness = Literal["fresh", "stale", "unknown"]
RegistrationDisplayState = Literal[
    "open",
    "waitlist",
    "view",
    "not_yet_open",
    "closed",
    "suppressed",
    "none",
]
EventTiming = Literal["upcoming", "ongoing", "started", "ended", "date-only", "unknown"]
ChangeImpact = Literal["none", "minor", "important", "high-impact"]
ParseMode = Literal["strict", "resilient"]

ActionLabel = Literal["Register", "Join waitlist", "View registration"]

T = TypeVar("T")


class Party(TypedDict, total=False):
    name: Required[str]
    id: str
    url: str
    email: str
    phone: str


class Address(TypedDict, total=False):
    street: str
    locality: str
    region: str
    postal_code: str
    country: str


class Coordinates(TypedDict, total=False):
    latitude: Required[float | int]
    longitude: Required[float | int]


class PhysicalLocation(TypedDict, total=False):
    status: PhysicalVenueStatus
    name: str
    id: str
    url: str
    address: Address
    coordinates: Coordinates
    instructions: str


class VirtualLocation(TypedDict, total=False):
    status: VirtualVenueStatus
    url: str
    platform: str
    instructions: str


class EventLocation(TypedDict, total=False):
    type: Required[AttendanceMode]
    physical: PhysicalLocation
    virtual: VirtualLocation


class Registration(TypedDict, total=False):
    required: Required[bool]
    url: str
    status: RegistrationStatus
    opens_at: str
    closes_at: str
    instructions: str


class Price(TypedDict, total=False):
    amount: Required[str]
    currency: Required[str]


class Ticket(TypedDict, total=False):
    id: Required[str]
    name: Required[str]
    description: str
    url: str
    seller: Party
    price: Price
    availability: TicketAvailability
    sales_start: str
    sales_end: str


class EventImage(TypedDict, total=False):
    url: Required[str]
    alt: str
    width: int
    height: int


class Series(TypedDict, total=False):
    id: Required[str]
    title: str
    url: str


OpenAjangEvent = TypedDict(
    "OpenAjangEvent",
    {
        "$schema": str,
        "openajang": Required[Literal["0.1"]],
        "type": Required[Literal["event"]],
        "id": str,
        "url": Required[str],
        "title": Required[str],
        "summary": str,
        "description": str,
        "language": str,
        "status": Required[EventStatus],
        "status_note": str,
        "starts_at": Required[str],
        "ends_at": str,
        "time_zone": str,
        "previous_starts_at": list[str],
        "location": Required[EventLocation],
        "organizer": Required[Party],
        "co_organizers": list[Party],
        "publisher": Party,
        "registration": Registration,
        "tickets": list[Ticket],
        "image": EventImage,
        "tags": list[str],
        "series": Series,
        "same_as": list[str],
        "updated_at": Required[str],
        "extensions": dict[str, Any],
    },
    total=False,
)


@dataclass(frozen=True, slots=True)
class Diagnostic:
    """Structured diagnostic emitted during validation or normalization."""

    code: str
    path: str
    message: str
    params: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class ValidationResult:
    """Non-throwing strict validation result."""

    valid: bool
    event: OpenAjangEvent | None = None
    errors: tuple[Diagnostic, ...] = ()


@dataclass(frozen=True, slots=True)
class ConsumerValidationResult:
    """Validation result including non-fatal consumer warnings."""

    valid: bool
    event: OpenAjangEvent | None = None
    errors: tuple[Diagnostic, ...] = ()
    warnings: tuple[Diagnostic, ...] = ()


@dataclass(frozen=True, slots=True)
class ActionDescriptor:
    """Primary registration action suitable for display."""

    label: ActionLabel
    url: str


@dataclass(frozen=True, slots=True)
class EventActionPolicy:
    """Consolidated live display decision for registration and purchase prompts."""

    action: ActionDescriptor | None
    display_state: RegistrationDisplayState
    allow_active_prompts: bool
    cautious: bool
    timing: EventTiming


@dataclass(frozen=True, slots=True)
class EventRevisionComparison:
    """Comparison summary between two revisions of an OpenAjang event."""

    same_id: bool
    changed: bool
    impact: ChangeImpact
    changed_fields: tuple[str, ...]
    stale_updated_at: bool


@dataclass(frozen=True, slots=True)
class ConversionResult(Generic[T]):
    """Output of converting an OpenAjang event to an external representation."""

    result: T | None
    diagnostics: tuple[str, ...] = ()


class OpenAjangError(ValueError):
    """Base exception for OpenAjang errors."""


class OpenAjangValidationError(OpenAjangError):
    """Raised when an OpenAjang document fails strict parsing or validation."""

    def __init__(
        self,
        message: str,
        diagnostics: tuple[Diagnostic, ...] | list[Diagnostic] | None = None,
    ) -> None:
        super().__init__(message)
        if diagnostics is None:
            self.diagnostics: tuple[Diagnostic, ...] = (
                Diagnostic(code="invalid", path="", message=message),
            )
        else:
            self.diagnostics = tuple(diagnostics)


class OpenAjangDiscoveryError(OpenAjangError):
    """Raised when offline HTML link discovery encounters an invalid or ambiguous link."""
