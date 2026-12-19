"""Targeted #42 announcement representability fixtures.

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
