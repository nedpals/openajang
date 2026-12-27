import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020Pkg from 'ajv/dist/2020.js';
import { validate, validateForConsumer } from '../dist/index.js';
import { isValidLanguageTag, isValidUrl, parseStamp } from '../dist/parser.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string) => JSON.parse(readFileSync(ROOT + file, 'utf8'));
const Ajv2020 = (Ajv2020Pkg as any).default || Ajv2020Pkg;

const BLANK_TEXT_RE = /^[\p{White_Space}\uFEFF\u001C-\u001F]*$/u;
const hasNonBlankText = (value: unknown): boolean =>
  typeof value === 'string' && value.length > 0 && !BLANK_TEXT_RE.test(value);

function normalizeDiscoveryUrlForTest(rawUrl: string): string {
  const u = new URL(rawUrl);
  u.hash = '';
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) {
    u.port = '';
  }
  if (!u.pathname) u.pathname = '/';
  return u.href;
}

function validateProvenanceExtraRules(v: any): boolean {
  if (v.converted_by !== undefined && !hasNonBlankText(v.converted_by)) return false;
  if (v.note !== undefined && !hasNonBlankText(v.note)) return false;

  const sources: any[] = Array.isArray(v.sources) ? v.sources : [];
  const seenUrls = new Set<string>();
  let primaryCount = 0;
  let hasConflicting = false;

  for (const src of sources) {
    if (!isValidUrl(src.url)) return false;
    const norm = normalizeDiscoveryUrlForTest(src.url);
    if (seenUrls.has(norm)) return false;
    seenUrls.add(norm);
    if (src.role === 'primary') primaryCount++;
    if (src.role === 'conflicting') hasConflicting = true;
    if (src.format !== undefined && !hasNonBlankText(src.format)) return false;
    if (src.upstream_modified_at !== undefined) {
      try {
        parseStamp(src.upstream_modified_at);
      } catch {
        return false;
      }
    }
  }

  if (primaryCount > 1) return false;
  if (v.conflicted_fields !== undefined) {
    if (!hasConflicting) return false;
    if (!v.conflicted_fields.every(hasNonBlankText)) return false;
  }
  return true;
}

interface Fixture { name: string; valid: boolean; value: unknown }
interface Profile {
  key: string;
  dir: string;
  // Rules from PROFILE.md that the schema cannot express.
  extraRules: (value: any) => boolean;
}

const profiles: Profile[] = [
  {
    key: 'org.example:eligibility-v1',
    dir: 'extensions/org.example-eligibility-v1/',
    extraRules: v => v.minimum_age === undefined || v.maximum_age === undefined || v.maximum_age >= v.minimum_age
  },
  {
    key: 'openajang:event-languages-unstable',
    dir: 'extensions/openajang-event-languages-unstable/',
    extraRules: v => [...(v.working ?? []), ...(v.presentations ?? [])].every(isValidLanguageTag)
  },
  {
    key: 'openajang:provenance-unstable',
    dir: 'extensions/openajang-provenance-unstable/',
    extraRules: validateProvenanceExtraRules
  }
];

function profileAccepts(profile: Profile, check: (value: unknown) => boolean, value: unknown): boolean {
  return check(value) && profile.extraRules(value);
}

const baseline = () => read('examples/pycon-davao-2026.openajang.json');

for (const profile of profiles) {
  const check = new Ajv2020({ strict: true }).compile(read(profile.dir + 'schema.json'));
  const fixtures: Fixture[] = read(profile.dir + 'fixtures.json');

  // Profile conformance: does a value meet this profile?
  for (const fixture of fixtures) {
    test(`profile conformance ${profile.key}: ${fixture.name}`, () => {
      assert.equal(profileAccepts(profile, check, fixture.value), fixture.valid);
    });
  }

  test(`profile conformance ${profile.key}: has valid and invalid fixtures`, () => {
    assert.ok(fixtures.some(f => f.valid));
    assert.ok(fixtures.some(f => !f.valid));
  });

  // Core conformance: is the document a valid event? Never depends on the profile.
  test(`core conformance ${profile.key}: stays valid for every fixture value, valid or not`, () => {
    const without = baseline();
    delete without.extensions;
    assert.doesNotThrow(() => validate(without));
    for (const fixture of fixtures) {
      const event = structuredClone(without);
      event.extensions = { [profile.key]: fixture.value };
      assert.doesNotThrow(() => validate(event), fixture.name);
      const consumer = validateForConsumer(event);
      assert.equal(consumer.valid, true, fixture.name);
      assert.deepEqual(consumer.event?.extensions?.[profile.key], fixture.value, fixture.name);
    }
  });
}

// Fallback review: automation can confirm the core text mentions a fact the
// extension also carries. It cannot confirm the text is true or sufficient.
interface FallbackCase {
  name: string;
  example?: string;
  inline?: Record<string, any>;
  claims: Array<{ tag: string; term: string; field: string }>;
  fallbackAdequate: boolean;
  review?: string;
}

test('fallback cases: core text carries what the extension carries', () => {
  const cases: FallbackCase[] = read('extensions/openajang-event-languages-unstable/fallback-cases.json');
  assert.ok(cases.some(c => c.fallbackAdequate));
  assert.ok(cases.some(c => !c.fallbackAdequate));
  for (const c of cases) {
    const doc = c.example ? read(c.example) : { ...baseline(), ...c.inline };
    const stripped = structuredClone(doc);
    delete stripped.extensions;
    assert.doesNotThrow(() => validate(stripped), c.name);
    const declared = new Set<string>(Object.values(doc.extensions?.['openajang:event-languages-unstable'] ?? {}).flat() as string[]);
    const adequate = c.claims.every(claim => declared.has(claim.tag) && String(stripped[claim.field]).includes(claim.term));
    assert.equal(adequate, c.fallbackAdequate, c.name);
    if (!c.fallbackAdequate) assert.ok(c.review, `${c.name} needs a human review note`);
  }
});

interface ProvenanceFallbackCase {
  name: string;
  inline: Record<string, any>;
  claims: Array<{ term: string; field: string }>;
  fallbackAdequate: boolean;
  review?: string;
}

function getFieldByPath(obj: Record<string, any>, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>(
    (acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined),
    obj
  );
}

test('fallback cases (provenance): core publisher and text carry caveats when extension is stripped', () => {
  const cases: ProvenanceFallbackCase[] = read('extensions/openajang-provenance-unstable/fallback-cases.json');
  assert.ok(cases.some(c => c.fallbackAdequate));
  assert.ok(cases.some(c => !c.fallbackAdequate));
  for (const c of cases) {
    const doc = { ...baseline(), ...c.inline };
    assert.doesNotThrow(() => validate(doc), c.name);
    const stripped = structuredClone(doc);
    delete stripped.extensions;
    assert.doesNotThrow(() => validate(stripped), c.name);
    const adequate = c.claims.every(claim => {
      const value = getFieldByPath(stripped, claim.field);
      return typeof value === 'string' && value.toLowerCase().includes(claim.term.toLowerCase());
    });
    assert.equal(adequate, c.fallbackAdequate, c.name);
    if (!c.fallbackAdequate) assert.ok(c.review, `${c.name} needs a human review note`);
  }
});
