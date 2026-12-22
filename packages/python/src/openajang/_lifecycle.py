"""Schema.org and JSCalendar conversion adapters for OpenAjang events."""

from __future__ import annotations

import copy
import datetime as dt
from typing import Any, Mapping

from ._parser import STAMP_RE, is_full_date, parse_stamp
from ._registration import event_id, registration_action
from ._validator import validate
from .types import ConversionResult


def _utc_string(value: str, *, local: bool = False) -> str:
    """Format an RFC 3339 timestamp as a UTC string, preserving up to 6 fractional digits."""
    parse_stamp(value)
    match = STAMP_RE.fullmatch(value)
    if match is None:
        raise ValueError("Expected known-offset date-time")
    frac = match[2] or ""
    offset = "+00:00" if match[3] == "Z" else match[3]
    instant = dt.datetime.fromisoformat(match[1] + offset).astimezone(dt.timezone.utc)
    date_part = (
        f"{instant.year:04d}-{instant.month:02d}-{instant.day:02d}"
        f"T{instant.hour:02d}:{instant.minute:02d}:{instant.second:02d}"
    )
    return f"{date_part}{frac}{'' if local else 'Z'}"


def _map_party(party: Mapping[str, Any]) -> dict[str, Any]:
    key_map = {"id": "@id", "phone": "telephone"}
    return {
        key_map.get(k, k): v
        for k, v in party.items()
        if k in ("name", "id", "url", "email", "phone")
    }


def to_schema_org(event: Mapping[str, Any] | Any) -> ConversionResult[dict[str, Any]]:
    """Convert an OpenAjang event to Schema.org Event JSON-LD plus diagnostics."""
    d = validate(event)
    notes: list[str] = []

    out: dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "Event",
        "@id": event_id(d),
        "url": d["url"],
        "name": d["title"],
        "startDate": d["starts_at"],
    }

    for src, dst in (
        ("ends_at", "endDate"),
        ("same_as", "sameAs"),
        ("previous_starts_at", "previousStartDate"),
    ):
        if src in d:
            out[dst] = copy.deepcopy(d[src])

    if "description" in d or "summary" in d:
        out["description"] = d.get("description", d.get("summary"))

    statuses = {
        "scheduled": "EventScheduled",
        "postponed": "EventPostponed",
        "rescheduled": "EventRescheduled",
        "cancelled": "EventCancelled",
    }
    if d["status"] in statuses:
        out["eventStatus"] = "https://schema.org/" + statuses[d["status"]]
    else:
        notes.append("completed has no exact Schema.org eventStatus mapping; omitted")

    modes = {
        "physical": "OfflineEventAttendanceMode",
        "virtual": "OnlineEventAttendanceMode",
        "hybrid": "MixedEventAttendanceMode",
    }
    out["eventAttendanceMode"] = "https://schema.org/" + modes[d["location"]["type"]]

    if d.get("co_organizers"):
        out["organizer"] = [_map_party(d["organizer"]), *[_map_party(p) for p in d["co_organizers"]]]
    else:
        out["organizer"] = _map_party(d["organizer"])

    locations: list[dict[str, Any]] = []
    if "physical" in d["location"]:
        p = d["location"]["physical"]
        place: dict[str, Any] = {"@type": "Place"}
        for k in ("name", "url", "instructions"):
            if k in p:
                place["description" if k == "instructions" else k] = p[k]
        if "id" in p:
            place["@id"] = p["id"]
        if "address" in p:
            fields = {
                "street": "streetAddress",
                "locality": "addressLocality",
                "region": "addressRegion",
                "postal_code": "postalCode",
                "country": "addressCountry",
            }
            place["address"] = {
                "@type": "PostalAddress",
                **{fields[k]: v for k, v in p["address"].items() if k in fields},
            }
        if "coordinates" in p:
            place["geo"] = {
                "@type": "GeoCoordinates",
                "latitude": p["coordinates"]["latitude"],
                "longitude": p["coordinates"]["longitude"],
            }
        if p.get("status", "confirmed") != "confirmed":
            notes.append("Physical venue certainty not preserved structurally")
        locations.append(place)

    if "virtual" in d["location"]:
        v = d["location"]["virtual"]
        item: dict[str, Any] = {"@type": "VirtualLocation"}
        if "url" in v:
            item["url"] = v["url"]
        if "platform" in v:
            item["name"] = v["platform"]
        if "instructions" in v:
            item["description"] = v["instructions"]
        if v.get("status", "confirmed") != "confirmed":
            notes.append("Virtual venue certainty not preserved structurally")
        if "url" not in v:
            notes.append("Virtual location url omitted; VirtualLocation has no url")
        locations.append(item)

    out["location"] = locations[0] if len(locations) == 1 else locations

    if "image" in d:
        out["image"] = d["image"]["url"]
    if "tags" in d:
        out["keywords"] = list(d["tags"])

    avail = {
        "available": "InStock",
        "limited": "LimitedAvailability",
        "sold_out": "SoldOut",
        "unavailable": "OutOfStock",
    }
    offers: list[dict[str, Any]] = []
    for t in d.get("tickets", []):
        offer: dict[str, Any] = {
            "@type": "Offer",
            "identifier": t["id"],
            "name": t["name"],
        }
        for k in ("description", "url"):
            if k in t:
                offer[k] = t[k]
        if "price" in t:
            offer["price"] = t["price"]["amount"]
            offer["priceCurrency"] = t["price"]["currency"]
        if t.get("availability") in avail:
            offer["availability"] = "https://schema.org/" + avail[t["availability"]]
        if "seller" in t:
            offer["seller"] = _map_party(t["seller"])
        for a, b in (("sales_start", "validFrom"), ("sales_end", "validThrough")):
            if a in t:
                offer[b] = t[a]
        offers.append(offer)
    if offers:
        out["offers"] = offers

    action = registration_action(d)
    if action is not None:
        out["potentialAction"] = {
            "@type": "Action",
            "identifier": "registration",
            "name": action.label,
            "target": action.url,
        }

    if d.get("registration"):
        notes.append(
            "Registration required/state are not preserved as native structured fields; action is an adapter convention"
        )
    if is_full_date(d["starts_at"]):
        notes.append("Date-only range retains unpublished hours; target display semantics may vary")
    if "time_zone" in d:
        notes.append("Separate civil time_zone omitted; encoded dates/offsets retained")
    if "status_note" in d:
        out["description"] = "\n\n".join(filter(None, [out.get("description"), d["status_note"]]))
    for k in ("publisher", "series", "extensions"):
        if k in d:
            notes.append(f"{k} omitted from structured mapping")
    notes.append("Source updated_at has no selected native Event mapping; omitted")
    notes.append("Party kind unspecified; no Person/Organization type inferred")
    if "language" in d:
        notes.append("Document language is not assumed to be spoken event language; omitted")

    return ConversionResult(result=out, diagnostics=tuple(notes))


