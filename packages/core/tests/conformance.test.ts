import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OpenAjangValidationError,
  classifyEventTiming,
  classifyPricing,
  compareEventRevisions,
  eventActionPolicy,
  parseEvent,
  parseJsonStrict,
  validate,
  validateForConsumer,
  validateSafe
} from '../dist/index.js';
import {
  registrationAction,
  toICalendar,
  toJSCalendar,
  toSchemaOrg
} from '../dist/adapters.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const readJson = (rel: string) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));

function applyPatch(base: any, changes?: Record<string, any>, omit?: string[]): any {
  const obj = structuredClone(base);
  if (omit) {
    for (const dotted of omit) {
      const parts = dotted.split('.');
      let cur = obj;
      for (const key of parts.slice(0, -1)) {
        if (cur == null || typeof cur !== 'object') break;
        cur = cur[key];
      }
      if (cur != null && typeof cur === 'object') {
        delete cur[parts.at(-1)!];
      }
    }
  }
  if (changes) {
    for (const [dotted, value] of Object.entries(changes)) {
      const parts = dotted.split('.');
      let cur = obj;
      for (const key of parts.slice(0, -1)) cur = cur[key];
      cur[parts.at(-1)!] = structuredClone(value);
    }
  }
  return obj;
}

function getPointer(root: any, pointer: string): { found: boolean; value: any } {
  if (pointer === '') return { found: true, value: root };
  const parts = pointer.slice(1).split('/').map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = root;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return { found: false, value: undefined };
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return { found: false, value: undefined };
      cur = cur[idx];
    } else if (Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: cur };
}

function assertCodePaths(
  actual: Array<{ code: string; path: string }>,
  expected: Array<{ code: string; path: string }>,
  match: string = 'exact'
) {
  const actualPairs = actual.map(x => `${x.code} ${x.path}`).sort();
  const expectedPairs = expected.map(x => `${x.code} ${x.path}`).sort();
  if (match === 'exact') {
    assert.deepEqual(actualPairs, expectedPairs);
  } else {
    for (const pair of expectedPairs) {
      assert.ok(actualPairs.includes(pair), `Expected "${pair}" in [${actualPairs.join(', ')}]`);
    }
  }
}

// 1. cases.json
const cases = readJson('tests/conformance/cases.json');
const baseline = readJson('examples/pycon-davao-2026.openajang.json');
for (const fixture of cases) {
  test(`conformance: ${fixture.name}`, () => {
    let accepted = false;
    try {
      const event = fixture.raw === undefined ? applyPatch(baseline, fixture.changes) : parseJsonStrict(fixture.raw);
      if (fixture.raw !== undefined && fixture.changes) {
        for (const [dotted, value] of Object.entries(fixture.changes)) {
          const parts = dotted.split('.');
          let obj: any = event;
          for (const key of parts.slice(0, -1)) obj = obj[key];
          obj[parts.at(-1)!] = value;
        }
      }
      validate(event);
      accepted = true;
    } catch (error) {
      if (!(error instanceof OpenAjangValidationError)) throw error;
    }
    assert.equal(accepted, fixture.valid);
  });
}

