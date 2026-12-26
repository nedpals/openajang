import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { eventId } from '@openajang/core';
import {
  addCoOrganizer,
  addHistory,
  addTicket,
  BUILDER_FIELD_NAMES,
  clearLocationDetails,
  commitCustomFilename,
  createInitialState,
  deriveBuilderView,
  DRAFT_LIMIT,
  EVENT_FILE_LIMIT,
  exportJson,
  exportZip,
  importJsonText,
  loadAutosave,
  removeCoOrganizer,
  removeHistory,
  removeTicket,
  resolvePendingFilename,
  restoreStateSnapshot,
  saveAutosave,
  serializeDraft,
  setCustomFilename,
  setIncludeSchema,
  setPublisherBase,
  setPublishingMode,
  updateCoOrganizer,
  updateDate,
  updateField,
  updateHistory,
  updateTicket,
  updateTimeZone,
  useSuggestedPublisherUrl,
  ZIP_FILENAME,
} from '../src/lib/builder-session.ts';
import {
  AUTOSAVE_STORAGE_KEY,
  InMemoryDraftStore,
  LocalStorageDraftStore,
} from '../src/lib/draft-store.ts';
import { encodeDraft } from '../src/scripts/draft.ts';

function buildValidState(options: { site?: string; id?: string } = {}) {
  let state = createInitialState({
    id: options.id ?? 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93',
    now: '2026-10-01T12:00:00.000Z',
    site: options.site,
  });
  state = updateField(state, 'title', 'Build Night');
  state = updateField(state, 'organizer.name', 'OpenAjang Community');
  if (!options.site) {
    state = updateField(state, 'url', 'https://community.example.org/events/build-night/');
  }
  state = updateTimeZone(state, 'Asia/Manila');
  state = updateDate(state, 'start', { date: '2026-11-14', time: '18:00' });
  state = updateField(state, 'location.physical.name', 'Community Hall');
  return state;
}

test('BUILDER_FIELD_NAMES matches every form field in the EventBuilder island', () => {
  const dir = 'packages/site/src/components/tools/builder';
  const uiOnlyFields = new Set(['publishing_mode_choice']);
  const found = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.tsx'))) {
    const source = readFileSync(`${dir}/${file}`, 'utf8');
    for (const match of source.matchAll(/\b(?:name|hiddenName)="([^"]+)"/g)) {
      if (!uiOnlyFields.has(match[1])) {
        found.add(match[1]);
      }
    }
  }
  assert.deepEqual([...found].sort(), [...BUILDER_FIELD_NAMES].sort());
});

test('fresh state supports site and organizer options and reports missingRequired cleanly', () => {
  const fresh = createInitialState({
    organizer: 'Civic Lab ' + 'x'.repeat(220),
    id: 'urn:uuid:11111111-1111-4111-8111-111111111111',
    now: '2026-10-01T00:00:00.000Z',
  });
  const view = deriveBuilderView(fresh);
  assert.equal(fresh.publishingMode, 'existing-page');
  assert.equal(view.event.organizer.name.length, 200);
  assert.equal(view.canExport, false);
  assert.equal(view.isDirty, false);
  assert.deepEqual(
    view.validation.missingRequired.map((item) => item.path),
    ['title', 'starts_at', 'url', 'location.physical.name'],
  );

  let virtualState = updateField(fresh, 'location.type', 'virtual');
  assert.ok(
    deriveBuilderView(virtualState).validation.missingRequired.some(
      (item) => item.path === 'location.virtual.url',
    ),
  );
  virtualState = updateField(
    virtualState,
    'location.virtual.instructions',
    'Link is emailed after RSVP.',
  );
  assert.equal(
    deriveBuilderView(virtualState).validation.missingRequired.some(
      (item) => item.path === 'location.virtual.url',
    ),
    false,
  );

  let tbaState = updateField(fresh, 'location.physical.status', 'to_be_announced');
  assert.equal(
    deriveBuilderView(tbaState).validation.missingRequired.some(
      (item) => item.path === 'location.physical.name',
    ),
    false,
  );

  const rescheduled = updateField(fresh, 'status', 'rescheduled');
  assert.ok(
    deriveBuilderView(rescheduled).validation.missingRequired.some(
      (item) => item.path === 'previous_starts_at',
    ),
  );

  const withSite = createInitialState({
    site: 'https://community.example.org/',
    organizer: 'Civic Lab',
    id: 'urn:uuid:22222222-2222-4222-8222-222222222222',
  });
  const siteView = deriveBuilderView(withSite);
  assert.equal(withSite.publishingMode, 'zip-kit');
  assert.equal(siteView.publisherBaseValid, true);
  assert.equal(siteView.derivedPageUrl, siteView.event.url);
  assert.match(siteView.event.url, /^https:\/\/community\.example\.org\/events\/event-/);
});

