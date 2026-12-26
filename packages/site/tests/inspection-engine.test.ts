import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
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
