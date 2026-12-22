import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Test public API
import {
  validate,
  validateSafe,
  validateForConsumer,
  parseEvent,
  parseJsonStrict,
  eventId,
  classifyPricing,
  classifyEventTiming,
  eventActionPolicy,
  compareEventRevisions,
  OPENAJANG_VERSION,
  SCHEMA_ID,
  EVENT_SCHEMA,
  OpenAjangValidationError,
  type OpenAjangEvent
} from '../dist/index.js';

import {
  classifyEventTiming as adapterClassifyEventTiming,
  registrationAction,
  toSchemaOrg,
  toJSCalendar,
  toICalendar
} from '../dist/adapters.js';
import ICAL from 'ical.js';

// Internal helpers for deep unit tests
import { parseStamp, compareStamps, isValidUrl, isValidUri } from '../dist/parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../');
const EXAMPLES_DIR = path.join(ROOT, 'examples');

test('bundled schema matches the published source', () => {
  assert.deepStrictEqual(EVENT_SCHEMA, JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/0.1/event.json'), 'utf8')));
});

test('OPENAJANG_VERSION preserves literal type', () => {
  const v: OpenAjangEvent['openajang'] = OPENAJANG_VERSION;
  assert.equal(v, '0.1');
});

test('JSON property names cannot change the parsed object prototype', () => {
  const value = parseJsonStrict('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
  assert.strictEqual(Object.getPrototypeOf(value), Object.prototype);
  assert.deepStrictEqual(value.__proto__, { polluted: true });
});

test('parser rejects unpaired Unicode and validation returns structured errors', () => {
  assert.throws(() => parseJsonStrict('{"x":"\\ud800"}'));
  const result = validateSafe({});
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.code === 'required' && error.path === ''));
});

test('tag uniqueness uses Unicode case folding', () => {
  const event = baseline();
  assert.doesNotThrow(() => validate({ ...event, tags: ['i', 'ı'] }));
  assert.throws(() => validate({ ...event, tags: ['Straße', 'STRASSE'] }));
});

function baseline() {
  return {
    openajang: OPENAJANG_VERSION,
    $schema: SCHEMA_ID,
    type: 'event',
    id: 'urn:uuid:514f2697-c7d6-4fa0-975b-8c682a5dcf87',
    url: 'https://example.org/events/build-night-2026',
    title: 'Community Build Night',
    status: 'scheduled',
    starts_at: '2026-11-14T18:00:00+08:00',
    ends_at: '2026-11-14T20:00:00+08:00',
    organizer: { name: 'Example Community' },
    location: { type: 'physical', physical: { name: 'Community Hall' } },
    registration: {
      required: true,
      status: 'open',
      url: 'https://docs.google.com/forms/d/e/EXAMPLE/viewform'
    },
    updated_at: '2026-10-29T08:00:00Z'
  };
}

test('all eight examples validate', () => {
  const files = fs.readdirSync(EXAMPLES_DIR).filter(f => f.endsWith('.openajang.json'));
  assert.strictEqual(files.length, 8);
  for (const f of files) {
    const raw = fs.readFileSync(path.join(EXAMPLES_DIR, f), 'utf-8');
    const parsed = parseJsonStrict(raw);
    const validated = validate(parsed);
    assert.ok(validated);
    assert.strictEqual(validated.type, 'event');
  }
});

test('extension-free fallbacks retain description', () => {
  const files = fs.readdirSync(EXAMPLES_DIR).filter(f => f.endsWith('.openajang.json'));
  for (const f of files) {
    const raw = fs.readFileSync(path.join(EXAMPLES_DIR, f), 'utf-8');
    const d: any = parseJsonStrict(raw);
    delete d.extensions;
    const validated = validate(d);
    assert.ok(validated.description);
  }
});

test('unknown properties ignored at all levels', () => {
  const d: any = baseline();
  d.future = null;
  d.organizer.future = { any: null };
  d.location.physical.future = true;
  assert.doesNotThrow(() => validate(d));
});

test('required fields validation', () => {
  const required = [
    'openajang',
    'type',
    'url',
    'title',
    'status',
    'starts_at',
    'location',
    'organizer',
    'updated_at'
  ];
  for (const field of required) {
    const d: any = baseline();
    delete d[field];
    assert.throws(() => validate(d), OpenAjangValidationError);
  }

  // $schema is optional as long as openajang is present.
  const withoutSchema: any = baseline();
  delete withoutSchema.$schema;
  assert.doesNotThrow(() => validate(withoutSchema));
});

test('invalid scalar values rejected', () => {
  const cases: Array<[string, any]> = [
    ['openajang', '0.2'],
    ['title', ' '],
    ['title', null],
    ['type', 'Event'],
    ['status', 'sold_out'],
    ['$schema', 'not-a-url'],
    ['$schema', 'ftp://example.org/schema/other.json'],
    ['url', 'ftp://example.org/a'],
    ['url', 'https://user:secret@example.org/a'],
    ['url', 'https://example.org:99999/a'],
    ['id', 'relative-id'],
    ['time_zone', 'Moon/Tranquility'],
    ['language', 'en--US']
  ];
  for (const [field, val] of cases) {
    const d: any = baseline();
    d[field] = val;
    assert.throws(() => validate(d), OpenAjangValidationError, `Should fail for ${field}=${val}`);
  }
});

test('strict json parsing rules', () => {
  assert.throws(() => parseJsonStrict('{"title":"a","title":"b"}'));
  assert.throws(() => parseJsonStrict('{"x":NaN}'));
  assert.throws(() => parseJsonStrict('{"x":Infinity}'));
  assert.throws(() => parseJsonStrict('{"x":-Infinity}'));
  assert.throws(() => parseJsonStrict('{"x":1e400}'));
  assert.throws(() => parseJsonStrict('{"x":' + '9'.repeat(310) + '}'));

  const d: any = baseline();
  d.title = '\ud800';
  assert.throws(() => validate(d), OpenAjangValidationError);
});

test('uri and url rules', () => {
  for (const val of [
    'https://example.org/<script>',
    'https://example.org/%broken',
    'https://example.org/a#b#c',
    'https://example.org/é',
    'https:example.org/event',
    'https:/example.org/event',
    'https:///event',
    'https://example.org/event\n',
    'https://example.org/%2',
    'https://example.org/%zz',
    'https://example.org%2f/event',
    'https://example.org/a b',
    'https://user:@example.org/event',
    'https://@example.org/event',
    'https://999.1.1.1/event',
    'https://[2001:db8:::1]/event'
  ]) {
    const d: any = baseline();
    d.url = val;
    assert.throws(() => validate(d), OpenAjangValidationError, `Should fail for url ${val}`);
  }
  for (const val of [
    'https://example.org/%C3%A9',
    'https://example.org:/event',
    'https://example.org:080/event',
    'https://[2001:db8::1]:443/event'
  ]) {
    const d: any = baseline();
    d.url = val;
    assert.doesNotThrow(() => validate(d), `Should accept url ${val}`);
  }
  for (const id of ['urn:example:event\n', 'urn:example:%zz']) {
    const d: any = baseline();
    d.id = id;
    assert.throws(() => validate(d), OpenAjangValidationError, `Should fail for id ${id}`);
  }
  const d: any = baseline();
  d.url = 'https://example.org/%C3%A9';
  assert.doesNotThrow(() => validate(d));
});

