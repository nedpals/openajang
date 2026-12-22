"""Discovery hardening parity tests for the openajang Python package."""
import unittest

from openajang import OpenAjangDiscoveryError
from openajang.discovery import discover_openajang_url, normalize_discovery_url

LINK = '<link rel="alternate" type="application/vnd.openajang+json" href="event.json">'


class DiscoveryHardeningTest(unittest.TestCase):
    def test_implicit_and_explicit_head(self):
        self.assertEqual(
            discover_openajang_url(LINK + "<p>Event page</p>", "https://example.org/events/page"),
            "https://example.org/events/event.json",
        )
        self.assertEqual(
            discover_openajang_url(
                '<!doctype html><html><meta charset="utf-8">' + LINK + "<body>Event</body></html>",
                "https://example.org/events/page",
            ),
            "https://example.org/events/event.json",
        )
        self.assertEqual(
            discover_openajang_url("<body>" + LINK + "</body>", "https://example.org/events/page"),
            None,
        )

    def test_inert_templates_and_after_head(self):
        self.assertIsNone(
            discover_openajang_url("<head><template>" + LINK + "</template></head>", "https://example.org/events/page")
        )
        nested = (
            "<head><template><template>"
            + LINK.replace("event.json", "nested.json")
            + "</template>"
            + LINK.replace("event.json", "bad.json")
            + "</template>"
            + LINK
            + "</head>"
        )
        self.assertEqual(
            discover_openajang_url(nested, "https://example.org/events/page"),
            "https://example.org/events/event.json",
        )
        self.assertEqual(
            discover_openajang_url("</head>" + LINK + "<body>Event</body>", "https://example.org/events/page"),
            "https://example.org/events/event.json",
        )
        self.assertEqual(
            discover_openajang_url(
                '<head><template><link rel="alternate" type="application/vnd.openajang+json" href="bad.json"></template></head>',
                "https://example.org/",
            ),
            None,
        )

    def test_template_text_in_raw_text_and_rcdata(self):
        for content in [
            "<title>Literal <template> tag</title>",
            "<noscript><template></noscript>",
            "<template><title>Literal </template> tag</title>" + LINK.replace("event.json", "bad.json") + "</template>",
        ]:
            with self.subTest(content=content):
                self.assertEqual(
                    discover_openajang_url("<head>" + content + LINK + "</head>", "https://example.org/events/page"),
                    "https://example.org/events/event.json",
                )

    def test_rejects_credentials_whitespace_and_malformed_raw_references(self):
        for href in [
            "https://user:pass@example.org/event.json",
            "https://@example.org/event.json",
            "//@example.org/event.json",
            "///@example.org/event.json",
            "///user:pass@example.org/event.json",
            "event%zz.json",
            "event[1].json",
            "event.json?filter[year]=2027",
            "event with spaces.json",
            " https://example.org/event.json",
            "https://example.org/event.json ",
            "event\\path.json",
            "https:example.org/event.json",
            "javascript:alert(1)",
        ]:
            with self.subTest(href=href):
                html = (
                    '<head><link rel="alternate" type="application/vnd.openajang+json" href="'
                    + href
                    + '"></head>'
                )
                with self.assertRaises(OpenAjangDiscoveryError):
                    discover_openajang_url(html, "https://example.org/events/page")

    def test_discovery_errors_do_not_echo_credentials(self):
        for call in [
            lambda: normalize_discovery_url("https://user:secret@example.org/%zz"),
            lambda: discover_openajang_url(
                '<head><link rel="alternate" type="application/vnd.openajang+json" href="https://user:secret@example.org/event.json"></head>',
                "https://example.org/events/page",
            ),
            lambda: discover_openajang_url(
                "<head>" + LINK + "</head>",
                "https://user:secret@example.org/events/page",
            ),
        ]:
            with self.assertRaises(OpenAjangDiscoveryError) as caught:
                call()
            self.assertNotIn("user", str(caught.exception))
            self.assertNotIn("secret", str(caught.exception))

    def test_percent_encoded_dot_normalization_matches_whatwg(self):
        for raw, expected in [
            ("https://example.org/a/%2e%2e/B?x=%2f&y=1#frag", "https://example.org/B?x=%2f&y=1"),
            ("https://example.org/a/%2e./b", "https://example.org/b"),
            ("https://example.org/a/.%2e/b", "https://example.org/b"),
            ("https://example.org/a/%2e/b", "https://example.org/a/b"),
            ("https://example.org/a/%2e%2eb", "https://example.org/a/%2e%2eb"),
            ("https://example.org/a/%7e", "https://example.org/a/%7e"),
        ]:
            with self.subTest(raw=raw):
                self.assertEqual(normalize_discovery_url(raw), expected)
        html = '<head><link rel="alternate" type="application/vnd.openajang+json" href="/a/%2e%2e/event.json"></head>'
        self.assertEqual(
            discover_openajang_url(html, "https://example.org/events/page"),
            "https://example.org/event.json",
        )

    def test_rejects_invalid_final_url(self):
        for final_url in [
            "https://@example.org/events/page",
            " https://example.org/events/page",
            "https://example.org/events/page ",
        ]:
            with self.subTest(final_url=final_url):
                with self.assertRaises(OpenAjangDiscoveryError):
                    discover_openajang_url("<head>" + LINK + "</head>", final_url)


if __name__ == "__main__":
    unittest.main()
