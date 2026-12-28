import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  compareInspectedRevisions,
  computeConsumerPreview,
  inspectDocument,
  locateJsonPointer,
  specReferenceForDiagnostic,
} from '../src/lib/inspection-engine.ts';

const pyconRaw = () =>
  readFileSync(
    new URL('../../../examples/pycon-davao-2026.openajang.json', import.meta.url),
    'utf8',
  );

const buildNight = () =>
  JSON.parse(
    readFileSync(
      new URL('../../../examples/publisher/build-night-2026-11.openajang.json', import.meta.url),
      'utf8',
    ),
  );

function buildNightWithTickets() {
  const event = buildNight();
  event.ends_at = '2026-11-14T21:00:00+08:00';
  event.registration.closes_at = '2026-11-10T23:59:00+08:00';
  event.tickets = [
    {
      id: 'standard',
      name: 'Standard',
      price: { amount: '750.00', currency: 'PHP' },
      availability: 'available',
      url: 'https://community.example.org/events/build-night-2026-11/tickets',
    },
  ];
  return event;
}

test('locateJsonPointer finds root, nested object keys, array items, and RFC 6901 escapes', () => {
  const doc = [
    '{',
    '  "note": "contains \\"quotes\\", {braces}, and [brackets]",',
    '  "a/b": {',
    '    "m~n": "slash-and-tilde",',
    '    "~1": "literal-tilde-one"',
    '  },',
    '  "registration": {',
    '    "url": "https://example.org/register"',
    '  },',
    '  "tickets": [',
    '    { "id": "first", "price": { "currency": "USD" } },',
    '    { "id": "second", "price": { "currency": "PHP" } }',
    '  ]',
    '}',
  ].join('\n');

  const root = locateJsonPointer(doc, '');
  assert.deepEqual(root, { line: 1, column: 1, startOffset: 0, endOffset: doc.length });

  const regUrl = locateJsonPointer(doc, '/registration/url');
  assert.ok(regUrl);
  assert.equal(regUrl.line, 8);
  assert.equal(doc.slice(regUrl.startOffset, regUrl.endOffset), '"https://example.org/register"');

  const currency = locateJsonPointer(doc, '/tickets/1/price/currency');
  assert.ok(currency);
  assert.equal(currency.line, 12);
  assert.equal(doc.slice(currency.startOffset, currency.endOffset), '"PHP"');

  const escaped = locateJsonPointer(doc, '/a~1b/m~0n');
  assert.ok(escaped);
  assert.equal(escaped.line, 4);
  assert.equal(doc.slice(escaped.startOffset, escaped.endOffset), '"slash-and-tilde"');

  const tildeOne = locateJsonPointer(doc, '/a~1b/~01');
  assert.ok(tildeOne);
  assert.equal(tildeOne.line, 5);
  assert.equal(doc.slice(tildeOne.startOffset, tildeOne.endOffset), '"literal-tilde-one"');

  const note = locateJsonPointer(doc, '/note');
  assert.ok(note);
  assert.equal(note.line, 2);
  assert.equal(
    doc.slice(note.startOffset, note.endOffset),
    '"contains \\"quotes\\", {braces}, and [brackets]"',
  );

  assert.equal(locateJsonPointer(doc, '/missing/path'), null);
  assert.equal(locateJsonPointer(doc, '/tickets/9'), null);
  assert.equal(locateJsonPointer(doc, '/tickets/01'), null);
  assert.equal(locateJsonPointer(doc, '/a~2b'), null);
  assert.equal(locateJsonPointer(doc, 'no-leading-slash'), null);
  assert.equal(locateJsonPointer('{ "broken": ', '/broken'), null);
  assert.equal(locateJsonPointer('{"a": 1} trailing', '/a'), null);
});

test('locateJsonPointer tracks CRLF line endings accurately', () => {
  const doc = '{\r\n  "a": 1,\r\n  "b": {\r\n    "c": true\r\n  }\r\n}';
  const loc = locateJsonPointer(doc, '/b/c');
  assert.ok(loc);
  assert.equal(loc.line, 4);
  assert.equal(loc.column, 10);
  assert.equal(doc.slice(loc.startOffset, loc.endOffset), 'true');
});

