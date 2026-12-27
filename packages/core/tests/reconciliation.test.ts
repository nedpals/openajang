import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  compareEventRevisions,
  eventId,
  OpenAjangValidationError,
  parseJsonStrict,
  validate
} from '../dist/index.js';
import { toICalendar, toJSCalendar, toSchemaOrg } from '../dist/adapters.js';

const FIXTURES_DIR = new URL('../../../tests/fixtures/reconciliation/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('scenarios.json', FIXTURES_DIR), 'utf8'));
const scenarios = new Map<string, any>(
  manifest.scenarios.map((row: any) => [row.id, row])
);

function loadEvent(name: string): Record<string, any> {
  return parseJsonStrict(readFileSync(new URL(name, FIXTURES_DIR), 'utf8')) as Record<string, any>;
}

function stripExtensions(doc: Record<string, any>): Record<string, any> {
  const copy = structuredClone(doc);
  delete copy.extensions;
  return copy;
}

function extractIcalLine(ical: string, prefix: string): string | undefined {
  const unfolded = ical.replace(/\r\n /g, '');
  return unfolded.split('\r\n').find((line) => line.startsWith(prefix));
}

function extractIcalDescription(ical: string): string {
  const line = extractIcalLine(ical, 'DESCRIPTION:');
  return line ? line.slice('DESCRIPTION:'.length) : '';
}

test('reconciliation manifest covers all Issue #26 scenarios and required fields', () => {
  const expected = [
    'converted-to-native-different-id',
    'survivor-republished-same-id',
    'survivor-timestamp-rollback',
    'cancellation-detached-vs-propagated',
    'atom-dual-entry-handoff',
    'atom-broken-id-swap'
  ];
  for (const id of expected) {
    const row = scenarios.get(id);
    assert.ok(row, `Missing scenario ${id}`);
    assert.equal(typeof row.expected_refresh_decision, 'string', `${id} expected_refresh_decision`);
    assert.equal(typeof row.expected_same_id, 'boolean', `${id} expected_same_id`);
    assert.equal(typeof row.expected_stale_updated_at, 'boolean', `${id} expected_stale_updated_at`);
    assert.equal(typeof row.expected_export_uid_split, 'boolean', `${id} expected_export_uid_split`);
    assert.ok(row.consumer_decision, `${id} consumer_decision`);
    assert.ok(row.consumer_policy_boundary, `${id} consumer_policy_boundary`);
  }
});

test('all reconciliation event fixtures validate strictly and after stripping extensions', () => {
  const files = readdirSync(FIXTURES_DIR).filter((name) => name.endsWith('.openajang.json')).sort();
  assert.equal(files.length, 6);
  for (const file of files) {
    const doc = loadEvent(file);
    assert.doesNotThrow(() => validate(doc), `${file} should validate strictly`);
    assert.doesNotThrow(() => validate(stripExtensions(doc)), `${file} should validate without extensions`);
  }

  const native = loadEvent('native-different-id.openajang.json');
  const nativeCancelled = loadEvent('native-cancelled.openajang.json');
  assert.equal(native.extensions, undefined);
  assert.equal(nativeCancelled.extensions, undefined);

  const survivor = loadEvent('survivor-republished.openajang.json');
  assert.ok(Array.isArray(survivor.same_as));
  for (const link of survivor.same_as) {
    assert.match(link, /^https?:\/\//);
    assert.equal(link.startsWith('urn:'), false);
  }
  assert.equal(survivor.extensions['openajang:provenance-unstable'].method, 'merged');
});

test('same_as rejects a urn:uuid identifier under 0.1 URL-only rules', () => {
  const survivor = loadEvent('survivor-republished.openajang.json');
  const withUrnSameAs = structuredClone(survivor);
  withUrnSameAs.same_as = [
    ...withUrnSameAs.same_as,
    'urn:uuid:7b1e4c92-3f6a-4d18-9c52-8e0a1b2c3d4e'
  ];
  assert.throws(
    () => validate(withUrnSameAs),
    (err: unknown) => err instanceof OpenAjangValidationError
  );
});

test('compareEventRevisions detects identity split, valid survivor update, publisher drift, and timestamp rollback', () => {
  const converted = loadEvent('converted-generated-id.openajang.json');
  const native = loadEvent('native-different-id.openajang.json');
  const survivor = loadEvent('survivor-republished.openajang.json');
  const survivorRollback = loadEvent('survivor-timestamp-rollback.openajang.json');

  const split = compareEventRevisions(converted, native);
  const splitRow = scenarios.get('converted-to-native-different-id');
  assert.equal(split.sameId, splitRow.expected_same_id);
  assert.equal(split.changed, true);
  assert.equal(split.staleUpdatedAt, splitRow.expected_stale_updated_at);

  const updated = compareEventRevisions(converted, survivor);
  const survivorRow = scenarios.get('survivor-republished-same-id');
  assert.equal(updated.sameId, survivorRow.expected_same_id);
  assert.equal(updated.changed, true);
  assert.equal(updated.staleUpdatedAt, survivorRow.expected_stale_updated_at);
  assert.ok(updated.changedFields.includes('location'));
  assert.ok(updated.changedFields.includes('same_as'));
  assert.equal(updated.changedFields.includes('publisher'), false);

  const droppedPublisher = structuredClone(survivor);
  delete droppedPublisher.publisher;
  const droppedCmp = compareEventRevisions(converted, droppedPublisher);
  assert.ok(droppedCmp.changedFields.includes('publisher'));

  const swappedPublisher = structuredClone(converted);
  swappedPublisher.publisher = { name: 'Example Community', url: 'https://organizer.example.org/' };
  swappedPublisher.updated_at = '2026-10-31T10:00:00Z';
  const swappedCmp = compareEventRevisions(converted, swappedPublisher);
  assert.equal(swappedCmp.sameId, true);
  assert.equal(swappedCmp.impact, 'important');
  assert.deepEqual(swappedCmp.changedFields, ['publisher']);

  const rollback = compareEventRevisions(converted, survivorRollback);
  const rollbackRow = scenarios.get('survivor-timestamp-rollback');
  assert.equal(rollback.sameId, rollbackRow.expected_same_id);
  assert.equal(rollback.changed, true);
  assert.equal(rollback.staleUpdatedAt, rollbackRow.expected_stale_updated_at);
});

test('adapters split converted vs native IDs and preserve survivor ID, fallback text, and diagnostics', () => {
  const converted = loadEvent('converted-generated-id.openajang.json');
  const native = loadEvent('native-different-id.openajang.json');
  const survivor = loadEvent('survivor-republished.openajang.json');

  const convSchema = toSchemaOrg(converted);
  const natSchema = toSchemaOrg(native);
  assert.notEqual(convSchema.result['@id'], natSchema.result['@id']);

  const convJs = toJSCalendar(converted);
  const natJs = toJSCalendar(native);
  assert.ok(convJs.result && natJs.result);
  assert.notEqual(convJs.result.uid, natJs.result.uid);

  const convIcal = toICalendar(converted);
  const natIcal = toICalendar(native);
  assert.ok(convIcal.result && natIcal.result);
  assert.notEqual(
    extractIcalLine(convIcal.result, 'UID:'),
    extractIcalLine(natIcal.result, 'UID:')
  );

  const survivorId = eventId(survivor as any);
  const survSchema = toSchemaOrg(survivor);
  assert.equal(survSchema.result['@id'], survivorId);
  assert.deepEqual(survSchema.result.sameAs, survivor.same_as);
  assert.equal(survSchema.result.publisher, undefined);
  assert.equal(survSchema.result.extensions, undefined);
  assert.ok(survSchema.diagnostics.some((d) => d.includes('publisher omitted')));
  assert.ok(survSchema.diagnostics.some((d) => d.includes('extensions omitted')));
  assert.match(survSchema.result.description, /Regional Events Directory/);
  assert.match(survSchema.result.description, /Confirm final details on the organizer page/);

  const survJs = toJSCalendar(survivor);
  assert.ok(survJs.result);
  assert.equal(survJs.result.uid, survivorId);
  assert.equal(survJs.result.publisher, undefined);
  assert.equal(survJs.result.same_as, undefined);
  assert.equal(survJs.result.extensions, undefined);
  for (const field of ['publisher', 'same_as', 'extensions']) {
    assert.ok(
      survJs.diagnostics.some((d) => d.includes(`${field} not preserved structurally`)),
      `JSCalendar should diagnose ${field}`
    );
  }
  assert.match(survJs.result.description, /Regional Events Directory/);
  assert.match(survJs.result.description, /Confirm final details on the organizer page/);

  const survIcal = toICalendar(survivor);
  assert.ok(survIcal.result);
  assert.equal(extractIcalLine(survIcal.result, 'UID:'), `UID:${survivorId}`);
  for (const field of ['publisher', 'same_as', 'extensions']) {
    assert.ok(
      survIcal.diagnostics.some((d) => d.includes(`${field} not preserved structurally`)),
      `iCalendar should diagnose ${field}`
    );
  }
  const survIcalDesc = extractIcalDescription(survIcal.result);
  assert.match(survIcalDesc, /Regional Events Directory/);
  assert.match(survIcalDesc, /Confirm final details on the organizer page/);
});

test('cancelled survivor suppresses registration encouragement while frozen converted ghost stays confirmed', () => {
  const ghost = loadEvent('converted-generated-id.openajang.json');
  const nativeCancelled = loadEvent('native-cancelled.openajang.json');
  const survivorCancelled = loadEvent('survivor-cancelled.openajang.json');

  assert.equal(nativeCancelled.status, 'cancelled');
  assert.equal(survivorCancelled.status, 'cancelled');
  assert.equal(ghost.status, 'scheduled');
  assert.notEqual(eventId(ghost as any), eventId(nativeCancelled as any));
  assert.equal(eventId(ghost as any), eventId(survivorCancelled as any));

  const ghostSchema = toSchemaOrg(ghost).result;
  const cancelledSchema = toSchemaOrg(survivorCancelled).result;
  assert.equal(ghostSchema.eventStatus, 'https://schema.org/EventScheduled');
  assert.ok(ghostSchema.potentialAction);
  assert.equal(cancelledSchema.eventStatus, 'https://schema.org/EventCancelled');
  assert.equal(cancelledSchema.potentialAction, undefined);

  const ghostJs = toJSCalendar(ghost).result!;
  const cancelledJs = toJSCalendar(survivorCancelled).result!;
  assert.equal(ghostJs.status, 'confirmed');
  assert.ok(ghostJs.links.registration);
  assert.equal(cancelledJs.status, 'cancelled');
  assert.equal(cancelledJs.links.registration, undefined);

  const ghostIcal = toICalendar(ghost).result!;
  const cancelledIcal = toICalendar(survivorCancelled).result!;
  assert.equal(extractIcalLine(ghostIcal, 'STATUS:'), 'STATUS:CONFIRMED');
  assert.ok(extractIcalDescription(ghostIcal).includes(ghost.registration.url));
  assert.equal(extractIcalLine(cancelledIcal, 'STATUS:'), 'STATUS:CANCELLED');
  assert.equal(extractIcalDescription(cancelledIcal).includes(survivorCancelled.registration.url), false);
});
