"""Regression tests for the OpenAjang working draft, all local/offline."""
import copy
import json
import re
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from openajang import (
    MEDIA_TYPE,
    SCHEMA_ID,
    OpenAjangDiscoveryError,
    OpenAjangValidationError,
    event_id,
    is_full_date,
    is_valid_url,
    parse_json_strict,
    parse_stamp,
    validate,
    validate_for_consumer,
)
from openajang.adapters import registration_action, to_jscalendar, to_schema_org
from openajang.discovery import (
    discover_openajang_url,
    extract_head_links,
    normalize_discovery_url,
    refresh_decision,
)

ROOT = Path(__file__).resolve().parents[1]
FILES = sorted((ROOT / "examples").glob("*.openajang.json"))


def baseline():
    return {
        "$schema": SCHEMA_ID,
        "openajang": "0.1",
        "type": "event",
        "id": "urn:uuid:514f2697-c7d6-4fa0-975b-8c682a5dcf87",
        "url": "https://example.org/events/build-night-2026",
        "title": "Community Build Night",
        "status": "scheduled",
        "starts_at": "2026-11-14T18:00:00+08:00",
        "ends_at": "2026-11-14T20:00:00+08:00",
        "organizer": {"name": "Example Community"},
        "location": {"type": "physical", "physical": {"name": "Community Hall"}},
        "registration": {
            "required": True,
            "status": "open",
            "url": "https://docs.google.com/forms/d/e/EXAMPLE/viewform",
        },
        "updated_at": "2026-10-29T08:00:00Z",
    }