test('specReferenceForDiagnostic maps error categories to spec anchors', () => {
  assert.deepEqual(
    specReferenceForDiagnostic({ code: 'invalid', path: '', message: 'Bad JSON' }, true),
    { anchor: '3-document-and-authoring-rules', label: 'Document rules' },
  );
  assert.equal(
    specReferenceForDiagnostic({ code: 'pattern', path: '/tickets/0/price/currency', message: 'bad' }).anchor,
    '7-registration-and-ticket-discovery',
  );
  assert.equal(
    specReferenceForDiagnostic({ code: 'required', path: '/previous_starts_at', message: 'missing' }).anchor,
    '5-identity-and-lifecycle',
  );
  assert.equal(
    specReferenceForDiagnostic({ code: 'end-before-start', path: '/ends_at', message: 'Event end' }).anchor,
    '4-dates-and-time-precision',
  );
  assert.equal(
    specReferenceForDiagnostic({ code: 'pattern', path: '/location/physical/name', message: 'blank' }).anchor,
    '6-parties-locations-and-ancillary-fields',
  );
  assert.equal(
    specReferenceForDiagnostic({ code: 'required', path: '/title', message: 'required' }).anchor,
    '3-document-and-authoring-rules',
  );
});

test('inspectDocument handles empty and oversized input', () => {
  const empty = inspectDocument('   \n  ');
  assert.equal(empty.state, 'empty');
  assert.deepEqual(empty.stages, { parse: 'idle', document: 'idle' });
  assert.equal(empty.diagnostics.length, 0);

  const oversized = inspectDocument('x'.repeat(1024 * 1024 + 1));
  assert.equal(oversized.state, 'error');
  assert.match(oversized.message, /1 MiB/);
  assert.deepEqual(oversized.stages, { parse: 'idle', document: 'idle' });
});

test('inspectDocument rejects duplicate JSON keys during strict parsing', () => {
  const duplicate = '{\n  "title": "One",\n  "title": "Two"\n}';
  const result = inspectDocument(duplicate);
  assert.equal(result.state, 'invalid');
  assert.deepEqual(result.stages, { parse: 'failed', document: 'idle' });
  assert.equal(result.diagnostics.length, 1);
  assert.match(result.diagnostics[0].message, /Duplicate JSON property/i);
  assert.equal(result.diagnostics[0].specRef.anchor, '3-document-and-authoring-rules');
  assert.equal(result.diagnostics[0].location?.line, 1);
});

test('inspectDocument validates a strict valid event with summary, conversions, and preview', () => {
  const result = inspectDocument(pyconRaw(), {
    mode: 'strict',
    now: new Date('2026-09-01T00:00:00Z'),
    freshness: 'fresh',
  });

  assert.equal(result.state, 'valid');
  assert.equal(result.mode, 'strict');
  assert.deepEqual(result.stages, { parse: 'passed', document: 'passed' });
  assert.equal(result.diagnostics.length, 0);
  assert.equal(result.warnings.length, 0);
  assert.ok(result.event);
  assert.ok(result.summary);
  assert.equal(result.summary.title, result.event.title);
  assert.equal(result.summary.status, result.event.status);
  assert.equal(result.summary.startsAt, result.event.starts_at);
  assert.equal(result.summary.organizerName, result.event.organizer.name);
  assert.equal(result.summary.locationType, result.event.location.type);
  assert.equal(result.summary.url, result.event.url);
  assert.ok(result.summary.identity.length > 0);
  assert.ok(Array.isArray(result.summary.coOrganizers));

  assert.ok(result.conversions);
  assert.equal(result.conversions.schemaOrg.result['@type'], 'Event');
  assert.ok(result.conversions.schemaOrg.diagnostics.length > 0);
  assert.ok('result' in result.conversions.jsCalendar);
  assert.ok('result' in result.conversions.iCalendar);

  assert.ok(result.consumerPreview);
  assert.ok(result.consumerPreview.policy);
  assert.ok(result.consumerPreview.pricing);
  assert.match(result.consumerPreview.html, /<h1>/);
});

