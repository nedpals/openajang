import test from 'node:test';
import assert from 'node:assert/strict';
import {
  discoverOpenAjangUrl,
  normalizeDiscoveryUrl,
  ResolverDiscoveryError
} from '../dist/node.js';

const LINK = '<link rel="alternate" type="application/vnd.openajang+json" href="event.json">';

test('discovery normalization strictly validates raw URLs before normalizing', () => {
  assert.equal(
    normalizeDiscoveryUrl('HTTPS://EXAMPLE.ORG:443/a/../b#part'),
    'https://example.org/b'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/%2e%2e/B?x=%2f&y=1#frag'),
    'https://example.org/a/%2e%2e/B?x=%2f&y=1'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/%7e'),
    'https://example.org/a/%7e'
  );

  for (const raw of [
    'https://user:pass@example.org/event.json',
    'https://@example.org/event.json',
    'https://example.org/%zz',
    'https://example.org/%broken',
    'https://example.org/a b',
    'https://example.org/a\\b',
    'https:example.org/event.json',
    'https:///example.org/event.json',
    'javascript:alert(1)'
  ]) {
    assert.throws(
      () => normalizeDiscoveryUrl(raw),
      ResolverDiscoveryError,
      `expected ${raw} to be rejected`
    );
  }
});

test('discovery uses real HTML head semantics including implicit head and inert templates', () => {
  // An omitted <head> is created by the HTML parser for head-only content.
  assert.equal(
    discoverOpenAjangUrl(`${LINK}<p>Event page</p>`, 'https://example.org/events/page'),
    'https://example.org/events/event.json'
  );
  assert.equal(
    discoverOpenAjangUrl(
      `<!doctype html><html><meta charset="utf-8">${LINK}<body>Event</body></html>`,
      'https://example.org/events/page'
    ),
    'https://example.org/events/event.json'
  );

  // Links outside the head are ignored.
  assert.equal(
    discoverOpenAjangUrl(`<body>${LINK}</body>`, 'https://example.org/events/page'),
    null
  );
  assert.equal(
    discoverOpenAjangUrl(`<p>${LINK}</p>`, 'https://example.org/events/page'),
    null
  );

  // Template content is inert and does not count or create ambiguity.
  assert.equal(
    discoverOpenAjangUrl(`<head><template>${LINK}</template></head>`, 'https://example.org/events/page'),
    null
  );
  assert.equal(
    discoverOpenAjangUrl(
      `<head><template><template>${LINK.replace('event.json', 'nested.json')}</template>${LINK.replace('event.json', 'bad.json')}</template>${LINK}</head>`,
      'https://example.org/events/page'
    ),
    'https://example.org/events/event.json'
  );
});

test('discovery rejects credential-bearing and malformed alternate links', () => {
  for (const href of [
    'https://user:pass@example.org/event.json',
    'https://@example.org/event.json',
    '//@example.org/event.json',
    'event%zz.json',
    'event with spaces.json',
    'event\\path.json',
    'javascript:alert(1)'
  ]) {
    const html = `<head><link rel="alternate" type="application/vnd.openajang+json" href="${href}"></head>`;
    assert.throws(
      () => discoverOpenAjangUrl(html, 'https://example.org/events/page'),
      ResolverDiscoveryError,
      `expected ${href} to be rejected`
    );
  }
});

test('discovery preserves percent-encoded dot segments when resolving links', () => {
  const html = '<head><link rel="alternate" type="application/vnd.openajang+json" href="/a/%2e%2e/event.json"></head>';
  assert.equal(
    discoverOpenAjangUrl(html, 'https://example.org/events/page'),
    'https://example.org/a/%2e%2e/event.json'
  );
});