// 2. diagnostics.json
const diagnosticsSuite = readJson('tests/conformance/diagnostics.json');
for (const c of diagnosticsSuite.cases) {
  test(`diagnostics: ${c.name}`, () => {
    if (c.mode === 'strict' || c.mode === 'both') {
      const res = validateSafe(structuredClone(c.input));
      assert.equal(res.valid, c.expectedValid);
      if (c.expectedErrors) {
        assertCodePaths(res.errors, c.expectedErrors, c.errorMatch ?? 'exact');
      }
      if (c.expectedErrorAnyOf) {
        const actualPairs = res.errors.map(x => `${x.code} ${x.path}`);
        assert.ok(
          c.expectedErrorAnyOf.some((e: { code: string; path: string }) => actualPairs.includes(`${e.code} ${e.path}`)),
          `Expected one of ${JSON.stringify(c.expectedErrorAnyOf)} in [${actualPairs.join(', ')}]`
        );
      }
      if (c.forbiddenErrorPrefixes) {
        for (const prefix of c.forbiddenErrorPrefixes) {
          assert.ok(
            !res.errors.some(e => e.code.startsWith(prefix)),
            `Did not expect error starting with "${prefix}"`
          );
        }
      }
    }
    if (c.mode === 'consumer' || c.mode === 'both') {
      const res = validateForConsumer(structuredClone(c.input));
      assert.equal(res.valid, c.expectedValid);
      if (c.expectedErrors) {
        assertCodePaths(res.errors, c.expectedErrors, c.errorMatch ?? 'exact');
      }
      if (c.expectedErrorAnyOf) {
        const actualPairs = res.errors.map(x => `${x.code} ${x.path}`);
        assert.ok(
          c.expectedErrorAnyOf.some((e: { code: string; path: string }) => actualPairs.includes(`${e.code} ${e.path}`)),
          `Expected one of ${JSON.stringify(c.expectedErrorAnyOf)} in [${actualPairs.join(', ')}]`
        );
      }
      if (c.expectedWarnings) {
        assertCodePaths(res.warnings, c.expectedWarnings, c.warningMatch ?? 'exact');
      }
    }
  });
}

// 3. consumer-validation.json
const consumerSuite = readJson('tests/conformance/consumer-validation.json');
for (const c of consumerSuite.validateForConsumer) {
  test(`consumer-validation: ${c.name}`, () => {
    const input = 'rawInput' in c
      ? structuredClone(c.rawInput)
      : applyPatch(consumerSuite.baseline, c.changes, c.omit);
    const snapshot = c.checkInputUnchanged ? structuredClone(input) : undefined;
    const res = validateForConsumer(input);
    if (c.checkInputUnchanged) {
      assert.deepEqual(input, snapshot);
    }
    assert.equal(res.valid, c.expectedValid);
    if (c.expectedErrors) {
      assert.deepEqual(res.errors, c.expectedErrors);
    }
    if (c.expectedErrorCodes) {
      for (const code of c.expectedErrorCodes) {
        assert.ok(res.errors.some(e => e.code === code), `Expected error code "${code}"`);
      }
    }
    if (c.assertAbsentPaths) {
      for (const ptr of c.assertAbsentPaths) {
        assert.equal(getPointer(res.event, ptr).found, false, `Expected ${ptr} to be absent`);
      }
    }
    if (c.assertValues) {
      for (const [ptr, expected] of Object.entries(c.assertValues)) {
        const actual = getPointer(res.event, ptr);
        assert.equal(actual.found, true, `Expected ${ptr} to exist`);
        assert.deepEqual(actual.value, expected, `Mismatch at ${ptr}`);
      }
    }
    if (c.expectedWarnings) {
      assertCodePaths(res.warnings, c.expectedWarnings, c.warningMatch ?? 'exact');
    }
    if (c.forbiddenWarningCodes) {
      for (const code of c.forbiddenWarningCodes) {
        assert.ok(!res.warnings.some(w => w.code === code), `Did not expect warning "${code}"`);
      }
    }
    if (c.forbiddenWarningPaths) {
      for (const fw of c.forbiddenWarningPaths) {
        assert.ok(
          !res.warnings.some(w => w.code === fw.code && w.path === fw.path),
          `Did not expect warning "${fw.code}" at "${fw.path}"`
        );
      }
    }
  });
}