test('inspectDocument returns normalized diagnostics with line/column and specRef for invalid docs', () => {
  const event = buildNightWithTickets();
  event.tickets[0].price.currency = 'php';
  event.registration.opens_at = '2026-11-12T00:00:00+08:00';
  event.registration.closes_at = '2026-11-10T00:00:00+08:00';
  const raw = JSON.stringify(event, null, 2);

  const result = inspectDocument(raw, { mode: 'strict' });
  assert.equal(result.state, 'invalid');
  assert.deepEqual(result.stages, { parse: 'passed', document: 'failed' });
  assert.ok(result.totalDiagnostics >= 2);

  const currencyErr = result.diagnostics.find((d) => d.path === '/tickets/0/price/currency');
  assert.ok(currencyErr);
  assert.match(currencyErr.message, /uppercase currency/);
  assert.equal(currencyErr.specRef.anchor, '7-registration-and-ticket-discovery');
  assert.ok(currencyErr.location);
  assert.equal(raw.slice(currencyErr.location.startOffset, currencyErr.location.endOffset), '"php"');

  const closeErr = result.diagnostics.find((d) => d.path === '/registration/closes_at');
  assert.ok(closeErr);
  assert.match(closeErr.message, /after it opens/);
  assert.ok(closeErr.location && closeErr.location.line > 1);
});

test('consumer mode normalizes harmless slips with warnings and still rejects invalid required fields', () => {
  const event = buildNightWithTickets();
  event.summary = '   ';
  event.status_note = null;
  event.tags = ['Community', 'community', ''];
  event.tickets[0].price.currency = 'php';
  const raw = JSON.stringify(event, null, 2);

  const valid = inspectDocument(raw, { mode: 'consumer', now: new Date('2026-10-30T09:00:00Z') });
  assert.equal(valid.state, 'valid');
  assert.equal(valid.mode, 'consumer');
  assert.ok(valid.normalizedJson);
  assert.ok(valid.event);
  assert.equal(valid.event.tickets?.[0].price?.currency, 'PHP');
  assert.deepEqual(valid.event.tags, ['Community']);
  assert.equal(valid.event.summary, undefined);
  assert.equal(valid.event.status_note, undefined);

  assert.ok(valid.warnings.some((w) => w.code === 'normalized-currency' && w.location !== null));
  assert.ok(valid.warnings.some((w) => w.code === 'tag-duplicate-deduped' && w.path === '/tags/1'));
  assert.ok(valid.warnings.some((w) => w.code === 'normalized-empty-optional' && w.path === '/summary'));
  assert.ok(valid.warnings.some((w) => w.code === 'normalized-empty-optional' && w.path === '/status_note'));
  assert.ok(valid.warnings.every((w) => Boolean(w.specRef.anchor)));

  const missingRequired = { ...event };
  delete missingRequired.title;
  const invalid = inspectDocument(JSON.stringify(missingRequired, null, 2), { mode: 'consumer' });
  assert.equal(invalid.state, 'invalid');
  assert.deepEqual(invalid.stages, { parse: 'passed', document: 'failed' });
  assert.ok(invalid.diagnostics.some((d) => d.path === '/title'));
  assert.ok(invalid.warnings.length > 0);
});

test('date-only and postponed events report JSCalendar and iCalendar decline diagnostics', () => {
  const dateOnly = buildNight();
  dateOnly.starts_at = '2026-11-14';
  delete dateOnly.ends_at;
  const dateOnlyResult = inspectDocument(JSON.stringify(dateOnly, null, 2));
  assert.equal(dateOnlyResult.state, 'valid');
  assert.equal(dateOnlyResult.conversions?.jsCalendar.result, null);
  assert.match(dateOnlyResult.conversions?.jsCalendar.diagnostics[0] ?? '', /Declined:/);
  assert.equal(dateOnlyResult.conversions?.iCalendar.result, null);
  assert.match(dateOnlyResult.conversions?.iCalendar.diagnostics[0] ?? '', /Declined:/);

  const postponed = buildNightWithTickets();
  postponed.status = 'postponed';
  const postponedResult = inspectDocument(JSON.stringify(postponed, null, 2));
  assert.equal(postponedResult.state, 'valid');
  assert.equal(postponedResult.conversions?.jsCalendar.result, null);
  assert.match(postponedResult.conversions?.jsCalendar.diagnostics[0] ?? '', /postponed/i);
  assert.equal(postponedResult.conversions?.iCalendar.result, null);
  assert.match(postponedResult.conversions?.iCalendar.diagnostics[0] ?? '', /postponed/i);
});

