"""Targeted #42, #6 and #9 boundary and decision-scenario fixtures.

These fixtures live separately from tests/conformance/cases.json so they stay
independent of the validator parity corpus. They exercise local reference
helpers and documentation decisions only; they are not live or independent
interoperability evidence.
"""
import json
from pathlib import Path
from urllib.parse import urlsplit
import unittest

from openajang import (
    OpenAjangValidationError,
    compare_event_revisions,
    event_id,
    is_full_date,
    is_valid_url,
    parse_date,
    parse_json_strict,
    parse_stamp,
    validate,
)
from openajang.adapters import registration_action, to_icalendar, to_jscalendar, to_schema_org
from openajang.discovery import (
    discover_openajang_url,
    normalize_discovery_url,
    refresh_decision,
)

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures"


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_doc(path):
    return parse_json_strict(path.read_text(encoding="utf-8"))


class RepresentabilityTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / "representability"
        self.matrix = load_json(self.directory / "matrix.json")
        self.rows = {row["id"]: row for row in self.matrix["scenarios"]}

    def test_matrix_covers_review_scenarios(self):
        expected = {
            "date-known-hours-unpublished",
            "conference-next-year-exact-dates-unknown",
            "time-date-unknown-after-postponement",
            "physical-event-venue-tba",
            "attendance-mode-undecided",
            "multi-day-exhibition-varying-hours",
            "reschedule-vs-precision-improvement",
            "new-edition-of-recurring-event",
        }
        self.assertEqual(set(self.rows), expected)
        supported = [row for row in self.rows.values() if row["decision"] == "supported"]
        unsupported = [row for row in self.rows.values() if row["decision"] == "unsupported"]
        self.assertEqual(len(supported), 6)
        self.assertEqual(len(unsupported), 2)
        for row in supported:
            self.assertTrue((self.directory / row["fixture"]).is_file(), row["id"])
        for row in unsupported:
            self.assertTrue(row.get("reason"), row["id"])
            self.assertTrue(row.get("fixtures"), row["id"])
            for fixture in row["fixtures"]:
                self.assertTrue((self.directory / fixture).is_file(), row["id"])

    def test_supported_fixtures_validate(self):
        for row in self.rows.values():
            if row["decision"] != "supported":
                continue
            with self.subTest(scenario=row["id"]):
                doc = load_doc(self.directory / row["fixture"])
                validate(doc)

    def test_unsupported_fixtures_are_rejected(self):
        for row in self.rows.values():
            if row["decision"] != "unsupported":
                continue
            for fixture in row["fixtures"]:
                with self.subTest(fixture=fixture):
                    doc = load_doc(self.directory / fixture)
                    with self.assertRaises(OpenAjangValidationError):
                        validate(doc)

    def test_date_only_and_date_envelope_fallbacks(self):
        date_only = load_doc(self.directory / "supported/date-only.openajang.json")
        self.assertTrue(is_full_date(date_only["starts_at"]))
        self.assertNotIn("ends_at", date_only)
        js = to_jscalendar(date_only)
        self.assertIsNone(js.result)
        self.assertTrue(js.diagnostics[0].startswith("Declined"))
        schema = to_schema_org(date_only).result
        self.assertEqual(schema["startDate"], "2027-05-15")
        self.assertNotIn("endDate", schema)

        envelope = load_doc(self.directory / "supported/date-envelope.openajang.json")
        self.assertTrue(is_full_date(envelope["starts_at"]))
        self.assertTrue(is_full_date(envelope["ends_at"]))
        self.assertLessEqual(parse_date(envelope["starts_at"]), parse_date(envelope["ends_at"]))
        self.assertNotIn("schedule", envelope)
        self.assertIsNone(to_jscalendar(envelope).result)
        schema = to_schema_org(envelope).result
        self.assertEqual(schema["startDate"], envelope["starts_at"])
        self.assertEqual(schema["endDate"], envelope["ends_at"])

    def test_uncertain_venue_and_postponement(self):
        venue = load_doc(self.directory / "supported/physical-venue-tba.openajang.json")
        physical = venue["location"]["physical"]
        self.assertEqual(physical["status"], "to_be_announced")
        self.assertNotIn("name", physical)
        notes = to_schema_org(venue).diagnostics
        self.assertTrue(any("venue certainty" in note.lower() for note in notes))

        postponed = load_doc(self.directory / "supported/postponed.openajang.json")
        self.assertEqual(postponed["status"], "postponed")
        self.assertIn("starts_at", postponed)
        self.assertNotIn("previous_starts_at", postponed)
        self.assertIsNone(registration_action(postponed))
        self.assertIsNone(to_jscalendar(postponed).result)
        schema = to_schema_org(postponed).result
        self.assertNotIn("potentialAction", schema)

    def test_precision_refinement_is_not_a_reschedule(self):
        row = self.rows["reschedule-vs-precision-improvement"]
        refined = load_doc(self.directory / row["fixture"])
        self.assertEqual(refined["status"], "scheduled")
        self.assertNotIn("previous_starts_at", refined)
        self.assertFalse(is_full_date(refined["starts_at"]))
        self.assertEqual(refined["starts_at"][:10], row["prior_date_only"]["starts_at"])
        self.assertNotEqual(refined["starts_at"], row["prior_date_only"]["starts_at"])
        validate(refined)

    def test_new_edition_has_distinct_effective_id(self):
        row = self.rows["new-edition-of-recurring-event"]
        edition = load_doc(self.directory / row["fixture"])
        self.assertEqual(event_id(edition), edition["id"])
        self.assertNotEqual(edition["id"], row["previous_edition_id"])
        self.assertEqual(edition["series"]["id"], "https://example.org/conf/")


class SourceTrustTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / "trust"
        manifest = load_json(self.directory / "scenarios.json")
        self.scenarios = {row["id"]: row for row in manifest["scenarios"]}

    def test_required_worked_scenarios_present(self):
        required = {
            "same-site-github-pages",
            "cross-origin-json-linked-from-event-page",
            "direct-import-third-party-event-url",
            "unauthorized-same-id-copy-altered-registration",
            "host-path-migration-with-continuity",
            "directory-feed-listing-separate-provenance",
        }
        self.assertTrue(required.issubset(self.scenarios))
        for scenario in self.scenarios.values():
            for field in ("expected_source_relationship", "identity_policy", "consumer_decision"):
                self.assertTrue(scenario.get(field), scenario["id"])

    def test_html_discovery_and_cross_origin_relationship(self):
        for scenario_id in (
            "same-site-github-pages",
            "cross-origin-json-linked-from-event-page",
            "direct-import-third-party-event-url",
        ):
            with self.subTest(scenario=scenario_id):
                scenario = self.scenarios[scenario_id]
                discovered = discover_openajang_url(scenario["html"], scenario["event_page_url"])
                self.assertEqual(discovered, scenario["expected_discovered_json_url"])
                doc = load_doc(self.directory / scenario["fixture"])
                validate(doc)
                if discovered is not None:
                    self.assertEqual(
                        normalize_discovery_url(doc["url"]),
                        normalize_discovery_url(scenario["event_page_url"]),
                    )
                    self.assertTrue(is_valid_url(discovered))
        same_site = self.scenarios["same-site-github-pages"]
        cross_origin = self.scenarios["cross-origin-json-linked-from-event-page"]
        self.assertEqual(
            urlsplit(same_site["expected_discovered_json_url"]).hostname,
            urlsplit(same_site["event_page_url"]).hostname,
        )
        self.assertNotEqual(
            urlsplit(cross_origin["expected_discovered_json_url"]).hostname,
            urlsplit(cross_origin["event_page_url"]).hostname,
        )

    def test_direct_import_is_accepted_visibly_as_unverified(self):
        scenario = self.scenarios["direct-import-third-party-event-url"]
        doc = load_doc(self.directory / scenario["fixture"])
        validate(doc)
        self.assertIsNone(discover_openajang_url(scenario["html"], scenario["event_page_url"]))
        self.assertEqual(event_id(doc), "https://example.org/events/community-meetup")
        self.assertNotEqual(urlsplit(scenario["document_url"]).hostname, urlsplit(doc["url"]).hostname)

    def test_unauthorized_same_id_copy_does_not_overwrite(self):
        prior = load_doc(self.directory / "prior-event.openajang.json")
        copy = load_doc(self.directory / "same-id-altered-registration.openajang.json")
        validate(prior)
        validate(copy)
        self.assertEqual(event_id(prior), event_id(copy))
        self.assertNotEqual(prior["registration"]["url"], copy["registration"]["url"])
        self.assertEqual(
            refresh_decision(200, prior, copy, source_continuity=False),
            "unverified-source-conflict",
        )

    def test_migration_requires_previous_source_continuity(self):
        prior = load_doc(self.directory / "prior-event.openajang.json")
        migrated = load_doc(self.directory / "migrated-host.openajang.json")
        validate(prior)
        validate(migrated)
        self.assertEqual(event_id(prior), event_id(migrated))
        self.assertNotEqual(prior["url"], migrated["url"])
        self.assertEqual(
            refresh_decision(200, prior, migrated, source_continuity=False),
            "unverified-source-conflict",
        )
        self.assertEqual(
            refresh_decision(200, prior, migrated, source_continuity=True),
            "replace",
        )

    def test_feed_provenance_is_separate_from_source_relationship(self):
        scenario = self.scenarios["directory-feed-listing-separate-provenance"]
        doc = load_doc(self.directory / scenario["fixture"])
        validate(doc)
        self.assertEqual(scenario["feed_entry_id"], event_id(doc))

    def test_converted_editorial_and_merged_provenance_scenarios(self):
        for scenario_id in (
            "converted-directory-republished-direct-fetch",
            "editorial-correction-on-converted-document",
            "merged-sources-with-unresolved-conflict",
        ):
            with self.subTest(scenario=scenario_id):
                scenario = self.scenarios[scenario_id]
                doc = load_doc(self.directory / scenario["fixture"])
                validate(doc)
                stripped = {k: v for k, v in doc.items() if k != "extensions"}
                validate(stripped)
                self.assertIsNone(discover_openajang_url(scenario["html"], scenario["event_page_url"]))
                self.assertEqual(scenario["expected_source_relationship"], "unverified")
                self.assertEqual(doc["publisher"]["name"], "Regional Events Directory")
                self.assertNotEqual(
                    urlsplit(scenario["document_url"]).hostname,
                    urlsplit(doc["url"]).hostname,
                )

        converted = load_doc(self.directory / "converted-directory-event.openajang.json")
        editorial = load_doc(self.directory / "editorial-corrected-event.openajang.json")
        merged = load_doc(self.directory / "merged-conflicting-event.openajang.json")
        self.assertEqual(event_id(converted), event_id(editorial))
        self.assertEqual(
            refresh_decision(200, converted, editorial, source_continuity=True),
            "replace",
        )
        self.assertEqual(
            refresh_decision(200, converted, editorial, source_continuity=False),
            "unverified-source-conflict",
        )
        rev = compare_event_revisions(converted, editorial)
        self.assertTrue(rev.same_id)
        self.assertTrue(rev.changed)
        self.assertFalse(rev.stale_updated_at)
        self.assertIn("location", rev.changed_fields)
        # Merged fixture keeps primary start time even though conflicting source is newer,
        # and retains the conflict caveat in core status_note when extensions are stripped.
        stripped_merged = {k: v for k, v in merged.items() if k != "extensions"}
        self.assertEqual(merged["starts_at"], converted["starts_at"])
        self.assertIn("19:00", stripped_merged["status_note"])
        sources = merged["extensions"]["openajang:provenance-unstable"]["sources"]
        primary = next(s for s in sources if s.get("role") == "primary")
        conflicting = next(s for s in sources if s.get("role") == "conflicting")
        self.assertGreater(conflicting["upstream_modified_at"], primary["upstream_modified_at"])


class ConsumerScenariosTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / "consumer"
        manifest = load_json(self.directory / "scenarios.json")
        self.reference_now = manifest["reference_now"]
        self.refresh = {row["id"]: row for row in manifest["refresh"]}
        self.lifecycle = {row["id"]: row for row in manifest["lifecycle"]}
        self.freshness = {row["id"]: row for row in manifest["freshness"]}

    def fixture_path(self, name):
        return (self.directory / name).resolve()

    def test_refresh_decision_scenarios(self):
        for scenario_id, scenario in self.refresh.items():
            with self.subTest(scenario=scenario_id):
                old = load_doc(self.fixture_path(scenario["old_fixture"]))
                validate(old)
                if scenario["code"] == 200:
                    new = load_doc(self.fixture_path(scenario["new_fixture"]))
                else:
                    new = None
                decision = refresh_decision(
                    scenario["code"],
                    old,
                    new,
                    source_continuity=scenario["source_continuity"],
                )
                self.assertEqual(decision, scenario["expected_decision"])

    def test_lifecycle_action_and_assertion_scenarios(self):
        for scenario_id, scenario in self.lifecycle.items():
            with self.subTest(scenario=scenario_id):
                doc = load_doc(self.fixture_path(scenario["fixture"]))
                validate(doc)
                action = registration_action(doc)
                label = action.label if action else None
                self.assertEqual(label, scenario["expected_core_action"])

        cancelled = load_doc(self.fixture_path(self.lifecycle["cancelled-open"]["fixture"]))
        schema = to_schema_org(cancelled).result
        self.assertNotIn("potentialAction", schema)
        js = to_jscalendar(cancelled).result
        self.assertNotIn("registration", js["links"])

        postponed = load_doc(self.fixture_path(self.lifecycle["postponed-open"]["fixture"]))
        schema = to_schema_org(postponed).result
        self.assertNotIn("potentialAction", schema)
        self.assertIsNone(to_jscalendar(postponed).result)

        rescheduled = load_doc(self.fixture_path(self.lifecycle["rescheduled-with-prior-start"]["fixture"]))
        self.assertEqual(rescheduled["previous_starts_at"], ["2027-06-12T18:00:00+08:00"])
        schema = to_schema_org(rescheduled).result
        self.assertEqual(schema["previousStartDate"], rescheduled["previous_starts_at"])

        past = load_doc(self.fixture_path(self.lifecycle["past-date-only-scheduled"]["fixture"]))
        self.assertEqual(past["status"], "scheduled")
        self.assertTrue(is_full_date(past["starts_at"]))
        self.assertLess(past["ends_at"], self.reference_now[:10])
        self.assertIsNone(to_jscalendar(past).result)
        self.assertEqual(past["registration"]["status"], "open")

        date_only = load_doc(self.fixture_path(self.lifecycle["date-only-unknown-hours-open"]["fixture"]))
        self.assertTrue(is_full_date(date_only["starts_at"]))
        self.assertIsNone(to_jscalendar(date_only).result)
        schema = to_schema_org(date_only).result
        self.assertEqual(schema["startDate"], date_only["starts_at"])
        self.assertEqual(schema["endDate"], date_only["ends_at"])
        self.assertEqual(registration_action(date_only).label, "Register")

        venue = load_doc(self.fixture_path(self.lifecycle["venue-tba-open"]["fixture"]))
        self.assertEqual(venue["location"]["physical"]["status"], "to_be_announced")
        self.assertNotIn("name", venue["location"]["physical"])

    def test_freshness_scenarios(self):
        self.assertEqual(
            set(self.freshness),
            {"stale-ticket-info", "feed-item-disappeared", "content-changed-timestamp-not-advanced"},
        )
        stale = load_doc(self.fixture_path(self.freshness["stale-ticket-info"]["fixture"]))
        validate(stale)
        ticket = stale["tickets"][0]
        self.assertLess(parse_stamp(ticket["sales_end"]), parse_stamp(self.reference_now))
        schema = to_schema_org(stale).result
        self.assertEqual(schema["offers"][0]["availability"], "https://schema.org/LimitedAvailability")


class FeedLifecycleFixturesTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / "feeds"
        manifest = load_json(self.directory / "scenarios.json")
        self.scenarios = {row["id"]: row for row in manifest["scenarios"]}

    def test_required_feed_lifecycle_scenarios_present(self):
        expected = {
            "two-feeds-same-document",
            "one-feed-retired-other-remains",
            "feed-http-and-parse-failures",
            "last-feed-retired-saved-event",
            "permanent-redirect-vs-replacement-feed",
            "bridge-to-native-verified-handoff",
            "unverified-copycat-replacement-feed",
        }
        self.assertEqual(set(self.scenarios), expected)
        for scenario_id, row in self.scenarios.items():
            self.assertTrue(row.get("consumer_decision"), scenario_id)
            self.assertTrue(row.get("consumer_policy_boundary"), scenario_id)
            self.assertFalse(row["expected_event_cancelled"], scenario_id)
            self.assertFalse(row["expected_saved_event_deleted"], scenario_id)

    def test_all_event_fixtures_validate(self):
        event_files = sorted(self.directory.glob("*.openajang.json"))
        self.assertEqual(len(event_files), 4)
        for path in event_files:
            with self.subTest(fixture=path.name):
                validate(load_doc(path))

    def test_bridge_to_native_handoff_and_differing_id(self):
        row = self.scenarios["bridge-to-native-verified-handoff"]
        discovered = discover_openajang_url(row["event_page_html"], row["event_page_url"])
        self.assertEqual(discovered, row["expected_discovered_json_url"])

        bridge = load_doc(self.directory / row["old_event_fixture"])
        native = load_doc(self.directory / row["new_event_fixture"])
        different = load_doc(self.directory / row["different_id_event_fixture"])

        self.assertEqual(event_id(bridge), event_id(native))
        self.assertNotEqual(event_id(bridge), event_id(different))
        self.assertEqual(
            refresh_decision(200, bridge, native, source_continuity=True),
            row["expected_same_id_refresh_decision"],
        )
        self.assertEqual(
            refresh_decision(200, bridge, native, source_continuity=False),
            "unverified-source-conflict",
        )
        self.assertEqual(
            refresh_decision(200, bridge, different, source_continuity=True),
            row["expected_different_id_refresh_decision"],
        )

    def test_unverified_copycat_feed_does_not_overwrite(self):
        row = self.scenarios["unverified-copycat-replacement-feed"]
        established = load_doc(self.directory / row["established_event_fixture"])
        copycat = load_doc(self.directory / row["copycat_event_fixture"])
        self.assertEqual(event_id(established), event_id(copycat))
        self.assertNotEqual(established["registration"]["url"], copycat["registration"]["url"])
        self.assertEqual(
            refresh_decision(200, established, copycat, source_continuity=False),
            row["expected_refresh_decision"],
        )


class ReconciliationScenariosTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / "reconciliation"
        manifest = load_json(self.directory / "scenarios.json")
        self.scenarios = {row["id"]: row for row in manifest["scenarios"]}

    def _strip_extensions(self, doc):
        return {k: v for k, v in doc.items() if k != "extensions"}

    def _ical_line(self, ical, prefix):
        unfolded = ical.replace("\r\n ", "")
        for line in unfolded.split("\r\n"):
            if line.startswith(prefix):
                return line
        return None

    def _ical_description(self, ical):
        line = self._ical_line(ical, "DESCRIPTION:")
        return line[len("DESCRIPTION:"):] if line is not None else ""

    def test_required_reconciliation_scenarios_present(self):
        expected = {
            "converted-to-native-different-id",
            "survivor-republished-same-id",
            "survivor-timestamp-rollback",
            "cancellation-detached-vs-propagated",
            "atom-dual-entry-handoff",
            "atom-broken-id-swap",
        }
        self.assertEqual(set(self.scenarios), expected)
        for scenario_id, row in self.scenarios.items():
            for field in (
                "expected_refresh_decision",
                "expected_same_id",
                "expected_stale_updated_at",
                "expected_export_uid_split",
                "consumer_decision",
                "consumer_policy_boundary",
            ):
                self.assertIn(field, row, f"{scenario_id} missing {field}")
            self.assertTrue(row["consumer_decision"], scenario_id)
            self.assertTrue(row["consumer_policy_boundary"], scenario_id)

    def test_all_event_fixtures_validate_strict_and_without_extensions(self):
        event_files = sorted(self.directory.glob("*.openajang.json"))
        self.assertEqual(len(event_files), 6)
        for path in event_files:
            with self.subTest(fixture=path.name):
                doc = load_doc(path)
                validate(doc)
                validate(self._strip_extensions(doc))

        native = load_doc(self.directory / "native-different-id.openajang.json")
        native_cancelled = load_doc(self.directory / "native-cancelled.openajang.json")
        self.assertNotIn("extensions", native)
        self.assertNotIn("extensions", native_cancelled)

        survivor = load_doc(self.directory / "survivor-republished.openajang.json")
        for url in survivor["same_as"]:
            self.assertTrue(is_valid_url(url), url)
            self.assertFalse(url.startswith("urn:"), url)

    def test_same_as_rejects_urn_uuid(self):
        survivor = load_doc(self.directory / "survivor-republished.openajang.json")
        invalid = dict(survivor)
        invalid["same_as"] = [
            *survivor["same_as"],
            "urn:uuid:7b1e4c92-3f6a-4d18-9c52-8e0a1b2c3d4e",
        ]
        with self.assertRaises(OpenAjangValidationError):
            validate(invalid)

    def test_revision_and_refresh_decisions(self):
        converted = load_doc(self.directory / "converted-generated-id.openajang.json")
        native = load_doc(self.directory / "native-different-id.openajang.json")
        survivor = load_doc(self.directory / "survivor-republished.openajang.json")
        rollback = load_doc(self.directory / "survivor-timestamp-rollback.openajang.json")

        split_row = self.scenarios["converted-to-native-different-id"]
        self.assertEqual(
            refresh_decision(200, converted, native, source_continuity=True),
            split_row["expected_refresh_decision"],
        )
        split_rev = compare_event_revisions(converted, native)
        self.assertEqual(split_rev.same_id, split_row["expected_same_id"])
        self.assertTrue(split_rev.changed)
        self.assertEqual(split_rev.stale_updated_at, split_row["expected_stale_updated_at"])

        survivor_row = self.scenarios["survivor-republished-same-id"]
        self.assertEqual(
            refresh_decision(200, converted, survivor, source_continuity=True),
            survivor_row["expected_refresh_decision"],
        )
        self.assertEqual(
            refresh_decision(200, converted, survivor, source_continuity=False),
            survivor_row["expected_refresh_decision_without_continuity"],
        )
        survivor_rev = compare_event_revisions(converted, survivor)
        self.assertEqual(survivor_rev.same_id, survivor_row["expected_same_id"])
        self.assertTrue(survivor_rev.changed)
        self.assertEqual(survivor_rev.stale_updated_at, survivor_row["expected_stale_updated_at"])
        self.assertNotIn("publisher", survivor_rev.changed_fields)

        dropped_publisher = dict(survivor)
        dropped_publisher.pop("publisher")
        self.assertIn("publisher", compare_event_revisions(converted, dropped_publisher).changed_fields)

        swapped_publisher = dict(converted)
        swapped_publisher["publisher"] = {"name": "Example Community", "url": "https://organizer.example.org/"}
        swapped_publisher["updated_at"] = "2026-10-31T10:00:00Z"
        swapped_rev = compare_event_revisions(converted, swapped_publisher)
        self.assertEqual(swapped_rev.impact, "important")
        self.assertEqual(swapped_rev.changed_fields, ("publisher",))

        rollback_row = self.scenarios["survivor-timestamp-rollback"]
        self.assertEqual(
            refresh_decision(200, converted, rollback, source_continuity=True),
            rollback_row["expected_refresh_decision"],
        )
        rollback_rev = compare_event_revisions(converted, rollback)
        self.assertEqual(rollback_rev.same_id, rollback_row["expected_same_id"])
        self.assertTrue(rollback_rev.changed)
        self.assertEqual(rollback_rev.stale_updated_at, rollback_row["expected_stale_updated_at"])

    def test_adapter_export_uid_split_and_diagnostics(self):
        converted = load_doc(self.directory / "converted-generated-id.openajang.json")
        native = load_doc(self.directory / "native-different-id.openajang.json")
        survivor = load_doc(self.directory / "survivor-republished.openajang.json")

        self.assertNotEqual(
            to_schema_org(converted).result["@id"],
            to_schema_org(native).result["@id"],
        )
        self.assertNotEqual(
            to_jscalendar(converted).result["uid"],
            to_jscalendar(native).result["uid"],
        )
        self.assertNotEqual(
            self._ical_line(to_icalendar(converted).result, "UID:"),
            self._ical_line(to_icalendar(native).result, "UID:"),
        )

        survivor_id = event_id(survivor)
        schema_conv = to_schema_org(survivor)
        self.assertEqual(schema_conv.result["@id"], survivor_id)
        self.assertEqual(schema_conv.result["sameAs"], survivor["same_as"])
        self.assertNotIn("publisher", schema_conv.result)
        self.assertNotIn("extensions", schema_conv.result)
        self.assertTrue(any("publisher omitted" in d for d in schema_conv.diagnostics))
        self.assertTrue(any("extensions omitted" in d for d in schema_conv.diagnostics))
        self.assertIn("Regional Events Directory", schema_conv.result["description"])

        js_conv = to_jscalendar(survivor)
        self.assertEqual(js_conv.result["uid"], survivor_id)
        for field in ("publisher", "same_as", "extensions"):
            self.assertNotIn(field, js_conv.result)
            self.assertTrue(
                any(f"{field} not preserved structurally" in d for d in js_conv.diagnostics),
                field,
            )
        self.assertIn("Regional Events Directory", js_conv.result["description"])

        ical_conv = to_icalendar(survivor)
        self.assertEqual(self._ical_line(ical_conv.result, "UID:"), f"UID:{survivor_id}")
        for field in ("publisher", "same_as", "extensions"):
            self.assertTrue(
                any(f"{field} not preserved structurally" in d for d in ical_conv.diagnostics),
                field,
            )
        self.assertIn("Regional Events Directory", self._ical_description(ical_conv.result))

    def test_cancelled_survivor_vs_frozen_scheduled_ghost(self):
        ghost = load_doc(self.directory / "converted-generated-id.openajang.json")
        native_cancelled = load_doc(self.directory / "native-cancelled.openajang.json")
        survivor_cancelled = load_doc(self.directory / "survivor-cancelled.openajang.json")

        self.assertEqual(native_cancelled["status"], "cancelled")
        self.assertEqual(survivor_cancelled["status"], "cancelled")
        self.assertEqual(ghost["status"], "scheduled")
        self.assertNotEqual(event_id(ghost), event_id(native_cancelled))
        self.assertEqual(event_id(ghost), event_id(survivor_cancelled))

        ghost_schema = to_schema_org(ghost).result
        cancelled_schema = to_schema_org(survivor_cancelled).result
        self.assertIn("potentialAction", ghost_schema)
        self.assertNotIn("potentialAction", cancelled_schema)

        ghost_js = to_jscalendar(ghost).result
        cancelled_js = to_jscalendar(survivor_cancelled).result
        self.assertEqual(ghost_js["status"], "confirmed")
        self.assertIn("registration", ghost_js["links"])
        self.assertEqual(cancelled_js["status"], "cancelled")
        self.assertNotIn("registration", cancelled_js["links"])

        ghost_ical = to_icalendar(ghost).result
        cancelled_ical = to_icalendar(survivor_cancelled).result
        self.assertEqual(self._ical_line(ghost_ical, "STATUS:"), "STATUS:CONFIRMED")
        self.assertIn(ghost["registration"]["url"], self._ical_description(ghost_ical))
        self.assertEqual(self._ical_line(cancelled_ical, "STATUS:"), "STATUS:CANCELLED")
        self.assertNotIn(
            survivor_cancelled["registration"]["url"],
            self._ical_description(cancelled_ical),
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
