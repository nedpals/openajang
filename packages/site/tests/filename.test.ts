import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { eventFilename, normalizeFilename, slugify, stableIdSuffix } from '../src/scripts/filename.ts';

test('filename starts with the start date so files sort chronologically', () => {
  assert.equal(eventFilename('Community Build Night', '2026-11-21T18:00:00+08:00'), '2026-11-21-community-build-night.openajang.json');
  assert.equal(eventFilename('Meetup', '2026-12-05'), '2026-12-05-meetup.openajang.json');
  const names = [eventFilename('B', '2027-01-02'), eventFilename('A', '2026-12-31'), eventFilename('C', '2026-02-01')];
  assert.deepEqual([...names].sort().map((n) => n.slice(0, 10)), ['2026-02-01', '2026-12-31', '2027-01-02']);
});

test('missing title or date degrade without leaving stray separators', () => {
  assert.equal(eventFilename('', ''), 'event.openajang.json');
  assert.equal(eventFilename('Talk', ''), 'talk.openajang.json');
  assert.equal(eventFilename('', '2026-12-05T10:00:00Z'), '2026-12-05.openajang.json');
  assert.equal(eventFilename(undefined, undefined), 'event.openajang.json');
  assert.equal(eventFilename('Talk', 'tomorrow'), 'talk.openajang.json');
});

test('slugify drops accents and symbols and caps the length at a word boundary', () => {
  assert.equal(slugify('Café & Código: 2026!'), 'cafe-codigo-2026');
  assert.equal(slugify('  --Hello__World--  '), 'hello-world');
  assert.equal(slugify('日本語'), '');
  assert.equal(eventFilename('日本語', '2026-12-05'), '2026-12-05.openajang.json');
  const long = slugify('word '.repeat(30));
  assert.ok(long.length <= 60 && !long.endsWith('-') && long.startsWith('word-word'));
});

test('typed names are sanitized, keep one suffix, and fall back when empty', () => {
  const fallback = '2026-12-05-meetup.openajang.json';
  assert.equal(normalizeFilename('Spring Jam', fallback), 'spring-jam.openajang.json');
  assert.equal(normalizeFilename('spring-jam.openajang.json', fallback), 'spring-jam.openajang.json');
  assert.equal(normalizeFilename('spring-jam.json', fallback), 'spring-jam.openajang.json');
  assert.equal(normalizeFilename('../etc/passwd', fallback), 'etc-passwd.openajang.json');
  assert.equal(normalizeFilename('v1.2 launch', fallback), 'v1-2-launch.openajang.json');
  assert.equal(normalizeFilename('  ', fallback), fallback);
  assert.equal(normalizeFilename('???', fallback), fallback);
});

test('suggested names use canonical UUID tokens and hashed exact identities', () => {
  const first = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93';
  const second = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c94';
  const buildNight = eventFilename('Build Night', '2026-11-14T18:00:00+08:00', first);
  assert.equal(buildNight, '2026-11-14-build-night-3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93.openajang.json');
  assert.equal(buildNight, eventFilename('Build Night', '2026-11-14', first));
  assert.equal(stableIdSuffix(first), '3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93');
  assert.notEqual(buildNight, eventFilename('Build Night', '2026-11-14', second));

  const uppercase = first.toUpperCase();
  const uppercaseHex = `urn:uuid:${first.slice('urn:uuid:'.length).toUpperCase()}`;
  for (const variant of [uppercase, uppercaseHex, first.slice('urn:uuid:'.length), ` ${first}`]) {
    assert.match(stableIdSuffix(variant), /^[0-9a-f]{16}$/);
    assert.notEqual(stableIdSuffix(variant), stableIdSuffix(first));
  }
  assert.notEqual(stableIdSuffix(uppercase), stableIdSuffix(first.toUpperCase().replace('URN:UUID:', 'urn:uuid:')));

  const tokyo = eventFilename('東京ミートアップ', '2026-11-14', first);
  const seoul = eventFilename('서울 모임', '2026-11-14', second);
  assert.equal(tokyo, '2026-11-14-3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93.openajang.json');
  assert.equal(seoul, '2026-11-14-3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c94.openajang.json');
  assert.notEqual(tokyo, seoul);
  assert.notEqual(tokyo, eventFilename('東京ミートアップ', '2026-11-14', second));

  const urlIdentity = 'https://example.org/events/build-night';
  assert.match(stableIdSuffix(urlIdentity), /^[0-9a-f]{16}$/);
  assert.equal(stableIdSuffix(urlIdentity), stableIdSuffix(urlIdentity));
  assert.notEqual(stableIdSuffix(urlIdentity), stableIdSuffix(urlIdentity.toUpperCase()));
  assert.notEqual(stableIdSuffix(urlIdentity), stableIdSuffix(`${urlIdentity}-2027`));
  assert.equal(stableIdSuffix(''), '');
  assert.equal(stableIdSuffix(undefined), '');
});

test('normalizing a suggested path keeps its full identity token', () => {
  const identity = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93';
  const suggested = eventFilename('Community Build Night With A Long Descriptive Title', '2026-11-14', identity);
  assert.equal(normalizeFilename(suggested, 'fallback.openajang.json'), suggested);
});