test('computeConsumerPreview updates instantaneously across freshness states and timestamps', () => {
  const event = buildNightWithTickets();
  const before = new Date('2026-10-30T09:00:00Z');
  const after = new Date('2026-12-18T12:00:00Z');

  const freshUpcoming = computeConsumerPreview(event, { now: before, freshness: 'fresh' });
  assert.equal(freshUpcoming.pricing, 'paid');
  assert.equal(freshUpcoming.policy.displayState, 'open');
  assert.equal(freshUpcoming.policy.allowActivePrompts, true);
  assert.match(freshUpcoming.html, />Register<\/a>/);

  const staleUpcoming = computeConsumerPreview(event, { now: before, freshness: 'stale' });
  assert.equal(staleUpcoming.policy.allowActivePrompts, false);
  assert.equal(staleUpcoming.policy.cautious, true);
  assert.match(staleUpcoming.html, /stale/i);
  assert.doesNotMatch(staleUpcoming.html, />Register<\/a>/);

  const unknownUpcoming = computeConsumerPreview(event, { now: before, freshness: 'unknown' });
  assert.equal(unknownUpcoming.policy.allowActivePrompts, false);
  assert.equal(unknownUpcoming.policy.cautious, true);
  assert.match(unknownUpcoming.html, /unknown/i);
  assert.doesNotMatch(unknownUpcoming.html, />Register<\/a>/);

  const freshPast = computeConsumerPreview(event, { now: after, freshness: 'fresh' });
  assert.equal(freshPast.policy.displayState, 'suppressed');
  assert.equal(freshPast.policy.allowActivePrompts, false);
  assert.doesNotMatch(freshPast.html, />Register<\/a>/);
});

test('inspectDocument populates identitySource, publisher, updatedAt, sameAs, and provenance disclosure', () => {
  const explicitEvent = buildNightWithTickets();
  explicitEvent.id = 'urn:uuid:11111111-2222-4333-8444-555555555555';
  explicitEvent.publisher = {
    name: 'Local Tech Directory',
    url: 'https://directory.example.net',
  };
  explicitEvent.same_as = ['https://mirror.example.org/events/build-night-2026-11'];
  explicitEvent.extensions = {
    'openajang:provenance-unstable': {
      method: 'merged',
      sources: [
        {
          url: 'https://community.example.org/events/build-night-2026-11',
          role: 'primary',
          format: 'html',
          upstream_modified_at: '2026-10-01T12:00:00Z',
        },
        {
          url: 'https://mirror.example.net/events/build-night',
          role: 'conflicting',
          format: 'schema.org',
        },
      ],
      conflicted_fields: ['location.physical.name'],
      converted_by: 'example-converter/0.1',
      note: 'Secondary listing shows a different room name.',
    },
  };

  const withExplicit = inspectDocument(JSON.stringify(explicitEvent, null, 2));
  assert.equal(withExplicit.state, 'valid');
  assert.equal(withExplicit.summary?.identity, explicitEvent.id);
  assert.equal(withExplicit.summary?.identitySource, 'explicit-id');
  assert.deepEqual(withExplicit.summary?.publisher, {
    name: 'Local Tech Directory',
    url: 'https://directory.example.net',
  });
  assert.equal(withExplicit.summary?.updatedAt, explicitEvent.updated_at);
  assert.deepEqual(withExplicit.summary?.sameAs, [
    'https://mirror.example.org/events/build-night-2026-11',
  ]);
  assert.deepEqual(withExplicit.summary?.provenanceDisclosure, {
    method: 'merged',
    sources: [
      {
        url: 'https://community.example.org/events/build-night-2026-11',
        role: 'primary',
        format: 'html',
        upstreamModifiedAt: '2026-10-01T12:00:00Z',
      },
      {
        url: 'https://mirror.example.net/events/build-night',
        role: 'conflicting',
        format: 'schema.org',
      },
    ],
    conflictedFields: ['location.physical.name'],
    convertedBy: 'example-converter/0.1',
    note: 'Secondary listing shows a different room name.',
  });

  const urlFallbackEvent = buildNight();
  delete urlFallbackEvent.id;
  delete urlFallbackEvent.publisher;
  delete urlFallbackEvent.same_as;
  delete urlFallbackEvent.extensions;

  const fallback = inspectDocument(JSON.stringify(urlFallbackEvent, null, 2));
  assert.equal(fallback.state, 'valid');
  assert.equal(fallback.summary?.identity, urlFallbackEvent.url);
  assert.equal(fallback.summary?.identitySource, 'url-fallback');
  assert.equal(fallback.summary?.publisher, undefined);
  assert.deepEqual(fallback.summary?.sameAs, []);
  assert.equal(fallback.summary?.provenanceDisclosure, undefined);
});

