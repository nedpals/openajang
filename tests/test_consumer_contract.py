"""Targeted #42, #6 and #9 boundary and decision-scenario fixtures.

These fixtures live separately from tests/conformance/cases.json so they stay
independent of the validator parity corpus. They exercise local reference
helpers and documentation decisions only; they are not live or independent
interoperability evidence.
"""
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / 'tests' / 'fixtures'
spec = importlib.util.spec_from_file_location('openajang', ROOT / 'tools/openajang.py')
oa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(oa)


def load_json(path):
    return json.loads(path.read_text())


def load_doc(path):
    return oa.loads(path.read_text())


class RepresentabilityTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / 'representability'
        self.matrix = load_json(self.directory / 'matrix.json')
        self.rows = {row['id']: row for row in self.matrix['scenarios']}

    def test_matrix_covers_review_scenarios(self):
        expected = {
            'date-known-hours-unpublished',
            'conference-next-year-exact-dates-unknown',
            'time-date-unknown-after-postponement',
            'physical-event-venue-tba',
            'attendance-mode-undecided',
            'multi-day-exhibition-varying-hours',
            'reschedule-vs-precision-improvement',
            'new-edition-of-recurring-event',
        }
        self.assertEqual(set(self.rows), expected)
        supported = [row for row in self.rows.values() if row['decision'] == 'supported']
        unsupported = [row for row in self.rows.values() if row['decision'] == 'unsupported']
        self.assertEqual(len(supported), 6)
        self.assertEqual(len(unsupported), 2)
        for row in supported:
            for field in ('fixture', 'summary', 'consumer_display', 'consumer_action'):
                self.assertTrue(row.get(field), row['id'])
            self.assertTrue((self.directory / row['fixture']).is_file(), row['id'])
        for row in unsupported:
            self.assertTrue(row.get('reason'), row['id'])
            self.assertTrue(row.get('fixtures'), row['id'])
            for fixture in row['fixtures']:
                self.assertTrue((self.directory / fixture).is_file(), row['id'])

    def test_supported_fixtures_validate(self):
        for row in self.rows.values():
            if row['decision'] != 'supported':
                continue
            with self.subTest(scenario=row['id']):
                doc = load_doc(self.directory / row['fixture'])
                oa.validate(doc)

    def test_unsupported_fixtures_are_rejected(self):
        for row in self.rows.values():
            if row['decision'] != 'unsupported':
                continue
            for fixture in row['fixtures']:
                with self.subTest(fixture=fixture):
                    doc = load_doc(self.directory / fixture)
                    with self.assertRaises(oa.Invalid):
                        oa.validate(doc)
        self.assertIn('starts_at', self.rows['conference-next-year-exact-dates-unknown']['reason'])
        self.assertIn('location.type', self.rows['attendance-mode-undecided']['reason'])

    def test_date_only_and_date_envelope_fallbacks(self):
        date_only = load_doc(self.directory / 'supported/date-only.openajang.json')
        self.assertTrue(oa.DATE_RE.fullmatch(date_only['starts_at']))
        self.assertNotIn('ends_at', date_only)
        js, notes = oa.jscalendar(date_only)
        self.assertIsNone(js)
        self.assertTrue(notes[0].startswith('Declined'))
        schema, _ = oa.schema_org(date_only)
        self.assertEqual(schema['startDate'], '2027-05-15')
        self.assertNotIn('endDate', schema)

        envelope = load_doc(self.directory / 'supported/date-envelope.openajang.json')
        self.assertTrue(oa.DATE_RE.fullmatch(envelope['starts_at']))
        self.assertTrue(oa.DATE_RE.fullmatch(envelope['ends_at']))
        self.assertLessEqual(oa.parse_date(envelope['starts_at']), oa.parse_date(envelope['ends_at']))
        self.assertNotIn('schedule', envelope)
        self.assertIsNone(oa.jscalendar(envelope)[0])
        schema, _ = oa.schema_org(envelope)
        self.assertEqual(schema['startDate'], envelope['starts_at'])
        self.assertEqual(schema['endDate'], envelope['ends_at'])

    def test_uncertain_venue_and_postponement(self):
        venue = load_doc(self.directory / 'supported/physical-venue-tba.openajang.json')
        physical = venue['location']['physical']
        self.assertEqual(physical['status'], 'to_be_announced')
        self.assertNotIn('name', physical)
        _, notes = oa.schema_org(venue)
        self.assertTrue(any('venue certainty' in note.lower() for note in notes))

        postponed = load_doc(self.directory / 'supported/postponed.openajang.json')
        self.assertEqual(postponed['status'], 'postponed')
        self.assertIn('starts_at', postponed)
        self.assertNotIn('previous_starts_at', postponed)
        self.assertIsNone(oa.registration_action(postponed))
        self.assertIsNone(oa.jscalendar(postponed)[0])
        schema, _ = oa.schema_org(postponed)
        self.assertNotIn('potentialAction', schema)

    def test_precision_refinement_is_not_a_reschedule(self):
        row = self.rows['reschedule-vs-precision-improvement']
        refined = load_doc(self.directory / row['fixture'])
        self.assertEqual(refined['status'], 'scheduled')
        self.assertNotIn('previous_starts_at', refined)
        self.assertFalse(oa.DATE_RE.fullmatch(refined['starts_at']))
        self.assertEqual(refined['starts_at'][:10], row['prior_date_only']['starts_at'])
        self.assertNotEqual(refined['starts_at'], row['prior_date_only']['starts_at'])
        oa.validate(refined)

    def test_new_edition_has_distinct_effective_id(self):
        row = self.rows['new-edition-of-recurring-event']
        edition = load_doc(self.directory / row['fixture'])
        self.assertEqual(oa.event_id(edition), edition['id'])
        self.assertNotEqual(edition['id'], row['previous_edition_id'])
        self.assertEqual(edition['series']['id'], 'https://example.org/conf/')


class SourceTrustTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / 'trust'
        manifest = load_json(self.directory / 'scenarios.json')
        self.scenarios = {row['id']: row for row in manifest['scenarios']}

    def test_required_worked_scenarios_present(self):
        required = {
            'same-site-github-pages',
            'cross-origin-json-linked-from-event-page',
            'direct-import-third-party-event-url',
            'unauthorized-same-id-copy-altered-registration',
            'host-path-migration-with-continuity',
            'directory-feed-listing-separate-provenance',
        }
        self.assertTrue(required.issubset(self.scenarios))
        for scenario in self.scenarios.values():
            for field in ('expected_source_relationship', 'identity_policy', 'consumer_decision'):
                self.assertTrue(scenario.get(field), scenario['id'])

    def test_html_discovery_and_cross_origin_relationship(self):
        for scenario_id in (
            'same-site-github-pages',
            'cross-origin-json-linked-from-event-page',
            'direct-import-third-party-event-url',
        ):
            with self.subTest(scenario=scenario_id):
                scenario = self.scenarios[scenario_id]
                discovered = oa.discover(scenario['html'], scenario['event_page_url'])
                self.assertEqual(discovered, scenario['expected_discovered_json_url'])
                doc = load_doc(self.directory / scenario['fixture'])
                oa.validate(doc)
                if discovered is None:
                    self.assertEqual(scenario['expected_source_relationship'], 'unverified')
                else:
                    self.assertEqual(oa.normalize_url(doc['url']), oa.normalize_url(scenario['event_page_url']))
                    self.assertTrue(oa.url_ok(discovered))
        same_site = self.scenarios['same-site-github-pages']
        cross_origin = self.scenarios['cross-origin-json-linked-from-event-page']
        self.assertIn('community.example.org', same_site['expected_discovered_json_url'])
        self.assertIn('cdn.example.net', cross_origin['expected_discovered_json_url'])
        self.assertNotIn('cdn.example.net', cross_origin['event_page_url'])
        self.assertEqual(cross_origin['expected_source_relationship'], 'source-linked')

    def test_direct_import_is_accepted_visibly_as_unverified(self):
        scenario = self.scenarios['direct-import-third-party-event-url']
        doc = load_doc(self.directory / scenario['fixture'])
        oa.validate(doc)
        self.assertEqual(oa.discover(scenario['html'], scenario['event_page_url']), None)
        self.assertEqual(oa.event_id(doc), 'https://example.org/events/community-meetup')
        self.assertIn('mirror.example.net', scenario['document_url'])
        self.assertNotIn('mirror.example.net', doc['url'])
        self.assertEqual(scenario['expected_source_relationship'], 'unverified')
        self.assertIn('visibly', scenario['consumer_decision'])

    def test_unauthorized_same_id_copy_does_not_overwrite(self):
        prior = load_doc(self.directory / 'prior-event.openajang.json')
        copy = load_doc(self.directory / 'same-id-altered-registration.openajang.json')
        oa.validate(prior)
        oa.validate(copy)
        self.assertEqual(oa.event_id(prior), oa.event_id(copy))
        self.assertNotEqual(prior['registration']['url'], copy['registration']['url'])
        self.assertEqual(oa.refresh_decision(200, prior, copy, False), 'unverified-source-conflict')
        scenario = self.scenarios['unauthorized-same-id-copy-altered-registration']
        self.assertEqual(scenario['expected_decision'], 'unverified-source-conflict')
        self.assertIn('Do not overwrite', scenario['consumer_decision'])

    def test_migration_requires_previous_source_continuity(self):
        prior = load_doc(self.directory / 'prior-event.openajang.json')
        migrated = load_doc(self.directory / 'migrated-host.openajang.json')
        oa.validate(prior)
        oa.validate(migrated)
        self.assertEqual(oa.event_id(prior), oa.event_id(migrated))
        self.assertNotEqual(prior['url'], migrated['url'])
        self.assertEqual(oa.refresh_decision(200, prior, migrated, False), 'unverified-source-conflict')
        self.assertEqual(oa.refresh_decision(200, prior, migrated, True), 'replace')
        scenario = self.scenarios['host-path-migration-with-continuity']
        self.assertTrue(scenario['source_continuity'])
        self.assertIn('previous source', scenario['continuity_evidence'])

    def test_feed_provenance_is_separate_from_source_relationship(self):
        scenario = self.scenarios['directory-feed-listing-separate-provenance']
        doc = load_doc(self.directory / scenario['fixture'])
        self.assertEqual(scenario['feed_entry_id'], oa.event_id(doc))
        self.assertEqual(scenario['expected_source_relationship'], 'feed-discovery-only')
        self.assertIn('separately', scenario['consumer_decision'])