test('date and date-time ordering and rules', () => {
  for (const bad of [
    '2026-02-30',
    '2026-11-14T18:00:00',
    '2026-11-14T18:00:60Z',
    '2026-11-14t18:00:00z',
    '2026-11-14T18:00:00-00:00',
    '2026-11-14T18:00:00+08:99'
  ]) {
    const d: any = baseline();
    d.starts_at = bad;
    assert.throws(() => validate(d), OpenAjangValidationError, `Should fail for starts_at ${bad}`);
  }

  for (const end of ['2026-11-14', '2026-11-14T18:00:00+08:00', '2026-11-14T17:00:00+08:00']) {
    const d: any = baseline();
    d.ends_at = end;
    assert.throws(() => validate(d), OpenAjangValidationError, `Should fail for ends_at ${end}`);
  }

  const d: any = baseline();
  d.starts_at = '2026-11-14';
  d.ends_at = '2026-11-14';
  assert.doesNotThrow(() => validate(d));
  d.ends_at = '2026-11-13';
  assert.throws(() => validate(d), OpenAjangValidationError);
});

test('date-time offset ordering at calendar-year boundaries', () => {
  const d: any = baseline();
  d.starts_at = '0001-01-01T00:00:00+01:00';
  d.ends_at = '0001-01-01T00:00:00Z';
  assert.doesNotThrow(() => validate(d));
  d.starts_at = '9999-12-31T23:59:59Z';
  d.ends_at = '9999-12-31T23:59:59-01:00';
  assert.doesNotThrow(() => validate(d));
});

test('rescheduled history precision and validation', () => {
  const d: any = baseline();
  d.status = 'rescheduled';
  d.previous_starts_at = ['2026-10-17'];
  assert.doesNotThrow(() => validate(d));

  // Current start instant match rejected
  d.previous_starts_at = ['2026-11-14T10:00:00Z']; // same as 18:00+08:00
  assert.throws(() => validate(d), OpenAjangValidationError);

  // Duplicates rejected
  d.previous_starts_at = ['2026-10-17', '2026-10-17'];
  assert.throws(() => validate(d), OpenAjangValidationError);

  // Missing previous_starts_at rejected for rescheduled
  delete d.previous_starts_at;
  assert.throws(() => validate(d), OpenAjangValidationError);
});

test('microsecond fractional seconds limit', () => {
  const d: any = baseline();
  d.starts_at = '2026-11-14T10:00:00.000001Z';
  d.ends_at = '2026-11-14T10:00:00.000002Z';
  assert.doesNotThrow(() => validate(d));
  assert.ok(compareStamps(d.ends_at, d.starts_at) > 0);
  assert.strictEqual(compareStamps('2026-11-14T10:00:00.5Z', '2026-11-14T10:00:00.500000Z'), 0);

  d.ends_at = '2026-11-14T10:00:00.000000Z';
  assert.throws(() => validate(d), OpenAjangValidationError);

  // Beyond 6 fractional digits (nanoseconds) is rejected.
  d.starts_at = '2026-11-14T10:00:00.0000001Z';
  d.ends_at = '2026-11-14T10:00:00.0000002Z';
  assert.throws(() => validate(d), OpenAjangValidationError);
  assert.throws(() => parseStamp('2026-11-14T10:00:00.1234567Z'), OpenAjangValidationError);
});

test('location rules and venue status', () => {
  const cases = [
    { type: 'physical', physical: {} },
    { type: 'virtual', virtual: {} },
    { type: 'virtual', virtual: { status: 'confirmed' } },
    { type: 'virtual', virtual: { status: 'tentative', platform: 'Zoom' } },
    { type: 'virtual', virtual: { url: 'https://example.org/info' }, physical: { name: 'Hall' } },
    { type: 'hybrid', physical: { name: 'Hall' } },
    { type: 'physical', physical: { name: 'Hall', coordinates: { latitude: 91, longitude: 0 } } },
    { type: 'physical', physical: { name: 'Hall', address: { country: 'ZZ' } } }
  ];
  for (const loc of cases) {
    const d: any = baseline();
    d.location = loc;
    assert.throws(() => validate(d), OpenAjangValidationError);
  }

  // Placeholder venue names are allowed by strict validate() and warned in validateForConsumer().
  const placeholder: any = baseline();
  placeholder.location = { type: 'physical', physical: { name: 'TBA' } };
  assert.doesNotThrow(() => validate(placeholder));
  const placeholderConsumer = validateForConsumer(placeholder);
  assert.strictEqual(placeholderConsumer.valid, true);
  assert.ok(placeholderConsumer.warnings.some(w => w.code === 'placeholder-venue' && w.path === '/location/physical/name'));

  // To be announced physical venue
  const d: any = baseline();
  d.location = {
    type: 'physical',
    physical: { status: 'to_be_announced', address: { country: 'PH' } }
  };
  assert.doesNotThrow(() => validate(d));

  // Virtual variants: url only, instructions only, tentative with instructions, to_be_announced.
  for (const virtual of [
    { url: 'https://example.org/info' },
    { instructions: 'Link emailed after RSVP' },
    { status: 'tentative', platform: 'Zoom', instructions: 'Zoom link shared a day before' },
    { status: 'to_be_announced' }
  ]) {
    d.location = { type: 'virtual', virtual };
    assert.doesNotThrow(() => validate(d), JSON.stringify(virtual));
  }

  d.location = {
    type: 'hybrid',
    physical: { name: 'Hall' },
    virtual: { url: 'https://example.org/info' }
  };
  assert.doesNotThrow(() => validate(d));
});

test('co_organizers validation and adapter mappings', () => {
  const d: any = baseline();
  d.co_organizers = [
    { name: 'Partner Group', url: 'https://partner.example.org' },
    { name: 'Sponsor Club' }
  ];
  assert.doesNotThrow(() => validate(d));

  const schemaOrg = toSchemaOrg(d).result;
  assert.ok(Array.isArray(schemaOrg.organizer));
  assert.strictEqual(schemaOrg.organizer.length, 3);
  assert.strictEqual(schemaOrg.organizer[0].name, 'Example Community');
  assert.strictEqual(schemaOrg.organizer[1].name, 'Partner Group');
  assert.strictEqual(schemaOrg.organizer[2].name, 'Sponsor Club');

  const jsCal = toJSCalendar(d).result;
  assert.ok(jsCal);
  assert.ok(jsCal.description.includes('Co-organizers: Partner Group, Sponsor Club'));
  assert.strictEqual(jsCal.links.coOrganizer0.href, 'https://partner.example.org');
  assert.strictEqual(jsCal.links.coOrganizer1, undefined);

  const { vevent } = parseIcs(icsOf(d).text);
  assert.ok(String(vevent.getFirstPropertyValue('description')).includes('Co-organizers: Partner Group, Sponsor Club'));

  d.co_organizers = [];
  assert.throws(() => validate(d), OpenAjangValidationError);
});