for (const c of consumerSuite.parseEvent) {
  test(`parseEvent: ${c.name}`, () => {
    let input: unknown;
    if ('rawString' in c) {
      input = c.rawString;
    } else {
      const obj = applyPatch(consumerSuite.baseline, c.changes, c.omit);
      input = c.inputType === 'json' ? JSON.stringify(obj) : obj;
    }
    const res = parseEvent(input, { mode: c.mode });
    assert.equal(res.valid, c.expectedValid);
    if (c.expectedErrors) {
      assert.deepEqual(res.errors, c.expectedErrors);
    }
    if (c.expectedErrorCodes) {
      for (const code of c.expectedErrorCodes) {
        assert.ok(res.errors.some(e => e.code === code), `Expected error code "${code}"`);
      }
    }
    if (c.expectedWarnings) {
      assertCodePaths(res.warnings, c.expectedWarnings, c.warningMatch ?? 'exact');
    }
    if (c.assertAbsentPaths) {
      for (const ptr of c.assertAbsentPaths) {
        assert.equal(getPointer(res.event, ptr).found, false, `Expected ${ptr} to be absent`);
      }
    }
    if (c.assertValues) {
      for (const [ptr, expected] of Object.entries(c.assertValues)) {
        const actual = getPointer(res.event, ptr);
        assert.equal(actual.found, true, `Expected ${ptr} to exist`);
        assert.deepEqual(actual.value, expected, `Mismatch at ${ptr}`);
      }
    }
  });
}

// 4. policy.json
const policySuite = readJson('tests/conformance/policy.json');
for (const c of policySuite.classifyPricing) {
  test(`policy pricing: ${c.name}`, () => {
    const event = applyPatch(policySuite.baseline, c.changes, c.omit);
    assert.equal(classifyPricing(event), c.expected);
  });
}
for (const c of policySuite.classifyEventTiming) {
  test(`policy timing: ${c.name}`, () => {
    const event = applyPatch(policySuite.baseline, c.changes, c.omit);
    const now = c.now === null ? new Date(NaN) : new Date(c.now);
    assert.equal(classifyEventTiming(event, now), c.expected);
  });
}
for (const c of policySuite.registrationAction) {
  test(`policy registrationAction: ${c.name}`, () => {
    const event = applyPatch(policySuite.baseline, c.changes, c.omit);
    const act = registrationAction(event);
    assert.equal(act ? act.label : null, c.expectedLabel);
  });
}
for (const c of policySuite.eventActionPolicy) {
  test(`policy eventActionPolicy: ${c.name}`, () => {
    const event = applyPatch(policySuite.baseline, c.changes, c.omit);
    const now = c.now === null ? new Date(NaN) : new Date(c.now);
    assert.deepEqual(eventActionPolicy(event, { now, freshness: c.freshness }), c.expected);
  });
}

// 5. revisions.json
const revisionsSuite = readJson('tests/conformance/revisions.json');
for (const c of revisionsSuite.cases) {
  test(`revisions: ${c.name}`, () => {
    assert.deepEqual(compareEventRevisions(c.previous, c.next), c.expected);
  });
}

// 6. adapters.json
const adaptersSuite = readJson('tests/conformance/adapters.json');
for (const c of adaptersSuite.schemaOrg) {
  test(`adapters schema.org: ${c.name}`, () => {
    const event = applyPatch(adaptersSuite.baseline, c.changes, c.omit);
    const { result, diagnostics } = toSchemaOrg(event);
    if (c.assertValues) {
      for (const [ptr, expected] of Object.entries(c.assertValues)) {
        const actual = getPointer(result, ptr);
        assert.equal(actual.found, true, `Expected ${ptr} to exist`);
        assert.deepEqual(actual.value, expected, `Mismatch at ${ptr}`);
      }
    }
    if (c.assertContains) {
      for (const [ptr, substring] of Object.entries(c.assertContains)) {
        const actual = getPointer(result, ptr);
        assert.equal(actual.found, true, `Expected ${ptr} to exist`);
        assert.ok(String(actual.value).includes(substring as string), `Expected ${ptr} to include "${substring}"`);
      }
    }
    if (c.assertAbsentPaths) {
      for (const ptr of c.assertAbsentPaths) {
        assert.equal(getPointer(result, ptr).found, false, `Expected ${ptr} to be absent`);
      }
    }
    if (c.diagnosticsInclude) {
      for (const needle of c.diagnosticsInclude) {
        assert.ok(diagnostics.some(d => d.includes(needle)), `Expected diagnostic containing "${needle}"`);
      }
    }
  });
}