def to_jscalendar(event: Mapping[str, Any] | Any) -> ConversionResult[dict[str, Any]]:
    """Convert an OpenAjang event to JSCalendar (RFC 8984) Event plus diagnostics.

    Declines when clock times are unpublished (date-only), the event is postponed,
    or ``ends_at`` is omitted.
    """
    d = validate(event)
    if is_full_date(d["starts_at"]):
        return ConversionResult(
            result=None,
            diagnostics=("Declined: clock times unpublished; no invented midnight or all-day event",),
        )
    if d["status"] == "postponed":
        return ConversionResult(
            result=None,
            diagnostics=("Declined: postponed start is not active confirmed attendance",),
        )
    if "ends_at" not in d:
        return ConversionResult(
            result=None,
            diagnostics=("Declined: unknown end cannot be preserved by JSCalendar default zero duration",),
        )

    start = _utc_string(d["starts_at"], local=True)
    updated = _utc_string(d["updated_at"])
    _utc_string(d["ends_at"])

    seconds = parse_stamp(d["ends_at"]) - parse_stamp(d["starts_at"])
    duration_text = format(seconds, "f")
    if "." in duration_text:
        duration_text = duration_text.rstrip("0").rstrip(".")

    out: dict[str, Any] = {
        "@type": "Event",
        "uid": event_id(d),
        "title": d["title"],
        "start": start,
        "timeZone": "Etc/UTC",
        "updated": updated,
        "status": "cancelled" if d["status"] == "cancelled" else "confirmed",
        "duration": f"PT{duration_text}S",
    }
    notes: list[str] = []

    description: list[str] = [
        d.get("description", d.get("summary", "")),
        "Organizer: " + d["organizer"]["name"],
    ]
    if d.get("co_organizers"):
        description.append("Co-organizers: " + ", ".join(p["name"] for p in d["co_organizers"]))
    description.append("Source: " + d["url"])
    if "status_note" in d:
        description.append(d["status_note"])
    if d["status"] in ("rescheduled", "completed"):
        description.append("OpenAjang status: " + d["status"])
        notes.append("Lifecycle mapped to confirmed; original status preserved descriptively")

    links: dict[str, Any] = {
        "event": {"@type": "Link", "href": d["url"], "title": "Event page"},
    }
    if "url" in d["organizer"]:
        links["organizer"] = {
            "@type": "Link",
            "href": d["organizer"]["url"],
            "title": d["organizer"]["name"],
        }
    for i, p in enumerate(d.get("co_organizers", [])):
        if "url" in p:
            links[f"coOrganizer{i}"] = {
                "@type": "Link",
                "href": p["url"],
                "title": p["name"],
            }

    if "physical" in d["location"]:
        p = d["location"]["physical"]
        loc: dict[str, Any] = {"@type": "Location"}
        if "name" in p:
            loc["name"] = p["name"]
        address = p.get("address", {})
        parts: list[str] = []
        if "instructions" in p:
            parts.append(p["instructions"])
        addr_text = " ".join(
            str(address[k])
            for k in ("street", "locality", "region", "postal_code", "country")
            if k in address
        )
        if addr_text:
            parts.append(addr_text)
        if p.get("status", "confirmed") != "confirmed":
            parts.append("Venue status: " + p["status"])
            notes.append("Venue certainty preserved descriptively only")
        if parts:
            loc["description"] = "\n".join(filter(None, parts))
        if "coordinates" in p:
            loc["coordinates"] = f"geo:{p['coordinates']['latitude']},{p['coordinates']['longitude']}"
        out["locations"] = {"venue": loc}

    if "virtual" in d["location"]:
        v = d["location"]["virtual"]
        if "url" in v:
            v_desc = ["Public attendance/access-information page."]
            if v.get("status", "confirmed") != "confirmed":
                v_desc.append("Virtual venue status: " + v["status"])
            if "instructions" in v:
                v_desc.append(v["instructions"])
            out["virtualLocations"] = {
                "online": {
                    "@type": "VirtualLocation",
                    "uri": v["url"],
                    "name": v.get("platform", "Online attendance"),
                    "description": " ".join(v_desc),
                }
            }
        else:
            v_parts: list[str] = []
            if "status" in v:
                v_parts.append("Status: " + v["status"])
            if "platform" in v:
                v_parts.append("Platform: " + v["platform"])
            if "instructions" in v:
                v_parts.append(v["instructions"])
            description.append("Virtual attendance: " + (". ".join(v_parts) if v_parts else "to be announced"))
            notes.append(
                "Virtual location omitted from virtualLocations because uri is absent; retained descriptively"
            )
        if v.get("status", "confirmed") != "confirmed":
            notes.append("Virtual venue certainty preserved descriptively only")

    reg = d.get("registration", {})
    if reg:
        reg_status = reg.get("status", "unknown")
        description.append(f"Registration: {reg_status}. {reg.get('instructions', '')}")
        active = d["status"] not in ("cancelled", "postponed", "completed")
        if reg.get("url") and active and reg_status not in ("closed", "not_yet_open"):
            title = (
                "Register"
                if reg_status == "open"
                else "Join waitlist"
                if reg_status == "waitlist"
                else "View registration"
            )
            links["registration"] = {"@type": "Link", "href": reg["url"], "title": title}
        notes.append("Registration semantics retained descriptively; link key is an adapter convention")

    tickets = d.get("tickets", [])
    if tickets:
        active = d["status"] not in ("cancelled", "postponed", "completed")
        for i, t in enumerate(tickets):
            t_desc = f"{t['name']}: {t.get('description', '')}"
            if "price" in t:
                t_desc += f" Price {t['price']['amount']} {t['price']['currency']}"
            else:
                t_desc += " Price not published."
            avail = t.get("availability", "unknown")
            t_desc += f" Availability: {avail}"
            description.append(t_desc)
            if t.get("url") and active and avail not in ("sold_out", "unavailable"):
                links[f"ticket{i}"] = {"@type": "Link", "href": t["url"], "title": t["name"]}
        notes.append(
            "Ticket prices/availability/coverage have no native mapping here; descriptive text and links only; seller omitted"
        )

    out["links"] = links
    out["description"] = "\n\n".join(filter(None, description))
    notes.append("Organizer retained descriptively; no calendar ownership or invitation role inferred")
    for k in (
        "time_zone",
        "previous_starts_at",
        "publisher",
        "series",
        "extensions",
        "image",
        "tags",
        "same_as",
        "language",
    ):
        if k in d:
            notes.append(f"{k} not preserved structurally")

    return ConversionResult(result=out, diagnostics=tuple(notes))
