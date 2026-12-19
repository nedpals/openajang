"""Discovery hardening parity tests for the local Python helper."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('openajang', ROOT / 'tools/openajang.py')
oa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(oa)

LINK = '<link rel="alternate" type="application/vnd.openajang+json" href="event.json">'


class DiscoveryHardeningTest(unittest.TestCase):
    def test_implicit_and_explicit_head(self):
        self.assertEqual(
            oa.discover(LINK + '<p>Event page</p>', 'https://example.org/events/page'),
            'https://example.org/events/event.json',
        )
        self.assertEqual(
            oa.discover(
                '<!doctype html><html><meta charset="utf-8">' + LINK + '<body>Event</body></html>',
                'https://example.org/events/page',
            ),
            'https://example.org/events/event.json',
        )
        self.assertEqual(
            oa.discover('<body>' + LINK + '</body>', 'https://example.org/events/page'),
            None,
        )

    def test_inert_templates_and_after_head(self):
        self.assertIsNone(
            oa.discover('<head><template>' + LINK + '</template></head>', 'https://example.org/events/page')
        )
        nested = (
            '<head><template><template>'
            + LINK.replace('event.json', 'nested.json')
            + '</template>'
            + LINK.replace('event.json', 'bad.json')
            + '</template>'
            + LINK
            + '</head>'
        )
        self.assertEqual(
            oa.discover(nested, 'https://example.org/events/page'),
            'https://example.org/events/event.json',
        )
        self.assertEqual(
            oa.discover('</head>' + LINK + '<body>Event</body>', 'https://example.org/events/page'),
            'https://example.org/events/event.json',
        )

    def test_rejects_credentials_and_malformed_raw_references(self):
        for href in [
            'https://user:pass@example.org/event.json',
            'https://@example.org/event.json',
            '//@example.org/event.json',
            'event%zz.json',
            'event with spaces.json',
            'event\\path.json',
            'https:example.org/event.json',
            'javascript:alert(1)',
        ]:
            with self.subTest(href=href):
                html = (
                    '<head><link rel="alternate" type="application/vnd.openajang+json" href="'
                    + href
                    + '"></head>'
                )
                with self.assertRaises(oa.Invalid):
                    oa.discover(html, 'https://example.org/events/page')

    def test_percent_encoded_normalization(self):
        for raw, expected in [
            ('https://example.org/a/%2e%2e/B?x=%2f&y=1#frag', 'https://example.org/a/%2e%2e/B?x=%2f&y=1'),
            ('https://example.org/a/%7e', 'https://example.org/a/%7e'),
            ('https://example.org/a/%2E/b', 'https://example.org/a/%2E/b'),
        ]:
            self.assertEqual(oa.normalize_url(raw), expected)
        html = '<head><link rel="alternate" type="application/vnd.openajang+json" href="/a/%2e%2e/event.json"></head>'
        self.assertEqual(
            oa.discover(html, 'https://example.org/events/page'),
            'https://example.org/a/%2e%2e/event.json',
        )

    def test_rejects_invalid_final_url(self):
        with self.assertRaises(oa.Invalid):
            oa.discover('<head>' + LINK + '</head>', 'https://@example.org/events/page')


if __name__ == '__main__':
    unittest.main()