class Documents(unittest.TestCase):
    def test_all_eight_examples(self):
        self.assertEqual(len(FILES), 8)
        for p in FILES:
            with self.subTest(file=p.name):
                validate(parse_json_strict(p.read_text(encoding="utf-8")))

    def test_extension_free_fallbacks(self):
        for p in FILES:
            with self.subTest(file=p.name):
                d = parse_json_strict(p.read_text(encoding="utf-8"))
                d.pop("extensions", None)
                validate(d)
                self.assertTrue(d.get("description"))

    def test_unknown_properties_ignored_at_all_levels(self):
        d = baseline()
        d["future"] = None
        d["organizer"]["future"] = {"any": None}
        d["location"]["physical"]["future"] = True
        validate(d)

    def test_minimal_fenced_example(self):
        blocks = re.findall(r"```json\n(.*?)\n```", (ROOT / "SPEC.md").read_text(encoding="utf-8"), re.S)
        self.assertGreater(len(blocks), 0)
        for block in blocks:
            validate(parse_json_strict(block))

    def test_required_fields(self):
        for k in ["openajang", "type", "url", "title", "status", "starts_at", "location", "organizer", "updated_at"]:
            with self.subTest(field=k):
                d = baseline()
                d.pop(k)
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)
        d = baseline()
        d.pop("$schema")
        validate(d)

    def test_invalid_scalar_values(self):
        for field, value in [
            ("openajang", "0.2"),
            ("title", " "),
            ("title", None),
            ("type", "Event"),
            ("status", "sold_out"),
            ("$schema", "ftp://example.org/schema/other.json"),
            ("url", "ftp://example.org/a"),
            ("url", "https://user:secret@example.org/a"),
            ("url", "https://example.org:99999/a"),
            ("id", "relative-id"),
            ("time_zone", "Moon/Tranquility"),
            ("language", "en--US"),
        ]:
            with self.subTest(field=field, value=value):
                d = baseline()
                d[field] = value
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)
        d = baseline()
        d["$schema"] = "https://example.org/schema/other.json"
        validate(d)

    def test_strict_json(self):
        for source in [
            '{"title":"a","title":"b"}',
            '{"x":NaN}',
            '{"x":Infinity}',
            '{"x":-Infinity}',
            '{"x":1e400}',
            '{"x":' + "9" * 310 + "}",
            '{"title":"\ud800"}',
        ]:
            with self.subTest(source=source[:30]):
                with self.assertRaises((OpenAjangValidationError, ValueError)):
                    parse_json_strict(source)
        d = baseline()
        d["title"] = "\ud800"
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_uri_syntax(self):
        for value in [
            "https://example.org/<script>",
            "https://example.org/%broken",
            "https://example.org/a#b#c",
            "https://example.org/é",
            "https:example.org/event",
            "https:/example.org/event",
            "https:///event",
            "https://example.org/event\n",
            "https://example.org/%2",
            "https://example.org/%zz",
            "https://example.org%2f/event",
            "https://example.org/a b",
            "https://user:@example.org/event",
            "https://@example.org/event",
            "https://[2001:db8:::1]/event",
        ]:
            with self.subTest(url=value):
                d = baseline()
                d["url"] = value
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)
        for value in [
            "https://example.org/%C3%A9",
            "https://example.org:/event",
            "https://example.org:080/event",
            "https://[2001:db8::1]:443/event",
        ]:
            with self.subTest(url=value):
                d = baseline()
                d["url"] = value
                validate(d)
        for value in ["urn:example:event\n", "urn:example:%zz"]:
            with self.subTest(id=value):
                d = baseline()
                d["id"] = value
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)

    def test_date_rules(self):
        for bad in [
            "2026-02-30",
            "2026-11-14T18:00:00",
            "2026-11-14T18:00:60Z",
            "2026-11-14t18:00:00z",
            "2026-11-14T18:00:00-00:00",
            "2026-11-14T18:00:00+08:99",
        ]:
            with self.subTest(value=bad):
                d = baseline()
                d["starts_at"] = bad
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)
        for end in ["2026-11-14", "2026-11-14T18:00:00+08:00", "2026-11-14T17:00:00+08:00"]:
            d = baseline()
            d["ends_at"] = end
            with self.assertRaises(OpenAjangValidationError):
                validate(d)
        d = baseline()
        d["starts_at"] = d["ends_at"] = "2026-11-14"
        validate(d)
        d["ends_at"] = "2026-11-13"
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_precision_history(self):
        d = baseline()
        d["status"] = "rescheduled"
        d["previous_starts_at"] = ["2026-10-17"]
        validate(d)
        d["previous_starts_at"] = ["2026-11-14T10:00:00Z"]
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d["previous_starts_at"] = ["2026-10-17", "2026-10-17"]
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d.pop("previous_starts_at")
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_microsecond_precision_and_cap(self):
        d = baseline()
        d["starts_at"] = "2026-11-14T10:00:00.000001Z"
        d["ends_at"] = "2026-11-14T10:00:00.000002Z"
        validate(d)
        self.assertGreater(parse_stamp(d["ends_at"]), parse_stamp(d["starts_at"]))
        d["ends_at"] = "2026-11-14T10:00:00.000001Z"
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d["starts_at"] = "2026-11-14T10:00:00.0000001Z"
        d["ends_at"] = "2026-11-14T10:00:00.0000002Z"
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_year_boundary_offsets(self):
        d = baseline()
        d["starts_at"] = "0001-01-01T00:00:00+01:00"
        d["ends_at"] = "0001-01-01T00:00:00Z"
        validate(d)
        d["starts_at"] = "9999-12-31T23:59:59Z"
        d["ends_at"] = "9999-12-31T23:59:59-01:00"
        validate(d)

    def test_location_rules(self):
        cases = [
            {"type": "physical", "physical": {}},
            {"type": "virtual", "virtual": {"status": "confirmed"}},
            {"type": "virtual", "virtual": {"url": "https://example.org/info"}, "physical": {"name": "Hall"}},
            {"type": "hybrid", "physical": {"name": "Hall"}},
            {"type": "physical", "physical": {"name": "Hall", "coordinates": {"latitude": 91, "longitude": 0}}},
            {"type": "physical", "physical": {"name": "Hall", "address": {"country": "ZZ"}}},
        ]
        for loc in cases:
            with self.subTest(location=loc):
                d = baseline()
                d["location"] = loc
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)
        d = baseline()
        d["location"] = {"type": "physical", "physical": {"name": "TBA"}}
        validate(d)
        res = validate_for_consumer(d)
        self.assertTrue(res.valid)
        self.assertTrue(any(w.code == "placeholder-venue" for w in res.warnings))
        d = baseline()
        d["location"] = {"type": "physical", "physical": {"status": "to_be_announced", "address": {"country": "PH"}}}
        validate(d)
        for t, loc in [
            ("virtual", {"virtual": {"url": "https://example.org/info"}}),
            ("virtual", {"virtual": {"status": "to_be_announced"}}),
            ("virtual", {"virtual": {"instructions": "Link sent by email"}}),
            ("hybrid", {"physical": {"name": "Hall"}, "virtual": {"url": "https://example.org/info"}}),
        ]:
            d = baseline()
            d["location"] = {"type": t, **loc}
            validate(d)

    def test_co_organizers_and_consumer_validation(self):
        d = baseline()
        d["co_organizers"] = [{"name": "Partner Community", "url": "https://partner.example.org/"}]
        validate(d)
        s = to_schema_org(d).result
        self.assertIsInstance(s["organizer"], list)
        self.assertEqual(len(s["organizer"]), 2)
        j = to_jscalendar(d).result
        self.assertIn("Co-organizers: Partner Community", j["description"])
        self.assertIn("coOrganizer0", j["links"])
        d["co_organizers"] = []
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d["summary"] = ""
        d["tags"] = []
        d["status"] = "cancelled"
        res = validate_for_consumer(d)
        self.assertTrue(res.valid)
        self.assertNotIn("co_organizers", res.event)
        self.assertNotIn("summary", res.event)
        self.assertNotIn("tags", res.event)

    def test_tickets_and_tags(self):
        for amount in ["-1", "01", "1e2", "PHP 10", "1,000", "1."]:
            with self.subTest(amount=amount):
                d = baseline()
                d["tickets"] = [{"id": "general", "name": "General", "price": {"amount": amount, "currency": "PHP"}}]
                with self.assertRaises(OpenAjangValidationError):
                    validate(d)
        d = baseline()
        d["tickets"] = [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}]
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d = baseline()
        d["tags"] = ["Straße", "STRASSE"]
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d = baseline()
        d["tickets"] = [{"id": "free", "name": "Free", "price": {"amount": "0", "currency": "PHP"}}]
        validate(d)
        d["tickets"][0]["price"]["currency"] = "ZZZ"
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_time_windows(self):
        d = baseline()
        d["registration"].update(opens_at="2026-10-01T12:00:00Z", closes_at="2026-10-01T11:00:00Z")
        with self.assertRaises(OpenAjangValidationError):
            validate(d)
        d = baseline()
        d["tickets"] = [{"id": "general", "name": "General", "sales_start": "2026-10-01T12:00:00Z", "sales_end": "2026-10-01T12:00:00Z"}]
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_unsupported_schedule_rejected(self):
        d = baseline()
        d["schedule"] = {"type": "weekly"}
        with self.assertRaises(OpenAjangValidationError):
            validate(d)

    def test_extension_names(self):
        d = baseline()
        d["extensions"] = {"com.example:optional": None}
        validate(d)
        for key in ["private", "a:b:c", ":empty"]:
            d["extensions"] = {key: {}}
            with self.assertRaises(OpenAjangValidationError):
                validate(d)