test('unknown/unexposed JSON fields survive import, edit, and export', () => {
  const fixture = JSON.parse(
    readFileSync('examples/publisher/build-night-2026-11.openajang.json', 'utf8'),
  );
  fixture.extensions = { 'org.example:custom': { seat_map: 'north-wing', count: 42 } };
  fixture.location.physical.geo = { latitude: 14.5995, longitude: 120.9842 };

  const imported = importJsonText(JSON.stringify(fixture), 'build-night-2026-11.openajang.json');
  assert.equal(imported.ok, true, imported.ok ? undefined : imported.error);
  if (!imported.ok) return;

  let state = updateField(imported.state, 'title', 'Build Night Updated');
  state = setIncludeSchema(state, false);
  const view = deriveBuilderView(state);
  assert.equal(view.event.title, 'Build Night Updated');
  assert.equal('$schema' in view.event, false);
  assert.deepEqual(view.event.publisher, fixture.publisher);
  assert.deepEqual(view.event.extensions, fixture.extensions);
  assert.deepEqual(view.event.location.physical.geo, fixture.location.physical.geo);

  const exported = exportJson(state, new Date('2026-11-01T00:00:00.000Z'));
  assert.equal(exported.ok, true);
  if (!exported.ok) return;
  assert.deepEqual(exported.event.publisher, fixture.publisher);
  assert.deepEqual(exported.event.extensions, fixture.extensions);
  assert.deepEqual(exported.event.location.physical.geo, fixture.location.physical.geo);
});

test('identity is preserved when URL changes on an imported event without explicit id', () => {
  const fixture = JSON.parse(
    readFileSync('examples/publisher/build-night-2026-11.openajang.json', 'utf8'),
  );
  delete fixture.id;
  const originalIdentity = eventId(fixture);
  const imported = importJsonText(JSON.stringify(fixture), 'build-night.openajang.json');
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const updated = updateField(
    imported.state,
    'url',
    'https://community.example.org/events/build-night-moved/',
  );
  const view = deriveBuilderView(updated);
  assert.equal(view.event.id, originalIdentity);
});