test('inspectDocument marks malformed openajang:provenance-unstable values without failing core validation', () => {
  const fixtures = JSON.parse(
    readFileSync(
      new URL('../../../extensions/openajang-provenance-unstable/fixtures.json', import.meta.url),
      'utf8',
    ),
  ) as Array<{ name: string; valid: boolean; value: unknown }>;

  for (const fixture of fixtures) {
    const doc = buildNight();
    doc.extensions = {
      'openajang:provenance-unstable': fixture.value,
    };
    const res = inspectDocument(JSON.stringify(doc, null, 2));
    assert.equal(res.state, 'valid', `core doc should remain valid for fixture: ${fixture.name}`);
    assert.ok(res.summary?.provenanceDisclosure, `disclosure should exist for fixture: ${fixture.name}`);
    assert.equal(
      Boolean(res.summary.provenanceDisclosure.malformed),
      !fixture.valid,
      `malformed flag mismatch for fixture: ${fixture.name}`,
    );
  }
});

test('compareInspectedRevisions handles updates, unchanged rebuilds, rollbacks, id splits, and errors', () => {
  const baseEvent = buildNightWithTickets();
  baseEvent.id = 'https://community.example.org/events/build-night-2026-11';
  baseEvent.publisher = { name: 'Community Host' };
  baseEvent.updated_at = '2026-10-15T10:00:00Z';

  // Empty & invalid JSON & schema-invalid candidate
  assert.equal(compareInspectedRevisions(baseEvent, '  ').state, 'empty');
  assert.equal(compareInspectedRevisions(baseEvent, 'x'.repeat(1024 * 1024 + 1)).state, 'error');

  const badJson = compareInspectedRevisions(baseEvent, '{"title": ');
  assert.equal(badJson.state, 'invalid');
  assert.ok(badJson.diagnostics.length > 0);

  const missingTitle = { ...baseEvent };
  delete missingTitle.title;
  const schemaInvalid = compareInspectedRevisions(baseEvent, JSON.stringify(missingTitle));
  assert.equal(schemaInvalid.state, 'invalid');
  assert.ok(schemaInvalid.diagnostics.some((d) => d.path === '/title'));

  // Consumer mode accepts normalized optional slips
  const normalizedCandidate = structuredClone(baseEvent);
  normalizedCandidate.updated_at = '2026-10-16T10:00:00Z';
  normalizedCandidate.summary = '   ';
  normalizedCandidate.tickets[0].price.currency = 'php';
  assert.equal(
    compareInspectedRevisions(baseEvent, JSON.stringify(normalizedCandidate), { mode: 'strict' }).state,
    'invalid',
  );
  const consumerOk = compareInspectedRevisions(
    baseEvent,
    JSON.stringify(normalizedCandidate),
    { mode: 'consumer' },
  );
  assert.equal(consumerOk.state, 'compared');
  assert.ok(consumerOk.warnings.length > 0);

  // Unchanged rebuild (only updated_at & $schema differ)
  const rebuild = structuredClone(baseEvent);
  rebuild.updated_at = '2026-10-20T10:00:00Z';
  const unchanged = compareInspectedRevisions(baseEvent, JSON.stringify(rebuild));
  assert.equal(unchanged.state, 'compared');
  assert.equal(unchanged.comparison?.sameId, true);
  assert.equal(unchanged.comparison?.changed, false);
  assert.equal(unchanged.comparison?.impact, 'none');
  assert.equal(unchanged.comparison?.staleUpdatedAt, false);
  assert.equal(unchanged.exportUidSplit, false);
  assert.match(unchanged.guidance ?? '', /skip emitting/i);

  // Same-ID update with publisher and registration URL change
  const updated = structuredClone(baseEvent);
  updated.updated_at = '2026-10-18T12:00:00Z';
  updated.publisher = { name: 'Regional Mirror' };
  updated.registration.url = 'https://mirror.example.org/events/build-night/register';
  const updateResult = compareInspectedRevisions(baseEvent, JSON.stringify(updated));
  assert.equal(updateResult.state, 'compared');
  assert.equal(updateResult.comparison?.sameId, true);
  assert.equal(updateResult.comparison?.changed, true);
  assert.equal(updateResult.comparison?.staleUpdatedAt, false);
  assert.equal(updateResult.previousPublisherName, 'Community Host');
  assert.equal(updateResult.candidatePublisherName, 'Regional Mirror');
  assert.equal(updateResult.publisherChanged, true);
  assert.equal(updateResult.registrationUrlChanged, true);
  assert.equal(
    updateResult.previousRegistrationUrl,
    'https://community.example.org/events/build-night-2026-11/register',
  );
  assert.equal(
    updateResult.candidateRegistrationUrl,
    'https://mirror.example.org/events/build-night/register',
  );
  assert.equal(updateResult.exportUidSplit, false);
  assert.equal(updateResult.comparison?.impact, 'important');
  assert.equal(updateResult.message, 'Revision changes 2 fields (important).');

  // High-impact schedule change -> clean "high impact" wording without duplication
  const highImpact = structuredClone(baseEvent);
  highImpact.status = 'cancelled';
  highImpact.updated_at = '2026-10-18T12:30:00Z';
  const highImpactResult = compareInspectedRevisions(baseEvent, JSON.stringify(highImpact));
  assert.equal(highImpactResult.state, 'compared');
  assert.equal(highImpactResult.comparison?.impact, 'high-impact');
  assert.equal(highImpactResult.message, 'Revision changes 1 field (high impact).');

  // Minor metadata change -> clean "minor" wording
  const minorChange = structuredClone(baseEvent);
  minorChange.summary = 'Updated short summary.';
  minorChange.updated_at = '2026-10-18T12:45:00Z';
  const minorResult = compareInspectedRevisions(baseEvent, JSON.stringify(minorChange));
  assert.equal(minorResult.state, 'compared');
  assert.equal(minorResult.comparison?.impact, 'minor');
  assert.equal(minorResult.message, 'Revision changes 1 field (minor).');

  // Publisher URL-only change must still report publisherChanged: true
  const pubUrlOnly = structuredClone(baseEvent);
  pubUrlOnly.publisher = { name: 'Community Host', url: 'https://new-host.example.org/' };
  pubUrlOnly.updated_at = '2026-10-18T13:00:00Z';
  const pubUrlResult = compareInspectedRevisions(baseEvent, JSON.stringify(pubUrlOnly));
  assert.equal(pubUrlResult.state, 'compared');
  assert.equal(pubUrlResult.publisherChanged, true);
  assert.equal(pubUrlResult.previousPublisherUrl, undefined);
  assert.equal(pubUrlResult.candidatePublisherUrl, 'https://new-host.example.org/');

  // Timestamp rollback / non-advancing updated_at
  const rollback = structuredClone(baseEvent);
  rollback.title = 'Build Night (Updated Room)';
  rollback.updated_at = '2026-10-14T10:00:00Z';
  const rollbackResult = compareInspectedRevisions(baseEvent, JSON.stringify(rollback));
  assert.equal(rollbackResult.state, 'compared');
  assert.equal(rollbackResult.comparison?.changed, true);
  assert.equal(rollbackResult.comparison?.staleUpdatedAt, true);
  assert.match(rollbackResult.guidance ?? '', /updated_at/i);

  // Different-ID cross-identity conflict -> exportUidSplit
  const otherIdentity = structuredClone(baseEvent);
  otherIdentity.id = 'https://organizer.example.net/events/build-night-2026-11';
  otherIdentity.updated_at = '2026-10-19T10:00:00Z';
  const splitResult = compareInspectedRevisions(baseEvent, JSON.stringify(otherIdentity));
  assert.equal(splitResult.state, 'compared');
  assert.equal(splitResult.comparison?.sameId, false);
  assert.equal(splitResult.exportUidSplit, true);
  assert.match(splitResult.guidance ?? '', /@id.*UID/i);
});