class LifecycleAndDiscovery(unittest.TestCase):
    def test_registration_labels(self):
        for state, label in [
            ("open", "Register"),
            ("waitlist", "Join waitlist"),
            ("unknown", "View registration"),
            (None, "View registration"),
            ("closed", None),
            ("not_yet_open", None),
        ]:
            d = baseline()
            if state:
                d["registration"]["status"] = state
            else:
                d["registration"].pop("status")
            result = registration_action(d)
            self.assertEqual(result.label if result else None, label)
        for status in ["cancelled", "postponed", "completed"]:
            d = baseline()
            d["status"] = status
            self.assertIsNone(registration_action(d))

    def test_refresh_matrix(self):
        d = baseline()
        new = copy.deepcopy(d)
        new["location"]["physical"]["name"] = "New hall"
        for code, result in [
            (304, "retain"),
            (404, "rediscover-before-removal"),
            (410, "document-removed-not-cancelled"),
            (500, "retain-and-backoff"),
            (503, "retain-and-backoff"),
            (0, "retain-and-backoff"),
        ]:
            self.assertEqual(refresh_decision(code, d), result)
        self.assertEqual(refresh_decision(200, d, new), "replace")
        self.assertEqual(refresh_decision(200, d, new, source_continuity=False), "unverified-source-conflict")
        new["id"] = "urn:uuid:94f699c4-716e-453c-84dd-392a6136ce02"
        self.assertEqual(refresh_decision(200, d, new), "identity-conflict")
        self.assertEqual(refresh_decision(200, d, {}), "retain-invalid")

    def test_discovery(self):
        link = '<link rel="alternate" type="application/vnd.openajang+json" href="event.json">'
        self.assertEqual(
            discover_openajang_url("<head>" + link + "</head>", "https://example.org/events/page"),
            "https://example.org/events/event.json",
        )
        self.assertEqual(
            discover_openajang_url("<head>" + link + link + "</head>", "https://example.org/events/page"),
            "https://example.org/events/event.json",
        )
        self.assertIsNone(discover_openajang_url("<body>" + link + "</body>", "https://example.org/events/page"))
        self.assertIsNone(
            discover_openajang_url('<head><link rel="alternate" type="application/json" href="event.json"></head>', "https://example.org/")
        )
        with self.assertRaises(OpenAjangDiscoveryError):
            discover_openajang_url(
                "<head>" + link + link.replace("event.json", "other.json") + "</head>",
                "https://example.org/events/page",
            )

    def test_base_is_ignored_and_cross_origin_allowed(self):
        html = '<head><base href="https://wrong.example/"><link rel="ALTERNATE" type="APPLICATION/VND.OPENAJANG+JSON" href="event.json"></head>'
        self.assertEqual(
            discover_openajang_url(html, "https://example.org/events/page"),
            "https://example.org/events/event.json",
        )
        self.assertEqual(
            discover_openajang_url(html.replace('href="event.json"', 'href="https://cdn.example.org/event.json"'), "https://example.org/"),
            "https://cdn.example.org/event.json",
        )

    def test_normalization(self):
        self.assertEqual(normalize_discovery_url("HTTPS://EXAMPLE.ORG:443/a/../b#part"), "https://example.org/b")
        self.assertEqual(normalize_discovery_url("https://example.org/a//b"), "https://example.org/a//b")
        self.assertNotEqual(normalize_discovery_url("https://example.org/a"), normalize_discovery_url("https://example.org/a/"))
        self.assertNotEqual(normalize_discovery_url("https://example.org/?a=1&b=2"), normalize_discovery_url("https://example.org/?b=2&a=1"))

    def test_discovery_limits_and_unsafe_urls(self):
        with self.assertRaises(OpenAjangDiscoveryError):
            discover_openajang_url("x" * 1048577, "https://example.org/")
        for target in ["javascript:alert(1)", "https://user:password@example.org/e.json"]:
            with self.assertRaises(OpenAjangDiscoveryError):
                discover_openajang_url(
                    '<head><link rel="alternate" type="application/vnd.openajang+json" href="' + target + '"></head>',
                    "https://example.org/",
                )


