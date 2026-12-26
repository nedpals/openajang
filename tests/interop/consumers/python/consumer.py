"""Independent Python storing consumer implementing OpenAjang ADAPTER-PROTOCOL."""

from __future__ import annotations

import datetime as dt
import os
import re
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

from openajang import (
    MEDIA_TYPE,
    OpenAjangDiscoveryError,
    OpenAjangValidationError,
    compare_event_revisions,
    compare_stamps,
    event_id,
    parse_json_strict,
    validate,
)
from openajang.discovery import (
    discover_openajang_url,
    extract_head_links,
    normalize_discovery_url,
)

from http_client import (
    FetchError,
    FetchResult,
    fetch,
    origin_of,
    resolve_and_validate_reference,
    validate_and_normalize_url,
)

_ATOM_NS = "{http://www.w3.org/2005/Atom}"
_JSON_EVENT_TYPES = frozenset((MEDIA_TYPE, "application/json"))
_HTML_TYPES = frozenset(("text/html", "application/xhtml+xml"))
_ATOM_TYPES = frozenset(("application/atom+xml", "application/xml", "text/xml"))
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CHARSET_RE = re.compile(r";\s*charset\s*=\s*(?:\"([^\"]+)\"|([^\s;]+))", re.IGNORECASE)
_XML_FORBIDDEN_DECL_RE = re.compile(rb"<!(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)


def _media_type_essence(content_type: str | None) -> str:
    if not content_type:
        return ""
    return content_type.split(";", 1)[0].strip().lower()


def _extract_charset(content_type: str | None) -> str | None:
    if not content_type:
        return None
    match = _CHARSET_RE.search(content_type)
    if not match:
        return None
    return (match.group(1) or match.group(2) or "").strip() or None


def _decode_json_body(body: bytes) -> str:
    try:
        return body.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise FetchError("invalid-document", f"JSON body is not valid UTF-8: {exc}") from exc


def _decode_html_body(body: bytes, content_type: str | None) -> str:
    charset = _extract_charset(content_type)
    if charset:
        try:
            return body.decode(charset, errors="replace")
        except LookupError:
            pass
    return body.decode("utf-8", errors="replace")


def _parse_now(now: str | dt.datetime | None) -> dt.datetime:
    if now is None:
        return dt.datetime.now(dt.timezone.utc)
    if isinstance(now, dt.datetime):
        if now.tzinfo is None or now.utcoffset() is None:
            return now.replace(tzinfo=dt.timezone.utc)
        return now.astimezone(dt.timezone.utc)
    text = now.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = dt.datetime.fromisoformat(text)
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    return parsed.astimezone(dt.timezone.utc)


def _format_iso_utc(value: dt.datetime) -> str:
    utc = value.astimezone(dt.timezone.utc)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def _map_discovery_error(exc: OpenAjangDiscoveryError) -> FetchError:
    msg = str(exc)
    low = msg.lower()
    if "ambiguous" in low:
        return FetchError("ambiguous-links", msg)
    if "credential" in low:
        return FetchError("credentials-forbidden", msg)
    if "exceeds" in low and "byte" in low:
        return FetchError("size-limit", msg)
    return FetchError("invalid-url", msg)


def _extract_canonical_url(html: str, final_html_url: str) -> str | None:
    canonicals: set[str] = set()
    for attrs in extract_head_links(html):
        rel_tokens = (attrs.get("rel") or "").lower().split()
        href = attrs.get("href")
        if "canonical" not in rel_tokens or not href:
            continue
        try:
            resolved = urljoin(final_html_url, href)
            canonicals.add(normalize_discovery_url(resolved))
        except OpenAjangDiscoveryError:
            continue
    if len(canonicals) == 1:
        return next(iter(canonicals))
    return None


def _classify_source_relationship(
    event: dict[str, Any],
    *,
    via_discovery: bool,
    final_fetched_url: str,
    canonical_url: str | None,
) -> tuple[str, list[str]]:
    if not via_discovery:
        return ("unverified-direct", [])
    declared_url = event.get("url")
    if not isinstance(declared_url, str):
        return (
            "relationship-mismatch",
            ["Declared event.url is missing or invalid"],
        )
    try:
        declared_norm = normalize_discovery_url(declared_url)
        final_norm = normalize_discovery_url(final_fetched_url)
    except OpenAjangDiscoveryError:
        return (
            "relationship-mismatch",
            ["Declared event.url could not be normalized for source-link comparison"],
        )
    if declared_norm == final_norm or (canonical_url is not None and declared_norm == canonical_url):
        return ("source-linked", [])
    return (
        "relationship-mismatch",
        ["Declared event.url does not match the fetched HTML page URL or its canonical link"],
    )


def _is_event_past(event: dict[str, Any], now_dt: dt.datetime) -> bool:
    if event.get("status") == "completed":
        return True
    ref = event.get("ends_at") or event.get("starts_at")
    if not isinstance(ref, str):
        return False
    now_utc = now_dt.astimezone(dt.timezone.utc)
    if _DATE_RE.fullmatch(ref):
        return ref < now_utc.strftime("%Y-%m-%d")
    now_iso = now_utc.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    try:
        return compare_stamps(ref, now_iso) < 0
    except OpenAjangValidationError:
        return False


def compute_action_policy(
    event: dict[str, Any],
    now_dt: dt.datetime,
    *,
    removed: bool = False,
) -> tuple[str | None, bool]:
    """Compute ``(actionLabel, registrationSuppressed)`` per ADAPTER-PROTOCOL.

    Note: deliberately follows ADAPTER-PROTOCOL's summary table for ``closed`` /
    ``not_yet_open`` (``"View registration"`` when a URL is present) and date-only
    comparison against ``now[:10]``.
    """
    if removed:
        return (None, True)
    status = event.get("status")
    if status in ("cancelled", "postponed"):
        return (None, True)
    if _is_event_past(event, now_dt):
        return (None, True)

    reg = event.get("registration")
    if isinstance(reg, dict) and isinstance(reg.get("url"), str) and reg["url"].strip():
        reg_status = reg.get("status")
        if reg_status == "open":
            return ("Register", False)
        if reg_status == "waitlist":
            return ("Join waitlist", False)
        return ("View registration", False)
    return (None, False)


def _venue_info(event: dict[str, Any]) -> tuple[str | None, str | None]:
    loc = event.get("location")
    if not isinstance(loc, dict):
        return (None, None)
    phys = loc.get("physical")
    virt = loc.get("virtual")
    venue_name = phys.get("name") if isinstance(phys, dict) else None
    venue_status = None
    if isinstance(phys, dict) and isinstance(phys.get("status"), str):
        venue_status = phys["status"]
    elif isinstance(virt, dict) and isinstance(virt.get("status"), str):
        venue_status = virt["status"]
    return (venue_name, venue_status)


def _registration_url(event: dict[str, Any]) -> str | None:
    reg = event.get("registration")
    if isinstance(reg, dict) and isinstance(reg.get("url"), str):
        return reg["url"]
    return None


def _parse_and_validate_event(body: bytes, content_type: str | None) -> dict[str, Any]:
    essence = _media_type_essence(content_type)
    if essence not in _JSON_EVENT_TYPES:
        raise FetchError(
            "invalid-content-type",
            f"Expected OpenAjang JSON content type, got {essence or 'none'}",
        )
    text = _decode_json_body(body)
    try:
        parsed = parse_json_strict(text)
        validated = validate(parsed)
    except OpenAjangValidationError as exc:
        raise FetchError("invalid-document", str(exc)) from exc
    return dict(validated)


@dataclass(slots=True)
class _ResolvedCandidate:
    supplied_url: str
    final_fetched_url: str
    document_url: str
    retained_event_page_url: str | None
    via_discovery: bool
    redirect_history: list[str]
    content_type: str | None
    validators: dict[str, str]
    source_relationship: str
    relationship_warnings: list[str]
    event: dict[str, Any]

    @property
    def event_id(self) -> str:
        return event_id(self.event)

    @property
    def source_origin(self) -> str:
        return origin_of(self.document_url)


class StoringConsumer:
    """Persistent OpenAjang 0.1 storing consumer backed by a JSON state file."""

    def __init__(
        self,
        state_path: str | Path,
        *,
        allow_private_ips: bool = False,
        timeout_ms: int = 10000,
        max_bytes: int = 1048576,
        max_redirects: int = 5,
        now: str | dt.datetime | None = None,
    ) -> None:
        self.state_path = Path(state_path)
        self.allow_private_ips = allow_private_ips
        self.timeout_ms = timeout_ms
        self.max_bytes = max_bytes
        self.max_redirects = max_redirects
        self.now_dt = _parse_now(now)
        self.now_iso = _format_iso_utc(self.now_dt)

    def _load_state(self) -> dict[str, Any]:
        if not self.state_path.exists():
            return {"version": 1, "events": {}}
        raw = self.state_path.read_text(encoding="utf-8")
        if not raw.strip():
            return {"version": 1, "events": {}}
        import json

        data = json.loads(raw)
        if not isinstance(data, dict) or not isinstance(data.get("events"), dict):
            return {"version": 1, "events": {}}
        return data

    def _save_state(self, state: dict[str, Any]) -> None:
        import json

        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        payload = json.dumps(state, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
        fd, tmp_name = tempfile.mkstemp(
            dir=str(self.state_path.parent),
            prefix=".openajang-state-",
            suffix=".tmp",
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(payload)
            os.replace(tmp_name, self.state_path)
        except BaseException:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise

    def _http_get(
        self,
        url: str,
        *,
        accept: str | None = None,
        if_none_match: str | None = None,
        if_modified_since: str | None = None,
    ) -> FetchResult:
        return fetch(
            url,
            allow_private_ips=self.allow_private_ips,
            timeout_ms=self.timeout_ms,
            max_bytes=self.max_bytes,
            max_redirects=self.max_redirects,
            accept=accept,
            if_none_match=if_none_match,
            if_modified_since=if_modified_since,
        )

    def _resolve_url_to_candidate(
        self,
        supplied_url: str,
        *,
        require_json_only: bool = False,
        force_html_discovery: bool = False,
    ) -> _ResolvedCandidate:
        norm_supplied = validate_and_normalize_url(supplied_url)
        accept = (
            f"{MEDIA_TYPE}, application/json"
            if require_json_only
            else f"{MEDIA_TYPE}, application/json, text/html;q=0.9, application/xhtml+xml;q=0.9"
        )
        res = self._http_get(norm_supplied, accept=accept)
        if res.status != 200:
            raise FetchError("http-error", f"HTTP {res.status}")

        essence = _media_type_essence(res.content_type)
        if essence in _HTML_TYPES and not require_json_only:
            return self._discover_from_html_response(norm_supplied, res)
        if force_html_discovery:
            raise FetchError(
                "invalid-content-type",
                f"Expected HTML content type for rediscovery, got {essence or 'none'}",
            )
        if essence in _JSON_EVENT_TYPES:
            event = _parse_and_validate_event(res.body, res.content_type)
            rel, warnings = _classify_source_relationship(
                event,
                via_discovery=False,
                final_fetched_url=res.url,
                canonical_url=None,
            )
            return _ResolvedCandidate(
                supplied_url=norm_supplied,
                final_fetched_url=res.url,
                document_url=res.url,
                retained_event_page_url=None,
                via_discovery=False,
                redirect_history=list(res.redirect_history),
                content_type=res.content_type,
                validators=dict(res.validators),
                source_relationship=rel,
                relationship_warnings=warnings,
                event=event,
            )
        raise FetchError(
            "invalid-content-type",
            f"Unsupported content type: {essence or 'none'}",
        )

    def _discover_from_html_response(
        self,
        supplied_url: str,
        html_res: FetchResult,
    ) -> _ResolvedCandidate:
        html_text = _decode_html_body(html_res.body, html_res.content_type)
        try:
            discovered_url = discover_openajang_url(
                html_text,
                html_res.url,
                max_bytes=self.max_bytes,
            )
        except OpenAjangDiscoveryError as exc:
            raise _map_discovery_error(exc) from exc

        if discovered_url is None:
            raise FetchError("no-discovery-link", "No OpenAjang alternate link found in HTML head")

        canonical_url = _extract_canonical_url(html_text, html_res.url)
        json_res = self._http_get(discovered_url, accept=f"{MEDIA_TYPE}, application/json")
        if json_res.status != 200:
            raise FetchError("http-error", f"HTTP {json_res.status} fetching discovered document")
        event = _parse_and_validate_event(json_res.body, json_res.content_type)
        rel, warnings = _classify_source_relationship(
            event,
            via_discovery=True,
            final_fetched_url=html_res.url,
            canonical_url=canonical_url,
        )
        return _ResolvedCandidate(
            supplied_url=supplied_url,
            final_fetched_url=html_res.url,
            document_url=json_res.url,
            retained_event_page_url=html_res.url,
            via_discovery=True,
            redirect_history=list(html_res.redirect_history) + list(json_res.redirect_history),
            content_type=json_res.content_type,
            validators=dict(json_res.validators),
            source_relationship=rel,
            relationship_warnings=warnings,
            event=event,
        )

    def _build_record(
        self,
        candidate: _ResolvedCandidate,
        *,
        existing: dict[str, Any] | None = None,
        publisher_warnings: list[str] | None = None,
    ) -> dict[str, Any]:
        ev = candidate.event
        venue_name, venue_status = _venue_info(ev)
        status = str(ev.get("status"))
        return {
            "eventId": candidate.event_id,
            "event": ev,
            "title": ev.get("title"),
            "status": status,
            "venueName": venue_name,
            "venueStatus": venue_status,
            "stale": False,
            "removed": False,
            "cancelled": status == "cancelled",
            "sourceRelationship": candidate.source_relationship,
            "relationshipWarnings": list(candidate.relationship_warnings),
            "publisherWarnings": list(publisher_warnings or []),
            "provenance": {
                "suppliedUrl": candidate.supplied_url,
                "finalFetchedUrl": candidate.final_fetched_url,
                "documentUrl": candidate.document_url,
                "retainedEventPageUrl": candidate.retained_event_page_url,
                "declaredEventUrl": ev.get("url"),
                "sourceOrigin": candidate.source_origin,
                "viaDiscovery": candidate.via_discovery,
                "redirectHistory": list(candidate.redirect_history),
                "contentType": candidate.content_type,
                "retrievedAt": self.now_iso,
            },
            "feedProvenance": list(existing.get("feedProvenance") or []) if existing else [],
            "validators": dict(candidate.validators),
            "conflicts": list(existing.get("conflicts") or []) if existing else [],
        }

    def _continuity_confirmed(
        self,
        existing: dict[str, Any],
        candidate: _ResolvedCandidate,
    ) -> bool:
        prov = existing.get("provenance") or {}
        existing_doc_url = prov.get("documentUrl")
        existing_origin = prov.get("sourceOrigin")
        if existing_origin == candidate.source_origin and existing_doc_url == candidate.document_url:
            return True
        if existing_doc_url and existing_doc_url in candidate.redirect_history:
            return True
        return False

    def _record_conflict(
        self,
        record: dict[str, Any],
        *,
        kind: str,
        candidate_url: str,
        candidate_event_id: str,
        candidate_origin: str,
        reason: str,
    ) -> dict[str, Any]:
        conflict = {
            "kind": kind,
            "candidateUrl": candidate_url,
            "candidateEventId": candidate_event_id,
            "candidateOrigin": candidate_origin,
            "detectedAt": self.now_iso,
            "reason": reason,
        }
        record.setdefault("conflicts", []).append(conflict)
        return conflict

    def _import_error(self, code: str, message: str) -> dict[str, Any]:
        return {
            "ok": False,
            "outcome": "error",
            "eventId": None,
            "title": None,
            "status": None,
            "venueName": None,
            "actionLabel": None,
            "registrationSuppressed": False,
            "viaDiscovery": False,
            "documentUrl": None,
            "finalFetchedUrl": None,
            "declaredEventUrl": None,
            "sourceOrigin": None,
            "sourceRelationship": None,
            "relationshipWarnings": [],
            "redirectHistory": [],
            "validators": {},
            "contentType": None,
            "replaced": False,
            "errorCode": code,
            "errorMessage": message,
        }

    def import_url(self, url: str) -> dict[str, Any]:
        try:
            candidate = self._resolve_url_to_candidate(url)
        except FetchError as exc:
            return self._import_error(exc.code, exc.message)

        state = self._load_state()
        events = state["events"]
        eid = candidate.event_id
        existing = events.get(eid)

        if existing is not None:
            if not self._continuity_confirmed(existing, candidate):
                self._record_conflict(
                    existing,
                    kind="unverified-source",
                    candidate_url=candidate.document_url,
                    candidate_event_id=eid,
                    candidate_origin=candidate.source_origin,
                    reason="Competing origin without confirmed continuity from stored source",
                )
                self._save_state(state)
                ev = existing["event"]
                action_label, suppressed = compute_action_policy(
                    ev, self.now_dt, removed=bool(existing.get("removed"))
                )
                prov = existing["provenance"]
                return {
                    "ok": True,
                    "outcome": "conflict-unverified-source",
                    "eventId": eid,
                    "title": existing.get("title"),
                    "status": existing.get("status"),
                    "venueName": existing.get("venueName"),
                    "actionLabel": action_label,
                    "registrationSuppressed": suppressed,
                    "viaDiscovery": bool(prov.get("viaDiscovery")),
                    "documentUrl": prov.get("documentUrl"),
                    "finalFetchedUrl": prov.get("finalFetchedUrl"),
                    "declaredEventUrl": prov.get("declaredEventUrl"),
                    "sourceOrigin": prov.get("sourceOrigin"),
                    "sourceRelationship": existing.get("sourceRelationship"),
                    "relationshipWarnings": list(existing.get("relationshipWarnings") or []),
                    "redirectHistory": list(prov.get("redirectHistory") or []),
                    "validators": dict(existing.get("validators") or {}),
                    "contentType": prov.get("contentType"),
                    "replaced": False,
                    "errorCode": None,
                    "errorMessage": None,
                }

            cmp = compare_event_revisions(existing["event"], candidate.event)
            pub_warnings = ["non-advancing-updated-at"] if (cmp.changed and cmp.stale_updated_at) else []
            record = self._build_record(candidate, existing=existing, publisher_warnings=pub_warnings)
            if not candidate.via_discovery and (existing.get("provenance") or {}).get("viaDiscovery"):
                old_prov = existing["provenance"]
                record["provenance"]["viaDiscovery"] = True
                record["provenance"]["finalFetchedUrl"] = old_prov.get("finalFetchedUrl")
                record["provenance"]["retainedEventPageUrl"] = old_prov.get("retainedEventPageUrl")
                record["sourceRelationship"] = existing.get("sourceRelationship")
                record["relationshipWarnings"] = list(existing.get("relationshipWarnings") or [])
            events[eid] = record
            self._save_state(state)
            outcome = "updated"
        else:
            record = self._build_record(candidate)
            events[eid] = record
            self._save_state(state)
            outcome = "imported"

        action_label, suppressed = compute_action_policy(candidate.event, self.now_dt)
        prov = record["provenance"]
        return {
            "ok": True,
            "outcome": outcome,
            "eventId": eid,
            "title": record["title"],
            "status": record["status"],
            "venueName": record["venueName"],
            "actionLabel": action_label,
            "registrationSuppressed": suppressed,
            "viaDiscovery": bool(prov["viaDiscovery"]),
            "documentUrl": prov["documentUrl"],
            "finalFetchedUrl": prov["finalFetchedUrl"],
            "declaredEventUrl": prov["declaredEventUrl"],
            "sourceOrigin": prov["sourceOrigin"],
            "sourceRelationship": record["sourceRelationship"],
            "relationshipWarnings": list(record["relationshipWarnings"]),
            "redirectHistory": list(prov["redirectHistory"]),
            "validators": dict(record["validators"]),
            "contentType": prov["contentType"],
            "replaced": True,
            "errorCode": None,
            "errorMessage": None,
        }

    def _refresh_response(
        self,
        record: dict[str, Any],
        *,
        ok: bool = True,
        outcome: str,
        http_status: int | None,
        replaced: bool,
        material_change: bool,
        notify: bool,
        rediscovered: bool = False,
        publisher_warnings: list[str] | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
    ) -> dict[str, Any]:
        ev = record["event"]
        removed = bool(record.get("removed"))
        action_label, suppressed = compute_action_policy(ev, self.now_dt, removed=removed)
        prov = record.get("provenance") or {}
        return {
            "ok": ok,
            "outcome": outcome,
            "eventId": record["eventId"],
            "httpStatus": http_status,
            "replaced": replaced,
            "materialChange": material_change,
            "notify": notify,
            "stale": bool(record.get("stale")),
            "removed": removed,
            "cancelled": bool(record.get("cancelled")),
            "rediscovered": rediscovered,
            "status": record.get("status"),
            "venueName": record.get("venueName"),
            "actionLabel": action_label,
            "registrationSuppressed": suppressed,
            "documentUrl": prov.get("documentUrl"),
            "sourceOrigin": prov.get("sourceOrigin"),
            "validators": dict(record.get("validators") or {}),
            "publisherWarnings": list(
                publisher_warnings if publisher_warnings is not None else (record.get("publisherWarnings") or [])
            ),
            "errorCode": error_code,
            "errorMessage": error_message,
        }

    def _apply_same_source_200(
        self,
        record: dict[str, Any],
        *,
        new_event: dict[str, Any],
        document_url: str,
        redirect_history: list[str],
        content_type: str | None,
        validators: dict[str, str],
        final_fetched_url: str | None = None,
        retained_event_page_url: str | None = None,
        source_relationship: str | None = None,
        relationship_warnings: list[str] | None = None,
        outcome_if_changed: str = "updated",
        outcome_if_unchanged: str = "unchanged-rebuild",
        rediscovered: bool = False,
        http_status: int = 200,
    ) -> dict[str, Any]:
        cmp = compare_event_revisions(record["event"], new_event)
        prov = record["provenance"]
        prov["documentUrl"] = document_url
        prov["sourceOrigin"] = origin_of(document_url)
        prov["redirectHistory"] = list(redirect_history)
        prov["contentType"] = content_type
        prov["retrievedAt"] = self.now_iso
        prov["declaredEventUrl"] = new_event.get("url")
        if final_fetched_url is not None:
            prov["finalFetchedUrl"] = final_fetched_url
        if retained_event_page_url is not None:
            prov["retainedEventPageUrl"] = retained_event_page_url
        if source_relationship is not None:
            record["sourceRelationship"] = source_relationship
        if relationship_warnings is not None:
            record["relationshipWarnings"] = list(relationship_warnings)

        record["validators"] = dict(validators)
        record["stale"] = False

        if not cmp.changed and not rediscovered:
            record["publisherWarnings"] = []
            return self._refresh_response(
                record,
                outcome=outcome_if_unchanged,
                http_status=http_status,
                replaced=False,
                material_change=False,
                notify=False,
                rediscovered=False,
                publisher_warnings=[],
            )

        venue_name, venue_status = _venue_info(new_event)
        status = str(new_event.get("status"))
        record["event"] = new_event
        record["title"] = new_event.get("title")
        record["status"] = status
        record["venueName"] = venue_name
        record["venueStatus"] = venue_status
        record["removed"] = False
        record["cancelled"] = status == "cancelled"
        pub_warnings = ["non-advancing-updated-at"] if (cmp.changed and cmp.stale_updated_at) else []
        record["publisherWarnings"] = pub_warnings
        return self._refresh_response(
            record,
            outcome=outcome_if_changed,
            http_status=http_status,
            replaced=True,
            material_change=cmp.changed,
            notify=cmp.changed,
            rediscovered=rediscovered,
            publisher_warnings=pub_warnings,
        )

    def refresh(self, target_event_id: str, *, candidate_url: str | None = None) -> dict[str, Any]:
        state = self._load_state()
        record = state["events"].get(target_event_id)
        if record is None:
            return {
                "ok": False,
                "outcome": "not-stored",
                "eventId": target_event_id,
                "httpStatus": None,
                "replaced": False,
                "materialChange": False,
                "notify": False,
                "stale": False,
                "removed": False,
                "cancelled": False,
                "rediscovered": False,
                "status": None,
                "venueName": None,
                "actionLabel": None,
                "registrationSuppressed": False,
                "documentUrl": None,
                "sourceOrigin": None,
                "validators": {},
                "publisherWarnings": [],
                "errorCode": None,
                "errorMessage": f"Event not stored: {target_event_id}",
            }

        if candidate_url is not None:
            return self._refresh_from_candidate_url(state, record, candidate_url)
        return self._refresh_from_stored_source(state, record)

    def _refresh_from_candidate_url(
        self,
        state: dict[str, Any],
        record: dict[str, Any],
        candidate_url: str,
    ) -> dict[str, Any]:
        try:
            candidate = self._resolve_url_to_candidate(candidate_url)
        except FetchError as exc:
            record["stale"] = True
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="retained-on-error",
                http_status=None,
                replaced=False,
                material_change=False,
                notify=False,
                error_code=exc.code,
                error_message=exc.message,
            )

        if candidate.event_id != record["eventId"]:
            self._record_conflict(
                record,
                kind="identity",
                candidate_url=candidate.document_url,
                candidate_event_id=candidate.event_id,
                candidate_origin=candidate.source_origin,
                reason="Candidate document carries a different effective Event ID",
            )
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="conflict-identity",
                http_status=200,
                replaced=False,
                material_change=False,
                notify=False,
            )

        if not self._continuity_confirmed(record, candidate):
            self._record_conflict(
                record,
                kind="unverified-source",
                candidate_url=candidate.document_url,
                candidate_event_id=candidate.event_id,
                candidate_origin=candidate.source_origin,
                reason="Competing origin without confirmed continuity from stored source",
            )
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="conflict-unverified-source",
                http_status=200,
                replaced=False,
                material_change=False,
                notify=False,
            )

        result = self._apply_same_source_200(
            record,
            new_event=candidate.event,
            document_url=candidate.document_url,
            redirect_history=candidate.redirect_history,
            content_type=candidate.content_type,
            validators=candidate.validators,
            final_fetched_url=candidate.final_fetched_url,
            retained_event_page_url=candidate.retained_event_page_url,
            source_relationship=candidate.source_relationship,
            relationship_warnings=candidate.relationship_warnings,
            http_status=200,
        )
        self._save_state(state)
        return result

    def _refresh_from_stored_source(
        self,
        state: dict[str, Any],
        record: dict[str, Any],
    ) -> dict[str, Any]:
        prov = record["provenance"]
        doc_url = prov["documentUrl"]
        stored_validators = record.get("validators") or {}
        if_none_match = stored_validators.get("etag")
        if_modified_since = stored_validators.get("lastModified")
        sent_conditional = bool(if_none_match or if_modified_since)

        try:
            res = self._http_get(
                doc_url,
                accept=f"{MEDIA_TYPE}, application/json",
                if_none_match=if_none_match,
                if_modified_since=if_modified_since,
            )
        except FetchError as exc:
            record["stale"] = True
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="retained-on-error",
                http_status=None,
                replaced=False,
                material_change=False,
                notify=False,
                error_code=exc.code,
                error_message=exc.message,
            )

        if res.status == 304:
            if not sent_conditional:
                record["stale"] = True
                self._save_state(state)
                return self._refresh_response(
                    record,
                    outcome="retained-on-error",
                    http_status=304,
                    replaced=False,
                    material_change=False,
                    notify=False,
                    error_code="http-error",
                    error_message="Unsolicited 304 Not Modified without conditional headers",
                )
            merged = dict(stored_validators)
            merged.update(res.validators)
            record["validators"] = merged
            record["stale"] = False
            prov["retrievedAt"] = self.now_iso
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="unchanged",
                http_status=304,
                replaced=False,
                material_change=False,
                notify=False,
            )

        if res.status == 200:
            try:
                new_event = _parse_and_validate_event(res.body, res.content_type)
            except FetchError as exc:
                record["stale"] = True
                self._save_state(state)
                return self._refresh_response(
                    record,
                    outcome="retained-on-error",
                    http_status=200,
                    replaced=False,
                    material_change=False,
                    notify=False,
                    error_code=exc.code,
                    error_message=exc.message,
                )

            new_eid = event_id(new_event)
            if new_eid != record["eventId"]:
                self._record_conflict(
                    record,
                    kind="identity",
                    candidate_url=res.url,
                    candidate_event_id=new_eid,
                    candidate_origin=origin_of(res.url),
                    reason="Refreshed document carries a different effective Event ID",
                )
                self._save_state(state)
                return self._refresh_response(
                    record,
                    outcome="conflict-identity",
                    http_status=200,
                    replaced=False,
                    material_change=False,
                    notify=False,
                )

            result = self._apply_same_source_200(
                record,
                new_event=new_event,
                document_url=res.url,
                redirect_history=res.redirect_history,
                content_type=res.content_type,
                validators=res.validators,
                http_status=200,
            )
            self._save_state(state)
            return result

        if res.status == 404:
            return self._handle_404_rediscovery(state, record)

        if res.status == 410:
            record["removed"] = True
            record["cancelled"] = False
            record["stale"] = False
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="gone",
                http_status=410,
                replaced=False,
                material_change=False,
                notify=False,
            )

        record["stale"] = True
        self._save_state(state)
        return self._refresh_response(
            record,
            outcome="retained-on-error",
            http_status=res.status,
            replaced=False,
            material_change=False,
            notify=False,
            error_code="http-error",
            error_message=f"HTTP {res.status}",
        )

    def _handle_404_rediscovery(
        self,
        state: dict[str, Any],
        record: dict[str, Any],
    ) -> dict[str, Any]:
        retained_page_url = (record.get("provenance") or {}).get("retainedEventPageUrl")
        if not retained_page_url:
            record["stale"] = True
            record["cancelled"] = False
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="not-found",
                http_status=404,
                replaced=False,
                material_change=False,
                notify=False,
                rediscovered=False,
                error_code="http-error",
                error_message="HTTP 404 Not Found",
            )

        try:
            candidate = self._resolve_url_to_candidate(
                retained_page_url,
                force_html_discovery=True,
            )
        except FetchError as exc:
            record["stale"] = True
            record["cancelled"] = False
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="not-found",
                http_status=404,
                replaced=False,
                material_change=False,
                notify=False,
                rediscovered=False,
                error_code=exc.code,
                error_message=exc.message,
            )

        if candidate.event_id != record["eventId"]:
            self._record_conflict(
                record,
                kind="identity",
                candidate_url=candidate.document_url,
                candidate_event_id=candidate.event_id,
                candidate_origin=candidate.source_origin,
                reason="Rediscovered document carries a different effective Event ID",
            )
            self._save_state(state)
            return self._refresh_response(
                record,
                outcome="conflict-identity",
                http_status=404,
                replaced=False,
                material_change=False,
                notify=False,
                rediscovered=False,
            )

        result = self._apply_same_source_200(
            record,
            new_event=candidate.event,
            document_url=candidate.document_url,
            redirect_history=candidate.redirect_history,
            content_type=candidate.content_type,
            validators=candidate.validators,
            final_fetched_url=candidate.final_fetched_url,
            retained_event_page_url=candidate.retained_event_page_url,
            source_relationship=candidate.source_relationship,
            relationship_warnings=candidate.relationship_warnings,
            outcome_if_changed="rediscovered",
            outcome_if_unchanged="rediscovered",
            rediscovered=True,
            http_status=200,
        )
        self._save_state(state)
        return result

    def _upsert_feed_provenance(
        self,
        record: dict[str, Any],
        *,
        feed_url: str,
        entry_id: str | None,
        entry_updated: str | None,
    ) -> None:
        fps: list[dict[str, Any]] = record.setdefault("feedProvenance", [])
        for existing in fps:
            if existing.get("feedUrl") == feed_url and existing.get("entryId") == entry_id:
                existing["entryUpdated"] = entry_updated
                existing["retrievedAt"] = self.now_iso
                return
        fps.append(
            {
                "feedUrl": feed_url,
                "entryId": entry_id,
                "entryUpdated": entry_updated,
                "retrievedAt": self.now_iso,
            }
        )

    def ingest_feed(self, feed_url: str) -> dict[str, Any]:
        try:
            norm_feed_url = validate_and_normalize_url(feed_url)
            res = self._http_get(
                norm_feed_url,
                accept="application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
            )
        except FetchError as exc:
            return {
                "ok": False,
                "feedUrl": feed_url,
                "entriesSeen": 0,
                "importedIds": [],
                "updatedIds": [],
                "skippedIds": [],
                "conflicts": [],
                "retainedMissingIds": [],
                "errorCode": exc.code,
                "errorMessage": exc.message,
            }

        if res.status != 200:
            return {
                "ok": False,
                "feedUrl": res.url,
                "entriesSeen": 0,
                "importedIds": [],
                "updatedIds": [],
                "skippedIds": [],
                "conflicts": [],
                "retainedMissingIds": [],
                "errorCode": "http-error",
                "errorMessage": f"HTTP {res.status}",
            }

        essence = _media_type_essence(res.content_type)
        if essence not in _ATOM_TYPES:
            return {
                "ok": False,
                "feedUrl": res.url,
                "entriesSeen": 0,
                "importedIds": [],
                "updatedIds": [],
                "skippedIds": [],
                "conflicts": [],
                "retainedMissingIds": [],
                "errorCode": "invalid-content-type",
                "errorMessage": f"Expected Atom/XML content type, got {essence or 'none'}",
            }

        if _XML_FORBIDDEN_DECL_RE.search(res.body):
            return {
                "ok": False,
                "feedUrl": res.url,
                "entriesSeen": 0,
                "importedIds": [],
                "updatedIds": [],
                "skippedIds": [],
                "conflicts": [],
                "retainedMissingIds": [],
                "errorCode": "invalid-document",
                "errorMessage": "DOCTYPE and ENTITY declarations are forbidden in Atom feeds",
            }

        try:
            root = ET.fromstring(res.body)
        except ET.ParseError as exc:
            return {
                "ok": False,
                "feedUrl": res.url,
                "entriesSeen": 0,
                "importedIds": [],
                "updatedIds": [],
                "skippedIds": [],
                "conflicts": [],
                "retainedMissingIds": [],
                "errorCode": "invalid-document",
                "errorMessage": f"Invalid Atom XML: {exc}",
            }

        if root.tag != f"{_ATOM_NS}feed":
            return {
                "ok": False,
                "feedUrl": res.url,
                "entriesSeen": 0,
                "importedIds": [],
                "updatedIds": [],
                "skippedIds": [],
                "conflicts": [],
                "retainedMissingIds": [],
                "errorCode": "invalid-document",
                "errorMessage": "Root element is not an Atom 1.0 <feed>",
            }

        feed_url_final = res.url
        entries = root.findall(f"{_ATOM_NS}entry")
        state = self._load_state()
        events = state["events"]

        imported_ids: list[str] = []
        updated_ids: list[str] = []
        skipped_ids: list[str] = []
        conflicts: list[dict[str, Any]] = []
        seen_event_ids: set[str] = set()

        for entry in entries:
            id_el = entry.find(f"{_ATOM_NS}id")
            upd_el = entry.find(f"{_ATOM_NS}updated")
            entry_id = id_el.text.strip() if (id_el is not None and id_el.text) else None
            entry_updated = upd_el.text.strip() if (upd_el is not None and upd_el.text) else None

            doc_urls: set[str] = set()
            link_error: FetchError | None = None
            for link in entry.findall(f"{_ATOM_NS}link"):
                rel_tokens = (link.get("rel") or "").lower().split()
                link_type = _media_type_essence(link.get("type"))
                href = link.get("href")
                # Strictly require rel="alternate" AND type="application/vnd.openajang+json".
                if "alternate" in rel_tokens and link_type == MEDIA_TYPE and href:
                    try:
                        doc_urls.add(resolve_and_validate_reference(href, feed_url_final))
                    except FetchError as exc:
                        link_error = exc

            if link_error is not None:
                conflicts.append(
                    {
                        "entryId": entry_id,
                        "kind": link_error.code,
                        "reason": link_error.message,
                    }
                )
                if entry_id:
                    skipped_ids.append(entry_id)
                continue

            if not doc_urls:
                if entry_id:
                    skipped_ids.append(entry_id)
                continue

            if len(doc_urls) > 1:
                conflicts.append(
                    {
                        "entryId": entry_id,
                        "kind": "ambiguous-links",
                        "reason": "Entry has multiple distinct OpenAjang alternate links",
                    }
                )
                if entry_id:
                    skipped_ids.append(entry_id)
                continue

            doc_url = next(iter(doc_urls))
            try:
                candidate = self._resolve_url_to_candidate(doc_url, require_json_only=True)
            except FetchError as exc:
                conflicts.append(
                    {
                        "entryId": entry_id,
                        "url": doc_url,
                        "kind": exc.code,
                        "reason": exc.message,
                    }
                )
                skipped_ids.append(entry_id or doc_url)
                continue

            eid = candidate.event_id
            if entry_id and eid != entry_id:
                conflict = {
                    "kind": "identity",
                    "candidateUrl": candidate.document_url,
                    "candidateEventId": eid,
                    "candidateOrigin": candidate.source_origin,
                    "detectedAt": self.now_iso,
                    "reason": "Feed entry id does not match document effective Event ID",
                }
                conflicts.append(conflict)
                if entry_id in events:
                    events[entry_id].setdefault("conflicts", []).append(conflict)
                skipped_ids.append(entry_id)
                continue

            seen_event_ids.add(eid)
            existing = events.get(eid)

            if existing is None:
                record = self._build_record(candidate)
                self._upsert_feed_provenance(
                    record,
                    feed_url=feed_url_final,
                    entry_id=entry_id,
                    entry_updated=entry_updated,
                )
                events[eid] = record
                imported_ids.append(eid)
                continue

            if not self._continuity_confirmed(existing, candidate):
                c = self._record_conflict(
                    existing,
                    kind="unverified-source",
                    candidate_url=candidate.document_url,
                    candidate_event_id=eid,
                    candidate_origin=candidate.source_origin,
                    reason="Feed entry points to competing origin without confirmed continuity",
                )
                conflicts.append(c)
                skipped_ids.append(eid)
                continue

            cmp = compare_event_revisions(existing["event"], candidate.event)
            pub_warnings = ["non-advancing-updated-at"] if (cmp.changed and cmp.stale_updated_at) else []
            record = self._build_record(candidate, existing=existing, publisher_warnings=pub_warnings)
            if (existing.get("provenance") or {}).get("viaDiscovery"):
                old_prov = existing["provenance"]
                record["provenance"]["viaDiscovery"] = True
                record["provenance"]["finalFetchedUrl"] = old_prov.get("finalFetchedUrl")
                record["provenance"]["retainedEventPageUrl"] = old_prov.get("retainedEventPageUrl")
                record["sourceRelationship"] = existing.get("sourceRelationship")
                record["relationshipWarnings"] = list(existing.get("relationshipWarnings") or [])
            self._upsert_feed_provenance(
                record,
                feed_url=feed_url_final,
                entry_id=entry_id,
                entry_updated=entry_updated,
            )
            events[eid] = record
            if cmp.changed:
                updated_ids.append(eid)
            else:
                skipped_ids.append(eid)

        # Disappearance rule: keep events previously discovered via this feed untouched.
        retained_missing_ids: list[str] = []
        for eid, record in sorted(events.items()):
            fps = record.get("feedProvenance") or []
            if any(fp.get("feedUrl") == feed_url_final for fp in fps) and eid not in seen_event_ids:
                retained_missing_ids.append(eid)

        self._save_state(state)
        return {
            "ok": True,
            "feedUrl": feed_url_final,
            "entriesSeen": len(entries),
            "importedIds": imported_ids,
            "updatedIds": updated_ids,
            "skippedIds": skipped_ids,
            "conflicts": conflicts,
            "retainedMissingIds": retained_missing_ids,
            "errorCode": None,
            "errorMessage": None,
        }

    def inspect(self, target_event_id: str) -> dict[str, Any]:
        state = self._load_state()
        record = state["events"].get(target_event_id)
        if record is None:
            return {
                "ok": True,
                "found": False,
                "eventId": target_event_id,
            }

        ev = record["event"]
        removed = bool(record.get("removed"))
        action_label, suppressed = compute_action_policy(ev, self.now_dt, removed=removed)
        prev_starts = ev.get("previous_starts_at")
        return {
            "ok": True,
            "found": True,
            "eventId": record["eventId"],
            "title": ev.get("title"),
            "status": ev.get("status"),
            "startsAt": ev.get("starts_at"),
            "endsAt": ev.get("ends_at"),
            "previousStartsAt": list(prev_starts) if isinstance(prev_starts, list) else [],
            "updatedAt": ev.get("updated_at"),
            "venueName": record.get("venueName"),
            "venueStatus": record.get("venueStatus"),
            "registrationUrl": _registration_url(ev),
            "actionLabel": action_label,
            "registrationSuppressed": suppressed,
            "stale": bool(record.get("stale")),
            "removed": removed,
            "cancelled": bool(record.get("cancelled")),
            "sourceRelationship": record.get("sourceRelationship"),
            "relationshipWarnings": list(record.get("relationshipWarnings") or []),
            "provenance": dict(record.get("provenance") or {}),
            "feedProvenance": list(record.get("feedProvenance") or []),
            "validators": dict(record.get("validators") or {}),
            "conflicts": list(record.get("conflicts") or []),
        }
