import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { eventFilename } from '../src/scripts/filename.ts';
import {
  chosenPublisherFilename,
  publisherBase,
  publisherEventUrl,
  publisherPathMigrationNotice,
} from '../src/scripts/publisher-path.ts';

test('derive event URLs from a normalized filename and a nested site root', () => {
  assert.equal(publisherEventUrl('https://example.org/community/', '2027-build night.openajang.json'), 'https://example.org/community/events/2027-build-night/');
  assert.equal(publisherEventUrl('https://example.org/', 'event.openajang.json'), 'https://example.org/events/event/');
});

test('reject insecure or ambiguous site roots', () => {
  for (const value of ['http://example.org/', 'https://example.org/path', 'https://example.org/?x=1', 'https://user:pass@example.org/', 'https://example.org/#fragment', 'invalid']) {
    assert.equal(publisherBase(value), null, value);
    assert.equal(publisherEventUrl(value, 'event.openajang.json'), null, value);
  }
});

test('committed publication paths survive title, date, venue, status and unchanged rebuild edits', () => {
  const base = 'https://example.org/community/';
  const id = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93';
  const suggested = (event: { title: string; starts_at: string }) =>
    eventFilename(event.title, event.starts_at, id);
  const original = { title: 'Build Night', starts_at: '2026-11-14T18:00:00+08:00' };
  const committed = chosenPublisherFilename({
    inputFilename: suggested(original),
    suggestedFilename: suggested(original),
    customFilename: null,
  });
  const committedUrl = publisherEventUrl(base, committed);
  assert.ok(committedUrl);
  const variants = [
    { ...original, title: 'Build Night Renamed' },
    { ...original, starts_at: '2026-11-21T18:00:00+08:00' },
    { ...original, venue: 'New venue' },
    { ...original, status: 'cancelled' },
    { ...original },
  ];
  for (const variant of variants) {
    const nextSuggestion = suggested(variant);
    // Downloading freezes the chosen name as customFilename, so later event edits keep it.
    const chosen = chosenPublisherFilename({
      inputFilename: committed,
      suggestedFilename: nextSuggestion,
      customFilename: committed,
    });
    assert.equal(chosen, committed);
    assert.equal(publisherEventUrl(base, chosen), committedUrl);
    assert.equal(publisherPathMigrationNotice(committed, chosen), '');
  }
  assert.notEqual(suggested({ ...original, title: 'Build Night Renamed' }), committed);
  assert.notEqual(suggested({ ...original, starts_at: '2026-11-21T18:00:00+08:00' }), committed);
});

test('distinct occurrences with identical or non-Latin titles get distinct stable paths', () => {
  const base = 'https://example.org/community/';
  const firstId = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93';
  const secondId = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c94';
  const id = (eventId: string, title: string, startsAt: string) =>
    eventFilename(title, startsAt, eventId);
  assert.notEqual(id(firstId, 'Build Night', '2026-11-14'), id(secondId, 'Build Night', '2026-11-14'));
  const firstUrl = publisherEventUrl(base, id(firstId, 'Build Night', '2026-11-14'));
  const secondUrl = publisherEventUrl(base, id(secondId, 'Build Night', '2026-11-14'));
  assert.notEqual(firstUrl, secondUrl);
  const tokyo = publisherEventUrl(base, id(firstId, '東京ミートアップ', '2026-11-14'));
  const seoul = publisherEventUrl(base, id(secondId, '서울 모임', '2026-11-14'));
  assert.ok(tokyo && seoul && tokyo !== seoul);
  assert.match(tokyo, /\/events\/2026-11-14-[0-9a-f-]{36}\/$/);
  assert.match(seoul, /\/events\/2026-11-14-[0-9a-f-]{36}\/$/);
  assert.notEqual(id(firstId, '東京ミートアップ', '2026-11-14'), id(firstId, '東京ミートアップ', '2026-11-15'));
});

test('exact event identity strings stay distinct in suggested paths', () => {
  const base = 'https://example.org/community/';
  const lower = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93';
  const upper = lower.toUpperCase();
  const upperHex = `urn:uuid:${lower.slice('urn:uuid:'.length).toUpperCase()}`;
  const names = [lower, upper, upperHex].map((identity) =>
    eventFilename('Build Night', '2026-11-14', identity),
  );
  assert.equal(new Set(names).size, 3);
  assert.equal(new Set(names.map((name) => publisherEventUrl(base, name))).size, 3);
  assert.notEqual(
    eventFilename('Build Night', '2026-11-14', 'https://example.org/events/build-night'),
    eventFilename('Build Night', '2026-11-14', 'https://example.org/events/Build-Night'),
  );
});

test('imported and manual paths are honored and migrations are explicit with guidance', () => {
  const id = 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93';
  const suggestion = eventFilename('Build Night', '2026-11-14', id);
  const committed = chosenPublisherFilename({
    inputFilename: suggestion,
    suggestedFilename: suggestion,
    customFilename: null,
  });
  const imported = '2025-imported-event.openajang.json';
  assert.equal(
    chosenPublisherFilename({
      inputFilename: imported,
      suggestedFilename: suggestion,
      customFilename: imported,
    }),
    imported,
  );
  assert.equal(
    chosenPublisherFilename({
      inputFilename: 'Original Event.json',
      suggestedFilename: suggestion,
      customFilename: 'Original Event.json',
      preserveFilename: true,
    }),
    'Original Event.json',
  );
  const migrated = chosenPublisherFilename({
    inputFilename: '2027-community-night',
    suggestedFilename: suggestion,
    customFilename: '2027-community-night',
  });
  assert.equal(migrated, '2027-community-night.openajang.json');
  assert.notEqual(migrated, committed);
  assert.equal(publisherPathMigrationNotice(null, migrated), '');
  assert.equal(publisherPathMigrationNotice(committed, committed), '');
  const notice = publisherPathMigrationNotice(committed, migrated);
  assert.match(notice, new RegExp(committed.replaceAll('.', '\\.')));
  assert.match(notice, /2027-community-night\.openajang\.json/);
  assert.match(notice, /event id stays the same/i);
  assert.match(notice, /redirects/i);
  assert.match(notice, /discovery links/i);
  assert.match(notice, /old document and page URLs/i);
});