class Outputs(unittest.TestCase):
    def test_schema_org_all_examples(self):
        for p in FILES:
            with self.subTest(file=p.name):
                d = parse_json_strict(p.read_text(encoding="utf-8"))
                conv = to_schema_org(d)
                out, notes = conv.result, conv.diagnostics
                self.assertEqual(out["@id"], event_id(d))
                self.assertEqual(out["startDate"], d["starts_at"])
                self.assertNotIn("dateModified", out)
                self.assertTrue(notes)
                for src, tgt in zip(d.get("tickets", []), out.get("offers", [])):
                    self.assertEqual("price" in src, "price" in tgt)

    def test_date_only_declined(self):
        for p in FILES:
            d = parse_json_strict(p.read_text(encoding="utf-8"))
            if is_full_date(d["starts_at"]):
                conv = to_jscalendar(d)
                self.assertIsNone(conv.result)
                self.assertIn("Declined", conv.diagnostics[0])

    def test_timed_js_preserves_instants(self):
        for p in FILES:
            d = parse_json_strict(p.read_text(encoding="utf-8"))
            if not is_full_date(d["starts_at"]):
                out = to_jscalendar(d).result
                self.assertEqual(parse_stamp(out["start"] + "Z"), parse_stamp(d["starts_at"]))
                self.assertEqual(out["uid"], event_id(d))
                seconds = parse_stamp(d["ends_at"]) - parse_stamp(d["starts_at"])
                self.assertEqual(out["duration"], "PT" + format(seconds, "f") + "S")

    def test_jscalendar_ignores_unknown_address_properties(self):
        d = baseline()
        d["location"]["physical"]["address"] = {"locality": "Davao City", "future_property": "THIS IS NOT AN ADDRESS FIELD"}
        out = to_jscalendar(d).result
        self.assertEqual(out["locations"]["venue"]["description"], "Davao City")

    def test_dst_transition_and_fraction(self):
        d = baseline()
        d["starts_at"] = "2026-11-01T01:30:00-04:00"
        d["ends_at"] = "2026-11-01T02:30:00-05:00"
        out = to_jscalendar(d).result
        self.assertEqual(out["duration"], "PT7200S")
        self.assertEqual(out["start"], "2026-11-01T05:30:00")
        d["starts_at"] = "2026-11-14T10:00:00.000001Z"
        d["ends_at"] = "2026-11-14T10:00:00.000002Z"
        out = to_jscalendar(d).result
        self.assertEqual(out["duration"], "PT0.000001S")
        d["starts_at"] = "2026-11-14T10:00:00.0000001Z"
        with self.assertRaises(OpenAjangValidationError):
            to_jscalendar(d)

    def test_postponed_declined_and_cancelled_inactive(self):
        d = baseline()
        d["status"] = "postponed"
        self.assertIsNone(to_jscalendar(d).result)
        d["status"] = "cancelled"
        s = to_schema_org(d).result
        j = to_jscalendar(d).result
        self.assertNotIn("potentialAction", s)
        self.assertNotIn("registration", j["links"])
        self.assertEqual(j["status"], "cancelled")

    def test_unknown_and_closed_registration(self):
        for state in ["closed", "not_yet_open"]:
            d = baseline()
            d["registration"]["status"] = state
            s = to_schema_org(d).result
            j = to_jscalendar(d).result
            self.assertNotIn("potentialAction", s)
            self.assertNotIn("registration", j["links"])
        d = baseline()
        d["registration"]["status"] = "unknown"
        self.assertEqual(to_schema_org(d).result["potentialAction"]["name"], "View registration")

    def test_endless_event_diagnostic(self):
        d = baseline()
        d.pop("ends_at")
        conv = to_jscalendar(d)
        self.assertIsNone(conv.result)
        self.assertTrue(any("unknown end" in n for n in conv.diagnostics))

    def test_party_types_not_invented(self):
        d = baseline()
        d["organizer"] = {"name": "Example Person", "phone": "+63 000 000 0000"}
        out = to_schema_org(d).result
        self.assertNotIn("@type", out["organizer"])
        self.assertEqual(out["organizer"]["telephone"], d["organizer"]["phone"])
        self.assertNotIn("phone", out["organizer"])

    def test_atom_and_rss_links(self):
        ns = {"a": "http://www.w3.org/2005/Atom"}
        feed = ET.parse(ROOT / "examples/directory.atom").getroot()
        entries = feed.findall("a:entry", ns)
        self.assertEqual(len(entries), 8)
        expected = {event_id(parse_json_strict(p.read_text(encoding="utf-8"))) for p in FILES}
        self.assertEqual({e.find("a:id", ns).text for e in entries}, expected)
        for e in entries:
            links = [x for x in e.findall("a:link", ns) if x.get("type") == MEDIA_TYPE]
            self.assertEqual(len(links), 1)
            self.assertTrue(is_valid_url(links[0].get("href")))
            self.assertIsNotNone(e.find("a:updated", ns))
            self.assertIsNotNone(e.find("a:summary", ns))
        rss = ET.parse(ROOT / "examples/directory.rss").getroot()
        items = rss.findall("channel/item")
        self.assertEqual(len(items), 8)
        self.assertEqual({e.find("guid").text for e in items}, expected)

    def test_no_default_cheapest_or_fake_free(self):
        d = parse_json_strict((ROOT / "examples/devcon-8-india-2026.openajang.json").read_text(encoding="utf-8"))
        out = to_schema_org(d).result
        self.assertNotIn("lowPrice", json.dumps(out))
        self.assertEqual(len(out["offers"]), 6)
        d = parse_json_strict((ROOT / "examples/chasing-clouds-2026.openajang.json").read_text(encoding="utf-8"))
        out = to_schema_org(d).result
        self.assertNotIn("price", out["offers"][0])

    def test_museum_date_envelope(self):
        museum = parse_json_strict((ROOT / "examples/chasing-clouds-2026.openajang.json").read_text(encoding="utf-8"))
        self.assertEqual(museum["ends_at"], "2027-02-28")
        self.assertNotIn("schedule", museum)