test('virtual location without url or non-confirmed status in adapters', () => {
  const d: any = baseline();
  d.location = {
    type: 'virtual',
    virtual: { status: 'tentative', platform: 'Jitsi', instructions: 'Check email for link' }
  };

  const schemaOut = toSchemaOrg(d);
  assert.strictEqual(schemaOut.result.location['@type'], 'VirtualLocation');
  assert.strictEqual(schemaOut.result.location.url, undefined);
  assert.strictEqual(schemaOut.result.location.name, 'Jitsi');
  assert.strictEqual(schemaOut.result.location.description, 'Check email for link');
  assert.ok(schemaOut.diagnostics.some(m => m.includes('Virtual venue certainty')));
  assert.ok(schemaOut.diagnostics.some(m => m.includes('url omitted')));

  const jsOut = toJSCalendar(d);
  assert.ok(jsOut.result);
  assert.strictEqual(jsOut.result.virtualLocations, undefined);
  assert.ok(jsOut.result.description.includes('Virtual attendance:'));
  assert.ok(jsOut.result.description.includes('Jitsi'));
  assert.ok(jsOut.diagnostics.some(m => m.includes('uri is absent')));

  const icsOut = icsOf(d);
  const desc = String(parseIcs(icsOut.text).vevent.getFirstPropertyValue('description'));
  assert.ok(desc.includes('Online (Jitsi) [tentative]: link not published'));
  assert.ok(!desc.includes('undefined'));
  assert.ok(icsOut.diagnostics.some(m => m.includes('Virtual venue certainty')));
});

test('tickets and tags validation', () => {
  for (const amount of ['-1', '01', '1e2', 'PHP 10', '1,000', '1.']) {
    const d: any = baseline();
    d.tickets = [{ id: 'general', name: 'General', price: { amount, currency: 'PHP' } }];
    assert.throws(() => validate(d), OpenAjangValidationError, `Should fail for amount ${amount}`);
  }

  // Duplicate ticket ids
  const d: any = baseline();
  d.tickets = [
    { id: 'a', name: 'A' },
    { id: 'a', name: 'B' }
  ];
  assert.throws(() => validate(d), OpenAjangValidationError);

  // Duplicate tags after case folding
  d.tickets = undefined;
  d.tags = ['Straße', 'STRASSE'];
  assert.throws(() => validate(d), OpenAjangValidationError);

  // Valid free ticket
  d.tags = undefined;
  d.tickets = [{ id: 'free', name: 'Free', price: { amount: '0', currency: 'PHP' } }];
  assert.doesNotThrow(() => validate(d));

  // Invalid currency
  d.tickets[0].price.currency = 'ZZZ';
  assert.throws(() => validate(d), OpenAjangValidationError);
});

test('reserved schedule property rejected', () => {
  const d: any = baseline();
  d.schedule = { type: 'weekly' };
  assert.throws(() => validate(d), OpenAjangValidationError);
});

test('registration actions', () => {
  const states: Array<[string | undefined, string | null]> = [
    ['open', 'Register'],
    ['waitlist', 'Join waitlist'],
    ['unknown', 'View registration'],
    [undefined, 'View registration'],
    ['closed', null],
    ['not_yet_open', null]
  ];

  for (const [state, label] of states) {
    const d: any = baseline();
    if (state !== undefined) {
      d.registration.status = state;
    } else {
      delete d.registration.status;
    }
    const act = registrationAction(d);
    assert.strictEqual(act ? act.label : null, label);
  }

  for (const st of ['cancelled', 'postponed', 'completed']) {
    const d: any = baseline();
    d.status = st;
    assert.strictEqual(registrationAction(d), null);
  }
});