class ConsumerScenariosTest(unittest.TestCase):
    def setUp(self):
        self.directory = FIXTURES / 'consumer'
        manifest = load_json(self.directory / 'scenarios.json')
        self.reference_now = manifest['reference_now']
        self.refresh = {row['id']: row for row in manifest['refresh']}
        self.lifecycle = {row['id']: row for row in manifest['lifecycle']}
        self.freshness = {row['id']: row for row in manifest['freshness']}

    def fixture_path(self, name):
        return (self.directory / name).resolve()

    def test_refresh_decision_scenarios(self):
        for scenario_id, scenario in self.refresh.items():
            with self.subTest(scenario=scenario_id):
                old = load_doc(self.fixture_path(scenario['old_fixture']))
                oa.validate(old)
                if scenario['code'] == 200:
                    new = load_doc(self.fixture_path(scenario['new_fixture']))
                else:
                    new = None
                decision = oa.refresh_decision(
                    scenario['code'], old, new, scenario['source_continuity'])
                self.assertEqual(decision, scenario['expected_decision'])
                self.assertTrue(scenario['change_class'])
                self.assertTrue(scenario['consumer_behavior'])
                if scenario['expected_decision'] != 'replace':
                    self.assertNotEqual(decision, 'replace')

    def test_lifecycle_action_and_assertion_scenarios(self):
        for scenario_id, scenario in self.lifecycle.items():
            with self.subTest(scenario=scenario_id):
                doc = load_doc(self.fixture_path(scenario['fixture']))
                oa.validate(doc)
                action = oa.registration_action(doc)
                label = action['label'] if action else None
                self.assertEqual(label, scenario['expected_core_action'])
                self.assertTrue(scenario['data_asserts'])
                self.assertTrue(scenario['consumer_may_show'])
                self.assertTrue(scenario['notification'])

        cancelled = load_doc(self.fixture_path(self.lifecycle['cancelled-open']['fixture']))
        self.assertIsNone(oa.registration_action(cancelled))
        schema, _ = oa.schema_org(cancelled)
        self.assertNotIn('potentialAction', schema)
        js, _ = oa.jscalendar(cancelled)
        self.assertNotIn('registration', js['links'])

        postponed = load_doc(self.fixture_path(self.lifecycle['postponed-open']['fixture']))
        self.assertIsNone(oa.registration_action(postponed))
        schema, _ = oa.schema_org(postponed)
        self.assertNotIn('potentialAction', schema)
        self.assertIsNone(oa.jscalendar(postponed)[0])

        rescheduled = load_doc(self.fixture_path(self.lifecycle['rescheduled-with-prior-start']['fixture']))
        self.assertEqual(rescheduled['previous_starts_at'], ['2027-06-12T18:00:00+08:00'])
        schema, _ = oa.schema_org(rescheduled)
        self.assertEqual(schema['previousStartDate'], rescheduled['previous_starts_at'])

        past = load_doc(self.fixture_path(self.lifecycle['past-date-only-scheduled']['fixture']))
        self.assertEqual(past['status'], 'scheduled')
        self.assertTrue(oa.DATE_RE.fullmatch(past['starts_at']))
        self.assertLess(past['ends_at'], self.reference_now[:10])
        self.assertIsNone(oa.jscalendar(past)[0])
        self.assertEqual(past['registration']['status'], 'open')
        self.assertIn('Classify as past', self.lifecycle['past-date-only-scheduled']['consumer_may_show'])

        date_only = load_doc(self.fixture_path(self.lifecycle['date-only-unknown-hours-open']['fixture']))
        self.assertTrue(oa.DATE_RE.fullmatch(date_only['starts_at']))
        self.assertIsNone(oa.jscalendar(date_only)[0])
        schema, _ = oa.schema_org(date_only)
        self.assertEqual(schema['startDate'], date_only['starts_at'])
        self.assertEqual(schema['endDate'], date_only['ends_at'])
        self.assertEqual(oa.registration_action(date_only)['label'], 'Register')

        venue = load_doc(self.fixture_path(self.lifecycle['venue-tba-open']['fixture']))
        self.assertEqual(venue['location']['physical']['status'], 'to_be_announced')
        self.assertNotIn('name', venue['location']['physical'])

    def test_freshness_scenarios(self):
        stale = load_doc(self.fixture_path(self.freshness['stale-ticket-info']['fixture']))
        oa.validate(stale)
        ticket = stale['tickets'][0]
        self.assertLess(oa.parse_stamp(ticket['sales_end']), oa.parse_stamp(self.reference_now))
        self.assertIn('never a live guarantee', self.freshness['stale-ticket-info']['consumer_policy'])
        schema, _ = oa.schema_org(stale)
        self.assertEqual(schema['offers'][0]['availability'], 'https://schema.org/LimitedAvailability')

        feed = self.freshness['feed-item-disappeared']
        self.assertIn('neither cancellation nor deletion', feed['consumer_policy'])
        timestamp = self.freshness['content-changed-timestamp-not-advanced']
        self.assertIn('publisher-quality warning', timestamp['consumer_policy'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