for (const c of adaptersSuite.jsCalendar) {
  test(`adapters jscalendar: ${c.name}`, () => {
    const event = applyPatch(adaptersSuite.baseline, c.changes, c.omit);
    const { result, diagnostics } = toJSCalendar(event);
    if (c.expectDeclined) {
      assert.equal(result, null);
    } else {
      assert.ok(result, diagnostics.join('; '));
      if (c.assertValues) {
        for (const [ptr, expected] of Object.entries(c.assertValues)) {
          const actual = getPointer(result, ptr);
          assert.equal(actual.found, true, `Expected ${ptr} to exist`);
          assert.deepEqual(actual.value, expected, `Mismatch at ${ptr}`);
        }
      }
      if (c.assertContains) {
        for (const [ptr, substring] of Object.entries(c.assertContains)) {
          const actual = getPointer(result, ptr);
          assert.equal(actual.found, true, `Expected ${ptr} to exist`);
          assert.ok(String(actual.value).includes(substring as string), `Expected ${ptr} to include "${substring}"`);
        }
      }
      if (c.assertAbsentPaths) {
        for (const ptr of c.assertAbsentPaths) {
          assert.equal(getPointer(result, ptr).found, false, `Expected ${ptr} to be absent`);
        }
      }
    }
    if (c.diagnosticsInclude) {
      for (const needle of c.diagnosticsInclude) {
        assert.ok(diagnostics.some(d => d.includes(needle)), `Expected diagnostic containing "${needle}"`);
      }
    }
  });
}

for (const c of adaptersSuite.iCalendar) {
  test(`adapters icalendar: ${c.name}`, () => {
    const event = applyPatch(adaptersSuite.baseline, c.changes, c.omit);
    const { result, diagnostics } = toICalendar(event, c.options);
    if (c.expectDeclined) {
      assert.equal(result, null);
    } else {
      assert.ok(result, diagnostics.join('; '));
      const lines = (result as string).split('\r\n');
      if (c.maxLineBytes) {
        for (const line of lines) {
          assert.ok(Buffer.byteLength(line, 'utf8') <= c.maxLineBytes, line);
        }
      }
      if (c.containsLines) {
        for (const expectedLine of c.containsLines) {
          assert.ok(lines.includes(expectedLine), `Expected line "${expectedLine}" in ICS output`);
        }
      }
      if (c.forbidPrefixes) {
        for (const prefix of c.forbidPrefixes) {
          assert.ok(!lines.some(l => l.startsWith(prefix)), `Did not expect line starting with "${prefix}"`);
        }
      }
      if (c.forbidSubstring) {
        assert.ok(!(result as string).includes(c.forbidSubstring), `Did not expect "${c.forbidSubstring}"`);
      }
    }
    if (c.diagnosticsInclude) {
      for (const needle of c.diagnosticsInclude) {
        assert.ok(diagnostics.some(d => d.includes(needle)), `Expected diagnostic containing "${needle}"`);
      }
    }
  });
}

if (adaptersSuite.exampleIcsFixtures) {
  test('adapters icalendar: all examples match committed ICS fixtures', () => {
    const examplesDir = path.join(ROOT, adaptersSuite.exampleIcsFixtures.examplesDir);
    const generatedDir = path.join(ROOT, adaptersSuite.exampleIcsFixtures.generatedDir);
    const files = readdirSync(examplesDir).filter(f => f.endsWith('.openajang.json'));
    let produced = 0;
    for (const file of files) {
      const event: any = parseJsonStrict(readFileSync(path.join(examplesDir, file), 'utf8'));
      const { result } = toICalendar(event);
      const fixturePath = path.join(generatedDir, file.replace('.openajang.json', '.ics'));
      if (/^\d{4}-\d{2}-\d{2}$/.test(event.starts_at)) {
        assert.equal(result, null);
        assert.equal(existsSync(fixturePath), false);
      } else {
        produced++;
        assert.equal(result, readFileSync(fixturePath, 'utf8'));
      }
    }
    assert.ok(produced >= 1);
  });
}