test('registration policy contextual actions and old compatibility', () => {
  const d: any = baseline();
  const future = { now: new Date('2026-10-30T09:00:00Z'), freshness: 'fresh' as const };
  assert.strictEqual(registrationAction(d)?.label, 'Register');
  assert.strictEqual(eventActionPolicy(d, future).action?.label, 'Register');
  assert.strictEqual(eventActionPolicy(d, { now: Date.parse('2026-10-30T09:00:00Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.deepStrictEqual(toSchemaOrg(d).result.potentialAction, {
    '@type': 'Action',
    identifier: 'registration',
    name: 'Register',
    target: d.registration.url
  });

  for (const status of ['cancelled', 'postponed', 'completed']) {
    const event: any = baseline();
    event.status = status;
    const policy = eventActionPolicy(event, future);
    assert.strictEqual(policy.action, null);
    assert.strictEqual(policy.displayState, 'suppressed');
    assert.strictEqual(policy.allowActivePrompts, false);
    assert.strictEqual(event.registration.status, 'open');
    assert.strictEqual(registrationAction(event), null);
  }

  const states: Array<[string, string | null, string]> = [
    ['open', 'Register', 'open'],
    ['waitlist', 'Join waitlist', 'waitlist'],
    ['unknown', 'View registration', 'view'],
    ['closed', null, 'closed'],
    ['not_yet_open', null, 'not_yet_open']
  ];
  for (const [state, label, displayState] of states) {
    const event: any = baseline();
    event.registration.status = state;
    const policy = eventActionPolicy(event, future);
    assert.strictEqual(policy.action ? policy.action.label : null, label);
    assert.strictEqual(policy.displayState, displayState);
    assert.strictEqual(policy.allowActivePrompts, true);
  }
});

test('registration policy suppresses elapsed events and registration windows', () => {
  const fixture: any = JSON.parse(
    fs.readFileSync(path.join(EXAMPLES_DIR, 'publisher/build-night-2026-11.openajang.json'), 'utf8')
  );
  fixture.ends_at = '2026-11-14T21:00:00+08:00';
  fixture.registration.closes_at = '2026-11-10T23:59:00+08:00';
  const ended = eventActionPolicy(fixture, {
    now: new Date('2026-12-18T12:00:00Z'),
    freshness: 'fresh'
  });
  assert.deepStrictEqual(ended, { action: null, displayState: 'suppressed', allowActivePrompts: false, cautious: false, timing: 'ended' });
  assert.strictEqual(registrationAction(fixture)?.label, 'Register');

  const atKnownEnd = eventActionPolicy(fixture, {
    now: new Date('2026-11-14T13:00:00Z'),
    freshness: 'fresh'
  });
  assert.strictEqual(atKnownEnd.action, null);
  assert.strictEqual(atKnownEnd.allowActivePrompts, false);
  assert.strictEqual(atKnownEnd.cautious, false);
  assert.strictEqual(atKnownEnd.timing, 'ended');

  const ongoingExpiredWindow = eventActionPolicy(fixture, {
    now: new Date('2026-11-14T11:00:00Z'),
    freshness: 'fresh'
  });
  assert.deepStrictEqual(ongoingExpiredWindow, {
    action: { label: 'View registration', url: fixture.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'ongoing'
  });

  const futureWindow: any = baseline();
  futureWindow.registration.opens_at = '2026-11-01T00:00:00+08:00';
  futureWindow.registration.closes_at = '2026-11-10T23:59:00+08:00';
  assert.deepStrictEqual(eventActionPolicy(futureWindow, { now: new Date('2026-10-31T15:59:59Z'), freshness: 'fresh' }), {
    action: { label: 'View registration', url: futureWindow.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });
  assert.strictEqual(eventActionPolicy(futureWindow, { now: new Date('2026-10-31T16:00:00Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.deepStrictEqual(eventActionPolicy(futureWindow, { now: new Date('2026-11-10T15:59:00Z'), freshness: 'fresh' }), {
    action: { label: 'View registration', url: futureWindow.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });

  const waitlist: any = baseline();
  waitlist.registration.status = 'waitlist';
  waitlist.registration.closes_at = '2026-11-10T23:59:00+08:00';
  assert.deepStrictEqual(eventActionPolicy(waitlist, { now: new Date('2026-11-10T16:00:00Z'), freshness: 'fresh' }), {
    action: { label: 'View registration', url: waitlist.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });

  const contradictory: any = baseline();
  contradictory.registration.status = 'not_yet_open';
  contradictory.registration.opens_at = '2026-11-01T00:00:00+08:00';
  const notYetOpen = eventActionPolicy(contradictory, { now: new Date('2026-11-02T00:00:00Z'), freshness: 'fresh' });
  assert.deepStrictEqual(notYetOpen, {
    action: { label: 'View registration', url: contradictory.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });
  delete contradictory.registration.opens_at;
  contradictory.registration.closes_at = '2026-11-01T00:00:00+08:00';
  const expiredNotYetOpen = eventActionPolicy(contradictory, { now: new Date('2026-11-02T00:00:00Z'), freshness: 'fresh' });
  assert.deepStrictEqual(expiredNotYetOpen, {
    action: { label: 'View registration', url: contradictory.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });

  const validNotYetOpen: any = baseline();
  validNotYetOpen.registration.status = 'not_yet_open';
  validNotYetOpen.registration.opens_at = '2026-11-05T00:00:00+08:00';
  assert.deepStrictEqual(eventActionPolicy(validNotYetOpen, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'stale' }), {
    action: null,
    displayState: 'not_yet_open',
    allowActivePrompts: false,
    cautious: false,
    timing: 'upcoming'
  });

  const closedReg: any = baseline();
  closedReg.registration.status = 'closed';
  assert.deepStrictEqual(eventActionPolicy(closedReg, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'stale' }), {
    action: null,
    displayState: 'closed',
    allowActivePrompts: false,
    cautious: false,
    timing: 'upcoming'
  });

  const invalidWindow: any = baseline();
  invalidWindow.registration.opens_at = '2026-11-10T00:00:00Z';
  invalidWindow.registration.closes_at = '2026-11-01T00:00:00Z';
  assert.deepStrictEqual(eventActionPolicy(invalidWindow, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'fresh' }), {
    action: { label: 'View registration', url: invalidWindow.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });

  const noUrl: any = baseline();
  delete noUrl.registration.url;
  assert.deepStrictEqual(eventActionPolicy(noUrl, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'fresh' }), {
    action: null,
    displayState: 'open',
    allowActivePrompts: true,
    cautious: false,
    timing: 'upcoming'
  });
  const missing: any = baseline();
  delete missing.registration;
  assert.deepStrictEqual(eventActionPolicy(missing, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'fresh' }), {
    action: null,
    displayState: 'none',
    allowActivePrompts: true,
    cautious: false,
    timing: 'upcoming'
  });
});

test('registration policy handles date-only events and explicit zones conservatively', () => {
  const dateOnly: any = baseline();
  dateOnly.starts_at = '2026-11-14';
  delete dateOnly.ends_at;

  assert.strictEqual(eventActionPolicy(dateOnly, { now: new Date('2026-11-15T11:59:59Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.strictEqual(eventActionPolicy(dateOnly, { now: new Date('2026-11-15T12:00:00Z'), freshness: 'fresh' }).action, null);

  const zoned: any = { ...dateOnly, time_zone: 'Asia/Manila' };
  assert.strictEqual(eventActionPolicy(zoned, { now: new Date('2026-11-14T15:59:59Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.strictEqual(eventActionPolicy(zoned, { now: new Date('2026-11-14T16:00:00Z'), freshness: 'fresh' }).action, null);

  const envelope: any = { ...zoned, ends_at: '2026-11-16' };
  assert.strictEqual(eventActionPolicy(envelope, { now: new Date('2026-11-16T15:59:59Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.strictEqual(eventActionPolicy(envelope, { now: new Date('2026-11-16T16:00:00Z'), freshness: 'fresh' }).action, null);

  const future: any = { ...dateOnly, starts_at: '2026-12-05' };
  assert.strictEqual(eventActionPolicy(future, { now: new Date('2026-11-15T12:00:00Z'), freshness: 'fresh' }).action?.label, 'Register');

  const badZone: any = { ...dateOnly, time_zone: 'Not/AZone' };
  assert.strictEqual(eventActionPolicy(badZone, { now: new Date('2026-11-15T11:59:59Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.strictEqual(eventActionPolicy(badZone, { now: new Date('2026-11-15T12:00:00Z'), freshness: 'fresh' }).action, null);

  const offsetAuthoritative: any = baseline();
  offsetAuthoritative.starts_at = '2026-11-14T18:00:00+09:00';
  offsetAuthoritative.ends_at = '2026-11-14T21:00:00+09:00';
  offsetAuthoritative.time_zone = 'Asia/Manila';
  assert.strictEqual(eventActionPolicy(offsetAuthoritative, { now: new Date('2026-11-14T11:59:59Z'), freshness: 'fresh' }).action?.label, 'Register');
  assert.strictEqual(eventActionPolicy(offsetAuthoritative, { now: new Date('2026-11-14T12:00:00Z'), freshness: 'fresh' }).action, null);
});

test('registration policy handles unknown ends and source freshness conservatively', () => {
  const noEnd: any = baseline();
  delete noEnd.ends_at;
  assert.strictEqual(eventActionPolicy(noEnd, { now: new Date('2026-11-14T09:59:59Z'), freshness: 'fresh' }).action?.label, 'Register');
  const started = eventActionPolicy(noEnd, { now: new Date('2026-11-14T10:00:00Z'), freshness: 'fresh' });
  assert.strictEqual(started.action, null);
  assert.strictEqual(started.allowActivePrompts, false);

  const d: any = baseline();
  for (const freshness of ['stale', 'unknown'] as const) {
    const policy = eventActionPolicy(d, { now: new Date('2026-10-30T09:00:00Z'), freshness });
    assert.deepStrictEqual(policy, {
      action: { label: 'View registration', url: d.registration.url },
      displayState: 'view',
      allowActivePrompts: false,
      cautious: true,
      timing: 'upcoming'
    });
  }
  assert.strictEqual(eventActionPolicy(d, { now: new Date(NaN), freshness: 'fresh' }).action, null);
  assert.deepStrictEqual(eventActionPolicy(d, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'missing' as any }), {
    action: { label: 'View registration', url: d.registration.url },
    displayState: 'view',
    allowActivePrompts: false,
    cautious: true,
    timing: 'upcoming'
  });

  const unknownTiming: any = baseline();
  unknownTiming.starts_at = 'tomorrow';
  const invalid = eventActionPolicy(unknownTiming, { now: new Date('2026-10-30T09:00:00Z'), freshness: 'fresh' });
  assert.strictEqual(invalid.action, null);
  assert.strictEqual(invalid.allowActivePrompts, false);
});

test('schema.org conversion on all examples', () => {
  const files = fs.readdirSync(EXAMPLES_DIR).filter(f => f.endsWith('.openajang.json'));
  for (const f of files) {
    const raw = fs.readFileSync(path.join(EXAMPLES_DIR, f), 'utf-8');
    const d: any = parseJsonStrict(raw);
    const { result, diagnostics } = toSchemaOrg(d);
    assert.strictEqual(result['@id'], eventId(d));
    assert.strictEqual(result.startDate, d.starts_at);
    assert.strictEqual(result.dateModified, undefined);
    assert.ok(diagnostics.length > 0);
  }
});

test('jscalendar conversion instant preservation and declines', () => {
  const files = fs.readdirSync(EXAMPLES_DIR).filter(f => f.endsWith('.openajang.json'));
  for (const f of files) {
    const raw = fs.readFileSync(path.join(EXAMPLES_DIR, f), 'utf-8');
    const d: any = parseJsonStrict(raw);
    const { result, diagnostics } = toJSCalendar(d);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d.starts_at)) {
      assert.strictEqual(result, null);
      assert.ok(diagnostics[0].includes('Declined'));
    } else {
      assert.ok(result);
      assert.strictEqual(result.uid, eventId(d));
      assert.strictEqual(result.timeZone, 'Etc/UTC');
      assert.ok(result.duration.startsWith('PT'));
    }
  }
});

test('jscalendar ignores unknown address properties', () => {
  const d: any = baseline();
  d.location.physical.address = { locality: 'Davao City', future_property: 'THIS IS NOT AN ADDRESS FIELD' };
  const { result } = toJSCalendar(d);
  assert.ok(result);
  assert.equal(result.locations.venue.description, 'Davao City');
  d.location.physical.address = { future_property: 'THIS IS NOT AN ADDRESS FIELD' };
  const unknownOnly = toJSCalendar(d).result;
  assert.ok(unknownOnly);
  assert.equal(unknownOnly.locations.venue.description, undefined);
  d.location.physical.status = 'tentative';
  const tentative = toJSCalendar(d).result;
  assert.ok(tentative);
  assert.equal(tentative.locations.venue.description, 'Venue status: tentative');
});

function parseIcs(text: string) {
  const comp = new ICAL.Component(ICAL.parse(text));
  const vevent = comp.getFirstSubcomponent('vevent');
  assert.ok(vevent);
  return { comp, vevent: vevent as any };
}

function icsOf(d: any, options?: any) {
  const { result, diagnostics } = toICalendar(d, options);
  assert.ok(result, diagnostics.join('; '));
  return { text: result as string, diagnostics };
}

test('icalendar ignores unknown address properties', () => {
  const d: any = baseline();
  d.location.physical.address = { locality: 'Davao City', future_property: 'THIS IS NOT AN ADDRESS FIELD' };
  const { vevent } = parseIcs(icsOf(d).text);
  assert.equal(vevent.getFirstPropertyValue('location'), 'Community Hall, Davao City');
});

test('icalendar export maps a timed event to exact UTC instants', () => {
  const d: any = baseline();
  const { text } = icsOf(d);
  assert.ok(text.includes('\r\nDTSTART:20261114T100000Z\r\n'));
  assert.ok(text.includes('\r\nDTEND:20261114T120000Z\r\n'));
  const { comp, vevent } = parseIcs(text);
  assert.strictEqual(comp.getFirstPropertyValue('version'), '2.0');
  assert.strictEqual(comp.getFirstPropertyValue('method'), null);
  assert.strictEqual(vevent.getFirstPropertyValue('uid'), d.id);
  assert.strictEqual(vevent.getFirstPropertyValue('summary'), d.title);
  assert.strictEqual(vevent.getFirstPropertyValue('status'), 'CONFIRMED');
  assert.strictEqual(vevent.getFirstPropertyValue('url'), d.url);
  assert.strictEqual(vevent.getFirstPropertyValue('location'), 'Community Hall');
  assert.strictEqual(vevent.getFirstPropertyValue('dtstart').toUnixTime(), Date.parse('2026-11-14T10:00:00Z') / 1000);
  assert.strictEqual(vevent.getFirstPropertyValue('dtend').toUnixTime(), Date.parse('2026-11-14T12:00:00Z') / 1000);
  assert.strictEqual(vevent.getFirstPropertyValue('dtstamp').toUnixTime(), Date.parse(d.updated_at) / 1000);
  assert.strictEqual(vevent.getFirstProperty('organizer'), null);
  assert.strictEqual(vevent.getFirstProperty('sequence'), null);
});

test('icalendar export preserves instants across offset and DST transitions', () => {
  const d: any = baseline();
  d.starts_at = '2026-03-08T01:30:00-05:00';
  d.ends_at = '2026-03-08T03:30:00-04:00';
  const { text } = icsOf(d);
  assert.ok(text.includes('DTSTART:20260308T063000Z'));
  assert.ok(text.includes('DTEND:20260308T073000Z'));

  d.starts_at = '2026-11-14T23:30:00-08:00';
  d.ends_at = '2026-11-15T14:15:00+05:45';
  d.time_zone = 'America/Los_Angeles';
  const out = icsOf(d);
  assert.ok(out.text.includes('DTSTART:20261115T073000Z'));
  assert.ok(out.text.includes('DTEND:20261115T083000Z'));
  assert.ok(out.diagnostics.some(n => n.includes('time_zone')));
});

test('icalendar UID is the effective event ID and stable across reschedules', () => {
  const d: any = baseline();
  const first = icsOf(d).text;
  d.status = 'rescheduled';
  d.previous_starts_at = [d.starts_at];
  d.starts_at = '2026-11-21T18:00:00+08:00';
  d.ends_at = '2026-11-21T20:00:00+08:00';
  d.updated_at = '2026-11-01T09:00:00Z';
  const second = icsOf(d, { sequence: 1 });
  const a = parseIcs(first).vevent;
  const b = parseIcs(second.text).vevent;
  assert.strictEqual(a.getFirstPropertyValue('uid'), b.getFirstPropertyValue('uid'));
  assert.notStrictEqual(a.getFirstPropertyValue('dtstart').toString(), b.getFirstPropertyValue('dtstart').toString());
  assert.strictEqual(b.getFirstPropertyValue('sequence'), 1);
  assert.strictEqual(b.getFirstPropertyValue('status'), 'CONFIRMED');
  assert.strictEqual(b.getFirstPropertyValue('dtstamp').toUnixTime(), Date.parse('2026-11-01T09:00:00Z') / 1000);
  assert.ok(second.diagnostics.some(n => n.includes('rescheduled')));
  assert.ok(String(b.getFirstPropertyValue('description')).includes('OpenAjang status: rescheduled'));

  delete d.id;
  assert.strictEqual(parseIcs(icsOf(d).text).vevent.getFirstPropertyValue('uid'), d.url);
});

test('icalendar export is deterministic and omits SEQUENCE unless supplied', () => {
  const d: any = baseline();
  const a = icsOf(d);
  assert.strictEqual(a.text, icsOf(d).text);
  assert.ok(a.diagnostics.some(n => n.startsWith('SEQUENCE omitted')));
  assert.throws(() => toICalendar(d, { sequence: -1 }), RangeError);
  assert.throws(() => toICalendar(d, { sequence: 1.5 }), RangeError);
});

test('icalendar export escapes text, folds lines, and keeps UTF-8 intact', () => {
  const d: any = baseline();
  d.title = 'Semi;colon, comma \\ backslash';
  d.description = 'Line one\r\nLine two ' + 'ñandú 🎉 '.repeat(40);
  d.location.physical.address = { street: '1 Main St', locality: 'Dávao' };
  d.tags = ['a,b', 'c'];
  const { text } = icsOf(d);
  for (const line of text.split('\r\n')) {
    assert.ok(new TextEncoder().encode(line).length <= 75, line);
  }
  assert.ok(!/\n(?!$)/.test(text.replace(/\r\n/g, '')));
  const { vevent } = parseIcs(text);
  assert.strictEqual(vevent.getFirstPropertyValue('summary'), d.title);
  const desc = String(vevent.getFirstPropertyValue('description'));
  assert.ok(desc.startsWith('Line one\nLine two ñandú 🎉'));
  assert.strictEqual(vevent.getFirstPropertyValue('location'), 'Community Hall, 1 Main St, Dávao');
  assert.deepStrictEqual(vevent.getFirstProperty('categories').getValues(), ['a,b', 'c']);
});

test('icalendar export maps cancelled to STATUS:CANCELLED and drops registration link', () => {
  const d: any = baseline();
  d.status = 'cancelled';
  const { text } = icsOf(d);
  const { vevent } = parseIcs(text);
  assert.strictEqual(vevent.getFirstPropertyValue('status'), 'CANCELLED');
  assert.ok(!String(vevent.getFirstPropertyValue('description')).includes('docs.google.com'));
});

test('icalendar export retains venue coordinates and virtual attendance', () => {
  const d: any = baseline();
  d.location = {
    type: 'hybrid',
    physical: { status: 'tentative', name: 'Hall', coordinates: { latitude: 7.07, longitude: 125.6 } },
    virtual: { url: 'https://example.org/live', platform: 'Zoom' }
  };
  const out = icsOf(d);
  const { vevent } = parseIcs(out.text);
  const geo = vevent.getFirstPropertyValue('geo');
  assert.deepStrictEqual(geo, [7.07, 125.6]);
  const desc = String(vevent.getFirstPropertyValue('description'));
  assert.ok(desc.includes('Venue status: tentative'));
  assert.ok(desc.includes('Online (Zoom): https://example.org/live'));
  assert.ok(out.diagnostics.some(n => n.includes('Venue certainty')));
});

test('icalendar export declines when fidelity cannot be preserved', () => {
  const cases: Array<[string, (d: any) => void, RegExp]> = [
    ['unknown end', d => { delete d.ends_at; }, /unknown end/],
    ['date-only', d => { d.starts_at = '2026-11-14'; d.ends_at = '2026-11-15'; }, /clock times unpublished/],
    ['date-only with unknown end', d => { d.starts_at = '2026-11-14'; delete d.ends_at; }, /clock times unpublished/],
    ['postponed', d => { d.status = 'postponed'; delete d.ends_at; }, /postponed/],
    ['postponed with known times', d => { d.status = 'postponed'; }, /postponed/],
    ['sub-second start', d => { d.starts_at = '2026-11-14T18:00:00.5+08:00'; }, /sub-second/],
    ['sub-second end', d => { d.ends_at = '2026-11-14T20:00:00.250+08:00'; }, /sub-second/],
    ['zero duration', d => { d.ends_at = d.starts_at; }, /DTEND later/]
  ];
  for (const [name, mutate, pattern] of cases) {
    const d: any = baseline();
    mutate(d);
    let r;
    try {
      r = toICalendar(d);
    } catch {
      continue; // rejected earlier by the validator
    }
    assert.strictEqual(r.result, null, name);
    assert.ok(r.diagnostics[0].startsWith('Declined'), name);
    assert.match(r.diagnostics[0], pattern, name);
  }
});

test('icalendar export accepts zero-valued fractional seconds', () => {
  const d: any = baseline();
  d.starts_at = '2026-11-14T18:00:00.000+08:00';
  assert.ok(icsOf(d).text.includes('DTSTART:20261114T100000Z'));
});

test('icalendar export of examples matches committed fixtures', () => {
  const generated = path.join(ROOT, 'generated');
  const files = fs.readdirSync(EXAMPLES_DIR).filter(f => f.endsWith('.openajang.json'));
  let produced = 0;
  for (const f of files) {
    const d: any = parseJsonStrict(fs.readFileSync(path.join(EXAMPLES_DIR, f), 'utf-8'));
    const { result } = toICalendar(d);
    const fixture = path.join(generated, f.replace('.openajang.json', '.ics'));
    if (/^\d{4}-\d{2}-\d{2}$/.test(d.starts_at)) {
      assert.strictEqual(result, null);
      assert.ok(!fs.existsSync(fixture));
    } else {
      produced++;
      assert.strictEqual(result, fs.readFileSync(fixture, 'utf-8'));
      assert.strictEqual(parseIcs(result as string).vevent.getFirstPropertyValue('uid'), d.id ?? d.url);
    }
  }
  assert.ok(produced >= 1);
});

test('validateForConsumer normalizes optional slips, warns, and preserves caller input and cancellations', () => {
  const input: any = baseline();
  input.summary = null;
  input.description = '   \u00A0\uFEFF ';
  input.same_as = [];
  input.previous_starts_at = [];
  input.organizer.email = '';
  input.location.physical.address = { street: ' ', country: 'ph' };
  input.tickets = [
    { id: 'early', name: 'Early', description: null, price: { amount: '100', currency: 'php' } }
  ];
  input.tags = ['Python', ' ', null, 'python', 'Davao'];
  input.extensions = { 'org.example:raw': null, 'org.example:blank': '  ' };
  input.custom_unknown = null;

  const snapshot = structuredClone(input);
  const res = validateForConsumer(input);

  assert.deepStrictEqual(input, snapshot);
  assert.strictEqual(res.valid, true);
  assert.deepStrictEqual(res.errors, []);
  assert.ok(res.event);
  assert.strictEqual('summary' in res.event, false);
  assert.strictEqual('description' in res.event, false);
  assert.strictEqual('same_as' in res.event, false);
  assert.strictEqual('previous_starts_at' in res.event, false);
  assert.strictEqual('email' in res.event.organizer, false);
  assert.strictEqual('street' in res.event.location.physical.address!, false);
  assert.strictEqual(res.event.location.physical.address?.country, 'PH');
  assert.strictEqual(res.event.tickets?.[0].price?.currency, 'PHP');
  assert.deepStrictEqual(res.event.tags, ['Python', 'Davao']);
  assert.deepStrictEqual(res.event.extensions, { 'org.example:raw': null, 'org.example:blank': '  ' });
  assert.strictEqual(res.event.custom_unknown, null);

  assert.ok(res.warnings.some(w => w.code === 'normalized-country' && w.path === '/location/physical/address/country'));
  assert.ok(res.warnings.some(w => w.code === 'normalized-currency' && w.path === '/tickets/0/price/currency'));
  assert.ok(res.warnings.some(w => w.code === 'tag-duplicate-deduped' && w.path === '/tags/3'));
  assert.ok(res.warnings.some(w => w.code === 'normalized-empty-optional' && w.path === '/tags/1'));
  assert.ok(res.warnings.some(w => w.code === 'normalized-empty-optional' && w.path === '/tags/2'));

  // All-blank tags omits the tags field.
  const blankTags: any = baseline();
  blankTags.tags = ['  ', null];
  const blankTagsRes = validateForConsumer(blankTags);
  assert.strictEqual(blankTagsRes.valid, true);
  assert.strictEqual('tags' in blankTagsRes.event!, false);
  assert.ok(blankTagsRes.warnings.some(w => w.code === 'normalized-empty-optional' && w.path === '/tags'));

  // Cancelled event with placeholder venue and missing time_zone on date-only stays valid with warnings.
  const cancelled: any = baseline();
  cancelled.status = 'cancelled';
  cancelled.starts_at = '2026-11-14';
  delete cancelled.ends_at;
  cancelled.location = { type: 'physical', physical: { name: 'To Be Announced' } };
  const cancelledRes = validateForConsumer(cancelled);
  assert.strictEqual(cancelledRes.valid, true);
  assert.strictEqual(cancelledRes.event?.status, 'cancelled');
  assert.ok(cancelledRes.warnings.some(w => w.code === 'placeholder-venue'));
  assert.ok(cancelledRes.warnings.some(w => w.code === 'missing-time-zone'));

  // Non-object rejected cleanly.
  const bad = validateForConsumer([1, 2, 3]);
  assert.strictEqual(bad.valid, false);
  assert.strictEqual(bad.errors[0].code, 'invalid');

  // Required physical.name when not to_be_announced is never stripped.
  const missingName: any = baseline();
  missingName.location.physical.name = '   ';
  assert.strictEqual(validateForConsumer(missingName).valid, false);

  // Required previous_starts_at when rescheduled is never stripped.
  const rescheduled: any = baseline();
  rescheduled.status = 'rescheduled';
  rescheduled.previous_starts_at = [];
  assert.strictEqual(validateForConsumer(rescheduled).valid, false);
});

test('classifyPricing handles free, paid, mixed, and unpublished states', () => {
  const mk = (tickets: unknown) => ({ ...baseline(), tickets });
  assert.strictEqual(classifyPricing(baseline()), 'unpublished');
  assert.strictEqual(classifyPricing(mk([])), 'unpublished');
  assert.strictEqual(classifyPricing(mk([{ id: 'a', name: 'A' }])), 'unpublished');
  assert.strictEqual(classifyPricing(mk([{ id: 'a', name: 'A', price: { amount: '0', currency: 'PHP' } }])), 'free');
  assert.strictEqual(
    classifyPricing(mk([
      { id: 'a', name: 'A', price: { amount: '0.00', currency: 'PHP' } },
      { id: 'b', name: 'B', price: { amount: '0', currency: 'PHP' } }
    ])),
    'free'
  );
  assert.strictEqual(
    classifyPricing(mk([
      { id: 'a', name: 'A', price: { amount: '0', currency: 'PHP' } },
      { id: 'b', name: 'B' }
    ])),
    'unpublished'
  );
  assert.strictEqual(
    classifyPricing(mk([{ id: 'a', name: 'A', price: { amount: '0.01', currency: 'PHP' } }])),
    'paid'
  );
  assert.strictEqual(
    classifyPricing(mk([
      { id: 'a', name: 'A', price: { amount: '250', currency: 'PHP' } },
      { id: 'b', name: 'B' }
    ])),
    'paid'
  );
  assert.strictEqual(
    classifyPricing(mk([
      { id: 'a', name: 'A', price: { amount: '0', currency: 'PHP' } },
      { id: 'b', name: 'B', price: { amount: '500', currency: 'PHP' } }
    ])),
    'mixed'
  );
});

test('parseEvent handles strict and resilient modes for strings and objects', () => {
  const cleanJson = JSON.stringify(baseline());
  const strictRes = parseEvent(cleanJson);
  assert.strictEqual(strictRes.valid, true);
  assert.deepStrictEqual(strictRes.errors, []);
  assert.deepStrictEqual(strictRes.warnings, []);
  assert.strictEqual(strictRes.event?.title, 'Community Build Night');

  // Duplicate JSON keys fail in both strict and resilient modes.
  const dupKeyJson = cleanJson.slice(0, -1) + ',"title":"Duplicate"}';
  const dupStrict = parseEvent(dupKeyJson);
  assert.strictEqual(dupStrict.valid, false);
  assert.strictEqual(dupStrict.errors[0].code, 'invalid');
  assert.deepStrictEqual(dupStrict.warnings, []);

  const dupResilient = parseEvent(dupKeyJson, { mode: 'resilient' });
  assert.strictEqual(dupResilient.valid, false);
  assert.strictEqual(dupResilient.errors[0].code, 'invalid');
  assert.deepStrictEqual(dupResilient.warnings, []);

  // Malformed JSON returns structured error without throwing.
  const badSyntax = parseEvent('{not json');
  assert.strictEqual(badSyntax.valid, false);
  assert.strictEqual(badSyntax.errors[0].code, 'invalid');
  assert.deepStrictEqual(badSyntax.warnings, []);

  // Optional slips fail in strict mode and normalize with warnings in resilient mode.
  const sloppy: any = baseline();
  sloppy.summary = '';
  sloppy.location.physical.address = { country: 'ph' };
  const sloppyStrict = parseEvent(JSON.stringify(sloppy));
  assert.strictEqual(sloppyStrict.valid, false);
  assert.deepStrictEqual(sloppyStrict.warnings, []);

  const sloppyResilient = parseEvent(JSON.stringify(sloppy), { mode: 'resilient' });
  assert.strictEqual(sloppyResilient.valid, true);
  assert.strictEqual('summary' in sloppyResilient.event!, false);
  assert.strictEqual(sloppyResilient.event?.location.physical?.address?.country, 'PH');
  assert.ok(sloppyResilient.warnings.some(w => w.code === 'normalized-empty-optional' && w.path === '/summary'));
  assert.ok(sloppyResilient.warnings.some(w => w.code === 'normalized-country'));

  // Already-parsed object works directly.
  const fromObject = parseEvent(sloppy, { mode: 'resilient' });
  assert.strictEqual(fromObject.valid, true);
  assert.strictEqual(fromObject.event?.location.physical?.address?.country, 'PH');
});

test('validateForConsumer emits timezone-offset-mismatch warning without altering instant', () => {
  // Summer DST in America/New_York is -04:00; -05:00 should warn.
  const summerMismatch: any = baseline();
  summerMismatch.time_zone = 'America/New_York';
  summerMismatch.starts_at = '2026-07-01T10:00:00-05:00';
  summerMismatch.ends_at = '2026-07-01T12:00:00-05:00';
  const mismatchRes = validateForConsumer(summerMismatch);
  assert.strictEqual(mismatchRes.valid, true);
  assert.strictEqual(mismatchRes.event?.starts_at, '2026-07-01T10:00:00-05:00');
  assert.strictEqual(mismatchRes.event?.ends_at, '2026-07-01T12:00:00-05:00');
  assert.deepStrictEqual(
    mismatchRes.warnings.filter(w => w.code === 'timezone-offset-mismatch').map(w => w.path),
    ['/starts_at', '/ends_at']
  );

  // Strict mode remains valid with no warnings array.
  assert.strictEqual(parseEvent(summerMismatch, { mode: 'strict' }).warnings.length, 0);

  // Matching DST transition across spring-forward produces zero warnings.
  const dstTransition: any = baseline();
  dstTransition.time_zone = 'America/New_York';
  dstTransition.starts_at = '2026-03-08T01:30:00-05:00';
  dstTransition.ends_at = '2026-03-08T03:30:00-04:00';
  const dstOk = validateForConsumer(dstTransition);
  assert.strictEqual(dstOk.valid, true);
  assert.deepStrictEqual(dstOk.warnings.filter(w => w.code === 'timezone-offset-mismatch'), []);

  // Winter standard time (-05:00) matches America/New_York.
  const winterOk: any = baseline();
  winterOk.time_zone = 'America/New_York';
  winterOk.starts_at = '2026-12-15T10:00:00-05:00';
  winterOk.ends_at = '2026-12-15T12:00:00-05:00';
  assert.deepStrictEqual(validateForConsumer(winterOk).warnings.filter(w => w.code === 'timezone-offset-mismatch'), []);

  // Asia/Manila (+08:00) with Z offset warns on starts_at only when ends_at matches.
  const manilaPartial: any = baseline();
  manilaPartial.time_zone = 'Asia/Manila';
  manilaPartial.starts_at = '2026-11-14T10:00:00Z';
  manilaPartial.ends_at = '2026-11-14T20:00:00+08:00';
  const partialRes = validateForConsumer(manilaPartial);
  assert.strictEqual(partialRes.valid, true);
  assert.deepStrictEqual(
    partialRes.warnings.filter(w => w.code === 'timezone-offset-mismatch').map(w => w.path),
    ['/starts_at']
  );

  // Date-only event with time_zone emits no timezone-offset-mismatch warning.
  const dateOnly: any = baseline();
  dateOnly.time_zone = 'Asia/Manila';
  dateOnly.starts_at = '2026-11-14';
  delete dateOnly.ends_at;
  assert.deepStrictEqual(validateForConsumer(dateOnly).warnings.filter(w => w.code === 'timezone-offset-mismatch'), []);
});

test('classifyEventTiming and eventActionPolicy timing cover all states', () => {
  assert.strictEqual(classifyEventTiming, adapterClassifyEventTiming);

  const timed: any = baseline();
  assert.strictEqual(classifyEventTiming(timed, new Date('2026-11-14T09:59:59Z')), 'upcoming');
  assert.strictEqual(classifyEventTiming(timed, Date.parse('2026-11-14T10:00:00Z')), 'ongoing');
  assert.strictEqual(classifyEventTiming(timed, new Date('2026-11-14T12:00:00Z')), 'ended');

  const noEnd: any = baseline();
  delete noEnd.ends_at;
  assert.strictEqual(classifyEventTiming(noEnd, new Date('2026-11-14T10:00:00Z')), 'started');

  const dateOnly: any = baseline();
  dateOnly.starts_at = '2026-11-14';
  delete dateOnly.ends_at;
  dateOnly.time_zone = 'Asia/Manila';
  assert.strictEqual(classifyEventTiming(dateOnly, new Date('2026-11-13T15:59:59Z')), 'upcoming');
  assert.strictEqual(classifyEventTiming(dateOnly, new Date('2026-11-13T16:00:00Z')), 'date-only');
  assert.strictEqual(classifyEventTiming(dateOnly, new Date('2026-11-14T16:00:00Z')), 'ended');

  assert.strictEqual(classifyEventTiming(timed, new Date(NaN)), 'unknown');
  assert.strictEqual(classifyEventTiming({ ...timed, starts_at: 'invalid' }, new Date('2026-11-14T09:00:00Z')), 'unknown');

  // Cancelled event suppresses actions while still exposing timing.
  const cancelled: any = baseline();
  cancelled.status = 'cancelled';
  const cancelledPolicy = eventActionPolicy(cancelled, {
    now: new Date('2026-10-30T09:00:00Z'),
    freshness: 'fresh'
  });
  assert.strictEqual(cancelledPolicy.displayState, 'suppressed');
  assert.strictEqual(cancelledPolicy.timing, 'upcoming');
});

test('compareEventRevisions classifies impact tiers, identity, and stale updated_at', () => {
  const prev: any = baseline();
  const identical = {
    ...structuredClone(prev),
    $schema: 'https://openajang.org/schema/0.1/alt.json',
    updated_at: '2026-11-01T00:00:00Z',
    location: {
      physical: { name: 'Community Hall' },
      type: 'physical'
    }
  };
  assert.deepStrictEqual(compareEventRevisions(prev, identical), {
    sameId: true,
    changed: false,
    impact: 'none',
    changedFields: [],
    staleUpdatedAt: false
  });

  // Minor change with advancing updated_at.
  const minor = { ...structuredClone(prev), title: 'New Title', updated_at: '2026-10-30T08:00:00Z' };
  assert.deepStrictEqual(compareEventRevisions(prev, minor), {
    sameId: true,
    changed: true,
    impact: 'minor',
    changedFields: ['title'],
    staleUpdatedAt: false
  });

  // Important change with equal updated_at marks staleUpdatedAt true.
  const important = {
    ...structuredClone(prev),
    summary: 'Updated summary',
    tickets: [{ id: 't1', name: 'General' }],
    updated_at: '2026-10-29T16:00:00+08:00' // same instant as 08:00:00Z
  };
  assert.deepStrictEqual(compareEventRevisions(prev, important), {
    sameId: true,
    changed: true,
    impact: 'important',
    changedFields: ['summary', 'tickets'],
    staleUpdatedAt: true
  });

  // High-impact change beats important and minor; earlier updated_at is stale.
  const highImpact = {
    ...structuredClone(prev),
    description: 'Moved',
    registration: { required: false },
    status: 'cancelled',
    location: { type: 'physical', physical: { name: 'Other Hall' } },
    updated_at: '2026-10-28T08:00:00Z'
  };
  assert.deepStrictEqual(compareEventRevisions(prev, highImpact), {
    sameId: true,
    changed: true,
    impact: 'high-impact',
    changedFields: ['description', 'location', 'registration', 'status'],
    staleUpdatedAt: true
  });

  // Different effective ID reports sameId: false.
  const differentId = { ...structuredClone(prev), id: 'urn:uuid:00000000-0000-0000-0000-000000000000' };
  const diffRes = compareEventRevisions(prev, differentId);
  assert.strictEqual(diffRes.sameId, false);
  assert.strictEqual(diffRes.impact, 'high-impact');
  assert.deepStrictEqual(diffRes.changedFields, ['id']);

  // Unparseable updated_at safely yields staleUpdatedAt: false.
  const badStamp = { ...structuredClone(prev), title: 'Changed', updated_at: 'not-a-timestamp' };
  assert.strictEqual(compareEventRevisions(prev, badStamp).staleUpdatedAt, false);
});