class PublisherFeed(unittest.TestCase):
    NS = {"a": "http://www.w3.org/2005/Atom"}
    PUB = ROOT / "examples/publisher"

    def entries(self, name):
        feed = ET.parse(self.PUB / name).getroot()
        return feed, {e.find("a:id", self.NS).text: e for e in feed.findall("a:entry", self.NS)}

    def doc(self, entry):
        href = [x for x in entry.findall("a:link", self.NS) if x.get("type") == MEDIA_TYPE]
        self.assertEqual(len(href), 1)
        return parse_json_strict((self.PUB / href[0].get("href").rsplit("/", 1)[1]).read_text(encoding="utf-8"))

    def test_entries_match_validated_documents(self):
        _, entries = self.entries("events.atom")
        self.assertEqual(len(entries), 3)
        for eid, e in entries.items():
            d = validate(self.doc(e))
            self.assertEqual(event_id(d), eid)
            self.assertTrue(any(x.get("type") == "text/html" and x.get("href") == d["url"] for x in e.findall("a:link", self.NS)))

    def test_new_changed_and_cancelled_keep_identity(self):
        bf, before = self.entries("events-before.atom")
        af, after = self.entries("events.atom")
        new = set(after) - set(before)
        self.assertEqual(new, {"https://community.example.org/events/meetup-2027-01"})
        self.assertEqual(set(before) - set(after), set())
        venue = after["https://community.example.org/events/build-night-2026-11"]
        self.assertIn("Venue changed", venue.find("a:summary", self.NS).text)
        cancelled = after["https://community.example.org/events/hack-day-2026-12"]
        self.assertEqual(self.doc(cancelled)["status"], "cancelled")
        self.assertTrue(cancelled.find("a:title", self.NS).text.startswith("Cancelled"))
        for eid in before:
            self.assertGreater(after[eid].find("a:updated", self.NS).text, before[eid].find("a:updated", self.NS).text)
            self.assertEqual(after[eid].find("a:published", self.NS).text, before[eid].find("a:published", self.NS).text)
        self.assertGreater(af.find("a:updated", self.NS).text, bf.find("a:updated", self.NS).text)

    def test_entries_ordered_by_update(self):
        _, entries = self.entries("events.atom")
        stamps = [e.find("a:updated", self.NS).text for e in entries.values()]
        self.assertEqual(stamps, sorted(stamps, reverse=True))

    def test_html_autodiscovery_of_feed(self):
        links = extract_head_links((self.PUB / "index.html").read_text(encoding="utf-8"))
        feeds = [a for a in links if a.get("type") == "application/atom+xml" and "alternate" in a.get("rel", "").split()]
        self.assertEqual([a["href"] for a in feeds], ["/events.atom"])

    def test_missing_entry_is_not_cancellation(self):
        d = parse_json_strict((self.PUB / "hack-day-2026-12.openajang.json").read_text(encoding="utf-8"))
        self.assertEqual(refresh_decision(200, d, d), "replace")
        self.assertEqual(d["status"], "cancelled")


if __name__ == "__main__":
    unittest.main(verbosity=2)
