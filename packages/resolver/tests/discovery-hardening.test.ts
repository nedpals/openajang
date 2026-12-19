import test from 'node:test';
import assert from 'node:assert/strict';
import {
  discoverOpenAjangUrl,
  normalizeDiscoveryUrl,
  ResolverDiscoveryError
} from '../dist/node.js';

const LINK = '<link rel="alternate" type="application/vnd.openajang+json" href="event.json">';

test('discovery normalization strictly validates raw URLs before WHATWG serialization', () => {
  assert.equal(
    normalizeDiscoveryUrl('HTTPS://EXAMPLE.ORG:443/a/../b#part'),
    'https://example.org/b'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/%2e%2e/B?x=%2f&y=1#frag'),
    'https://example.org/B?x=%2f&y=1'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/%2e./b'),
    'https://example.org/b'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/.%2e/b'),
    'https://example.org/b'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/%2e/b'),
    'https://example.org/a/b'
  );
  assert.equal(
    normalizeDiscoveryUrl('https://example.org/a/%2e%2eb'),
    'https://example.org/a/%2e%2eb'
  );

  for (const raw of [
    'https://user:pass@example.org/event.json',
    'https://@example.org/event.json',
    'https://example.org/%zz',
    'https://example.org/%broken',
    'https://example.org/a b',
    ' https://example.org/event.json',
    'https://example.org/event.json\n',
    'https://example.org/a\\b',
    'https:example.org/event.json',
    'https:///example.org/event.json',
    '///@example.org/event.json',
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

test('template-like text in title and noscript does not hide real head links', () => {
  for (const content of [
    '<title>Literal <template> tag</title>',
    '<noscript><template></noscript>',
    `<template><title>Literal </template> tag</title>${LINK.replace('event.json', 'bad.json')}</template>`
  ]) {
    assert.equal(
      discoverOpenAjangUrl(`<head>${content}${LINK}</head>`, 'https://example.org/events/page'),
      'https://example.org/events/event.json'
    );
  }
});

test('discovery rejects credential-bearing, whitespace, and malformed alternate links', () => {
  for (const href of [
    'https://user:pass@example.org/event.json',
    'https://@example.org/event.json',
    '//@example.org/event.json',
    '///@example.org/event.json',
    '///user:pass@example.org/event.json',
    'event%zz.json',
    'event[1].json',
    'event.json?filter[year]=2027',
    'event with spaces.json',
    ' https://example.org/event.json',
    'https://example.org/event.json\n',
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

test('malformed canonical links do not prevent valid alternate discovery', () => {
  for (const href of ['mailto:example@example.org', '/some path', '/event[1].json']) {
    const html = `<head><link rel="canonical" href="${href}">${LINK}</head>`;
    assert.equal(discoverOpenAjangUrl(html, 'https://example.org/events/page'), 'https://example.org/events/event.json');
  }
});

test('discovery errors do not echo credential-bearing raw URLs', () => {
  const attempts = [
    () => normalizeDiscoveryUrl('https://user:secret@example.org/%zz'),
    () => discoverOpenAjangUrl(
      '<head><link rel="alternate" type="application/vnd.openajang+json" href="https://user:secret@example.org/event.json"></head>',
      'https://example.org/events/page'
    ),
    () => discoverOpenAjangUrl(
      '<head><link rel="alternate" type="application/vnd.openajang+json" href="event.json"></head>',
      'https://user:secret@example.org/events/page'
    )
  ];
  for (const attempt of attempts) {
    assert.throws(attempt, (error: unknown) => {
      assert.ok(error instanceof ResolverDiscoveryError);
      assert.equal(error.message.includes('user'), false);
      assert.equal(error.message.includes('secret'), false);
      return true;
    });
  }
});

test('discovery resolves percent-encoded dot segments like WHATWG URL retrieval', () => {
  const html = '<head><link rel="alternate" type="application/vnd.openajang+json" href="/a/%2e%2e/event.json"></head>';
  assert.equal(
    discoverOpenAjangUrl(html, 'https://example.org/events/page'),
    'https://example.org/event.json'
  );
});