test('publishing mode switching and publisherBase derive URL without clobbering manual URLs', () => {
  let state = createInitialState({
    id: 'urn:uuid:3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93',
    now: '2026-10-01T12:00:00.000Z',
  });
  state = setPublisherBase(state, 'https://example.org/community/');
  // In existing-page mode, setting publisherBase does not overwrite url.
  assert.equal(deriveBuilderView(state).event.url, '');
  assert.equal(deriveBuilderView(state).publisherBaseValid, true);
  assert.ok(deriveBuilderView(state).derivedPageUrl);

  // Switching to zip-kit when url is blank auto-derives the page URL.
  state = setPublishingMode(state, 'zip-kit');
  const firstUrl = deriveBuilderView(state).event.url;
  assert.match(firstUrl, /^https:\/\/example\.org\/community\/events\//);

  // Title change updates derived URL while auto-following in zip-kit mode.
  state = updateField(state, 'title', 'Spring Summit');
  const secondUrl = deriveBuilderView(state).event.url;
  assert.notEqual(secondUrl, firstUrl);
  assert.match(secondUrl, /spring-summit/);

  // Invalid publisherBase clears previously auto-derived URL.
  const invalidBase = setPublisherBase(state, 'http://example.org/no-https');
  assert.equal(deriveBuilderView(invalidBase).publisherBaseValid, false);
  assert.equal(invalidBase.values.url, '');
  assert.equal(deriveBuilderView(invalidBase).event.url, undefined);

  // Manual URL edit stops auto-following, and switching modes preserves manual URL.
  const manual = updateField(state, 'url', 'https://custom.example.org/my-event/');
  assert.equal(manual.autoPublisherUrl, false);
  const afterTitle = updateField(manual, 'title', 'Another Title');
  assert.equal(deriveBuilderView(afterTitle).event.url, 'https://custom.example.org/my-event/');

  const reZip = setPublishingMode(setPublishingMode(afterTitle, 'existing-page'), 'zip-kit');
  assert.equal(deriveBuilderView(reZip).event.url, 'https://custom.example.org/my-event/');

  // Explicitly adopting the suggested publisher URL switches back to auto-following.
  const adopted = useSuggestedPublisherUrl(reZip);
  assert.equal(adopted.autoPublisherUrl, true);
  assert.equal(deriveBuilderView(adopted).event.url, deriveBuilderView(adopted).derivedPageUrl);
});

test('temporal resolution normalizes HH:MM to HH:MM:00, handles DST fold/gap, and keeps untouched imports', () => {
  let state = createInitialState({
    id: 'urn:uuid:4f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93',
  });
  state = updateTimeZone(state, 'Asia/Manila');
  state = updateDate(state, 'start', { date: '2026-11-14', time: '18:00' });
  assert.equal(deriveBuilderView(state).event.starts_at, '2026-11-14T18:00:00+08:00');
  assert.equal(deriveBuilderView(state).validation.dateErrors.starts_at, undefined);

  // DST gap rejected cleanly.
  let ny = updateTimeZone(state, 'America/New_York');
  ny = updateDate(ny, 'start', { date: '2027-03-14', time: '02:30' });
  const gapView = deriveBuilderView(ny);
  assert.equal(gapView.validation.dateErrors.starts_at?.control, 'time');
  assert.equal(gapView.validation.valid, false);

  // DST fold exposes both offsets and resolves when chosen.
  ny = updateDate(ny, 'start', { date: '2027-11-07', time: '01:30' });
  const foldView = deriveBuilderView(ny);
  assert.equal(foldView.validation.dateErrors.starts_at?.control, 'offset');
  assert.deepEqual(
    foldView.validation.offsetChoices.starts_at.map((choice) => choice.offset).sort(),
    ['-04:00', '-05:00'],
  );
  ny = updateDate(ny, 'start', { offset: '-05:00' });
  const resolvedFold = deriveBuilderView(ny);
  assert.equal(resolvedFold.event.starts_at, '2027-11-07T01:30:00-05:00');
  assert.equal(resolvedFold.validation.dateErrors.starts_at, undefined);

  // Untouched imported timestamps with seconds stay unchanged even when time zone changes.
  const fixture = JSON.parse(
    readFileSync('examples/publisher/build-night-2026-11.openajang.json', 'utf8'),
  );
  fixture.starts_at = '2026-11-14T18:00:45+08:00';
  const imported = importJsonText(JSON.stringify(fixture), 'seconds.openajang.json');
  assert.equal(imported.ok, true);
  if (!imported.ok) return;
  const changedZone = updateTimeZone(imported.state, 'UTC');
  const view = deriveBuilderView(changedZone);
  assert.equal(view.event.starts_at, '2026-11-14T18:00:45+08:00');
  assert.match(view.validation.dateHelp.starts_at, /Imported value: 2026-11-14T18:00:45\+08:00/);
});

test('dynamic lists (co-organizers, tickets, history) and restoreStateSnapshot undo work cleanly', () => {
  let state = buildValidState();
  const beforeCoOrg = state;
  state = addCoOrganizer(state);
  state = updateCoOrganizer(state, 0, 'name', 'Partner Group');
  state = updateCoOrganizer(state, 0, 'email', 'hello@partner.example.org');
  assert.deepEqual(deriveBuilderView(state).event.co_organizers, [
    { name: 'Partner Group', email: 'hello@partner.example.org' },
  ]);
  state = restoreStateSnapshot(state, beforeCoOrg);
  assert.equal(deriveBuilderView(state).event.co_organizers, undefined);

  state = addCoOrganizer(state);
  state = removeCoOrganizer(state, 0);
  assert.equal(deriveBuilderView(state).event.co_organizers, undefined);

  state = addTicket(state);
  state = updateTicket(state, 0, 'name', 'Early Bird');
  state = updateTicket(state, 0, 'price.amount', '10.00');
  state = updateTicket(state, 0, 'price.currency', 'USD');
  state = updateTicket(state, 0, 'availability', 'available');
  assert.equal(deriveBuilderView(state).event.tickets[0].name, 'Early Bird');
  assert.deepEqual(deriveBuilderView(state).event.tickets[0].price, {
    amount: '10.00',
    currency: 'USD',
  });
  const withTicket = state;
  state = removeTicket(state, 0);
  assert.equal(deriveBuilderView(state).event.tickets, undefined);
  state = restoreStateSnapshot(state, withTicket);
  assert.equal(deriveBuilderView(state).event.tickets.length, 1);

  // Rescheduled history supports adding the imported start timestamp intact.
  const exported = exportJson(state, new Date('2026-10-02T00:00:00.000Z'));
  assert.equal(exported.ok, true);
  if (!exported.ok) return;
  let rescheduled = updateField(exported.nextState, 'status', 'rescheduled');
  rescheduled = updateDate(rescheduled, 'start', { date: '2026-11-21', time: '18:00' });
  assert.equal(deriveBuilderView(rescheduled).canAddImportedStartToHistory, true);
  rescheduled = addHistory(rescheduled, rescheduled.original.starts_at);
  assert.equal(deriveBuilderView(rescheduled).canAddImportedStartToHistory, false);
  assert.deepEqual(deriveBuilderView(rescheduled).event.previous_starts_at, [
    '2026-11-14T18:00:00+08:00',
  ]);
  rescheduled = updateHistory(rescheduled, 0, { date: '2026-11-10', time: '19:30' });
  assert.deepEqual(deriveBuilderView(rescheduled).event.previous_starts_at, [
    '2026-11-10T19:30:00+08:00',
  ]);
  rescheduled = removeHistory(rescheduled, 0);
  assert.equal(deriveBuilderView(rescheduled).event.previous_starts_at, undefined);
});

test('location switching keeps details until explicit clearLocationDetails', () => {
  const fixture = JSON.parse(
    readFileSync('examples/publisher/build-night-2026-11.openajang.json', 'utf8'),
  );
  fixture.location.physical.geo = { latitude: 14.5995, longitude: 120.9842 };
  const imported = importJsonText(JSON.stringify(fixture), 'venue.openajang.json');
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  let state = updateField(imported.state, 'location.type', 'virtual');
  state = updateField(state, 'location.virtual.url', 'https://meet.example.org/build-night');
  // Validator flags retained physical details until cleared.
  assert.equal(deriveBuilderView(state).validation.valid, false);
  assert.ok(
    deriveBuilderView(state).validation.errors.some((error) => error.code === 'remove-location'),
  );

  state = clearLocationDetails(state, 'physical');
  const clearedView = deriveBuilderView(state);
  assert.equal(clearedView.event.location.physical, undefined);
  assert.equal(clearedView.event.location.virtual.url, 'https://meet.example.org/build-night');
  assert.equal(clearedView.validation.valid, true);
});

test('filename normalization choice, commitCustomFilename, and migration notice work properly', () => {
  const fixture = JSON.parse(
    readFileSync('examples/publisher/build-night-2026-11.openajang.json', 'utf8'),
  );
  const imported = importJsonText(JSON.stringify(fixture), 'Original Event.json');
  assert.equal(imported.ok, true);
  if (!imported.ok) return;

  const pendingView = deriveBuilderView(imported.state);
  assert.ok(pendingView.pendingFilenameProposal);
  assert.equal(pendingView.pendingFilenameProposal.original, 'Original Event.json');
  assert.equal(pendingView.pendingFilenameProposal.proposed, 'original-event.openajang.json');
  assert.equal(pendingView.pendingFilenameProposal.canKeepOriginal, true);
  assert.equal(pendingView.canExport, false);
  assert.equal(exportJson(imported.state).ok, false);

  const kept = resolvePendingFilename(imported.state, 'keep');
  assert.equal(deriveBuilderView(kept).filename, 'Original Event.json');
  assert.equal(deriveBuilderView(kept).pendingFilenameProposal, null);
  assert.equal(deriveBuilderView(kept).canExport, true);

  const normalized = resolvePendingFilename(imported.state, 'normalize');
  assert.equal(deriveBuilderView(normalized).filename, 'original-event.openajang.json');
  assert.match(deriveBuilderView(normalized).filenameMigrationNotice, /Original Event\.json/);

  let manual = setCustomFilename(normalized, 'Custom Name 2027');
  manual = commitCustomFilename(manual);
  assert.equal(deriveBuilderView(manual).filename, 'custom-name-2027.openajang.json');
  assert.match(deriveBuilderView(manual).filenameMigrationNotice, /custom-name-2027\.openajang\.json/);

  // Unsafe filenames cannot be kept.
  const unsafe = { ...imported.state, pendingFilename: '../evil.json' };
  const unsafeView = deriveBuilderView(unsafe);
  assert.equal(unsafeView.pendingFilenameProposal?.canKeepOriginal, false);
  assert.equal(resolvePendingFilename(unsafe, 'keep').pendingFilename, '../evil.json');
});

test('exportJson bumps updated_at only on change and exportZip emits index.html, JSON, and README', () => {
  const initial = buildValidState();
  const firstExport = exportJson(initial, new Date('2026-10-05T10:00:00.000Z'));
  assert.equal(firstExport.ok, true);
  if (!firstExport.ok) return;
  assert.equal(firstExport.event.updated_at, '2026-10-05T10:00:00.000Z');
  assert.equal(deriveBuilderView(firstExport.nextState).isDirty, false);

  // Re-exporting unchanged revision keeps the exact same updated_at timestamp.
  const secondExport = exportJson(firstExport.nextState, new Date('2026-10-09T10:00:00.000Z'));
  assert.equal(secondExport.ok, true);
  if (!secondExport.ok) return;
  assert.equal(secondExport.event.updated_at, '2026-10-05T10:00:00.000Z');

  // Exporting a real change bumps updated_at and produces a complete ZIP kit.
  const edited = updateField(secondExport.nextState, 'summary', 'Monthly open event meetup.');
  const zipResult = exportZip(edited, new Date('2026-10-10T10:00:00.000Z'));
  assert.equal(zipResult.ok, true);
  if (!zipResult.ok) return;
  assert.equal(zipResult.zipFilename, ZIP_FILENAME);
  assert.equal(zipResult.event.updated_at, '2026-10-10T10:00:00.000Z');
  assert.equal(deriveBuilderView(zipResult.nextState).isDirty, false);

  const files = unzipSync(zipResult.zipBytes);
  assert.deepEqual(Object.keys(files).sort(), ['README.txt', 'index.html', zipResult.eventFilename].sort());
  const indexHtml = strFromU8(files['index.html']);
  assert.match(indexHtml, /<meta property="og:title" content="Build Night">/);
  assert.match(indexHtml, new RegExp(`<link rel="alternate" type="application/vnd\\.openajang\\+json" href="\\./${zipResult.eventFilename.replaceAll('.', '\\.')}">`));
  assert.match(indexHtml, /<script type="application\/ld\+json">/);
  assert.match(indexHtml, /<h1>Build Night<\/h1>/);
  const readme = strFromU8(files['README.txt']);
  assert.match(readme, new RegExp(zipResult.eventFilename.replaceAll('.', '\\.')));
  assert.match(readme, /Open Graph/);
});

test('importJsonText enforces 1 MiB event limit and 4 MiB draft limit', () => {
  const oversizedEvent = JSON.stringify({ title: 'a'.repeat(EVENT_FILE_LIMIT + 10) });
  const eventRes = importJsonText(oversizedEvent, 'big.openajang.json');
  assert.equal(eventRes.ok, false);
  if (!eventRes.ok) assert.match(eventRes.error, /1 MiB/);

  const oversizedDraft = ' '.repeat(DRAFT_LIMIT + 1);
  const draftRes = importJsonText(oversizedDraft, 'big.openajang-draft.json');
  assert.equal(draftRes.ok, false);
  if (!draftRes.ok) assert.match(draftRes.error, /4 MiB/);

  const invalidRes = importJsonText('{"title":"No required fields"}', 'bad.openajang.json');
  assert.equal(invalidRes.ok, false);
  if (!invalidRes.ok) assert.match(invalidRes.error, /not a valid OpenAjang event/);
});

test('DraftStore adapters and backward-compatible v1 draft autosave round-trip', () => {
  const mem = new InMemoryDraftStore();
  let state = buildValidState({ site: 'https://community.example.org/' });
  state = addCoOrganizer(state);
  state = updateCoOrganizer(state, 0, 'name', 'Co-Host');
  assert.equal(saveAutosave(mem, state), true);

  const loaded = loadAutosave(mem);
  assert.ok(loaded);
  assert.equal(loaded.publishingMode, 'zip-kit');
  assert.equal(loaded.publisherBase, 'https://community.example.org/');
  assert.equal(deriveBuilderView(loaded).event.title, 'Build Night');
  assert.deepEqual(deriveBuilderView(loaded).event.co_organizers, [{ name: 'Co-Host' }]);
  assert.equal(deriveBuilderView(loaded).event.starts_at, '2026-11-14T18:00:00+08:00');
  assert.equal(deriveBuilderView(loaded).isDirty, false);

  // Corrupt payload recovers safely to null.
  mem.save('{not-valid-json');
  assert.equal(loadAutosave(mem), null);

  // Import a minimal legacy v1 draft without publishingMode, publishing, coOrganizers, or includeSchema.
  const payload = JSON.parse(serializeDraft(state)).state;
  delete payload.publishingMode;
  delete payload.publishing;
  delete payload.coOrganizers;
  delete payload.coOrganizersEdited;
  delete payload.includeSchema;
  delete payload.history;
  const legacyText = encodeDraft(payload, [...BUILDER_FIELD_NAMES]);
  const legacyImport = importJsonText(legacyText, 'legacy.openajang-draft.json');
  assert.equal(legacyImport.ok, true);
  if (!legacyImport.ok) return;
  assert.equal(legacyImport.kind, 'draft');
  assert.equal(legacyImport.state.publishingMode, 'existing-page');
  assert.equal(deriveBuilderView(legacyImport.state).event.title, 'Build Night');

  // LocalStorageDraftStore tolerates working, quota-failing, and missing SSR storage.
  const backing = new Map<string, string>();
  const workingStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backing.set(k, v);
    },
    removeItem: (k: string) => {
      backing.delete(k);
    },
  } as Storage;
  const ls = new LocalStorageDraftStore(AUTOSAVE_STORAGE_KEY, () => workingStorage);
  assert.equal(saveAutosave(ls, state), true);
  assert.ok(backing.has(AUTOSAVE_STORAGE_KEY));
  assert.ok(loadAutosave(ls));
  ls.clear();
  assert.equal(ls.load(), null);

  const throwingStore = new LocalStorageDraftStore(AUTOSAVE_STORAGE_KEY, () => {
    throw new Error('QuotaExceededError');
  });
  assert.equal(throwingStore.load(), null);
  assert.doesNotThrow(() => throwingStore.save('payload'));
  assert.doesNotThrow(() => throwingStore.clear());

  const ssrStore = new LocalStorageDraftStore(AUTOSAVE_STORAGE_KEY, () => undefined);
  assert.equal(ssrStore.load(), null);
  assert.doesNotThrow(() => ssrStore.save('payload'));
  assert.doesNotThrow(() => ssrStore.clear());
});
