import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { decodeDraft, encodeDraft } from '../src/scripts/draft.ts';
const names = ['title'];
function state() { return { original: { title: 'x' }, identity: 'id', edited: [], removedLocations: [], tickets: [], ticketsEdited: false, values: { title: 'x' }, dates: { start: {date:'',time:'',offset:'',dirty:false}, end: {date:'',time:'',offset:'',dirty:false} } }; }
test('large draft round trips and rejects oversized output', () => {
  const s = state(); s.original.title = 'a'.repeat(601180); s.values.title = s.original.title;
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
  s.original.title = 'a'.repeat(5 * 1024 * 1024);
  assert.throws(() => encodeDraft(s, names), /limit/);
});
test('malformed history is rejected and special keys survive as data', () => {
  const s = state(); s.original = { ...s.original, ...JSON.parse('{"constructor":{"prototype":{"polluted":true}},"__proto__":{"x":1},"nested":{"prototype":42}}') }; 
  const restored = decodeDraft(JSON.parse(encodeDraft(s, names)), names);
  assert.deepEqual(restored.original, s.original); assert.equal(({} as any).polluted, undefined);
  (s.original as any).previous_starts_at = {};
  assert.throws(() => encodeDraft(s, names), /Invalid/);
});
test('draft preserves incomplete temporal controls and rejects malformed state', () => {
  const s: any = state();
  s.history = [{value:'2027-11-07', date:'2027-11-07', time:'01:30', offset:'', dirty:true}];
  s.dates['registration-opens'] = {date:'2027-01-01', time:'', offset:'', dirty:true};
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
  s.history[0].dirty = 'yes';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
});
test('draft preserves publishing choices and remains compatible with older drafts', () => {
  const s: any = state();
  s.publishing = { base: 'https://example.org/events/', filename: 'Original Event.json', customFilename: 'Original Event.json', auto: false, lastUrl: '', preserveFilename: true, pendingFilename: null };
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
  s.publishing.filename = '../unsafe.json';
  s.publishing.customFilename = '../unsafe.json';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
  s.publishing.filename = 'Original Event.json';
  s.publishing.customFilename = 'Original Event.json';
  s.publishing.auto = 'yes';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
  delete s.publishing;
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
});
test('draft preserves committed publication paths and validates them', () => {
  const s: any = state();
  const committedFilename = '2026-11-14-build-night-3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93.openajang.json';
  s.publishing = {
    base: 'https://example.org/community/',
    filename: committedFilename,
    customFilename: committedFilename,
    committedFilename,
    auto: true,
    lastUrl: 'https://example.org/community/events/2026-11-14-build-night-3f6b2c1e-8d4a-4f7b-9c2e-5a1d7e0b4c93/',
    preserveFilename: false,
    pendingFilename: null,
  };
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
  s.publishing.committedFilename = '../unsafe.json';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
  s.publishing.committedFilename = '';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
  s.publishing.committedFilename = null;
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
});
test('draft preserves optional co-organizers and schema toggle while staying backward compatible', () => {
  const s: any = state();
  s.coOrganizers = [{ name: 'Partner Org', url: 'https://partner.example.org/' }];
  s.coOrganizersEdited = true;
  s.includeSchema = false;
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
  s.coOrganizersEdited = 'yes';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
  s.coOrganizersEdited = true;
  s.includeSchema = 'no';
  assert.throws(() => encodeDraft(s, names), /Invalid/);
  delete s.coOrganizers;
  delete s.coOrganizersEdited;
  delete s.includeSchema;
  assert.deepEqual(decodeDraft(JSON.parse(encodeDraft(s, names)), names), s);
});
