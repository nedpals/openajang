import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FeedParseError,
  parseAtomFeed,
  renderAtomFeed,
  type AtomFeedConfig,
  type FeedEntryInput,
  type ParseAtomFeedOptions
} from '@openajang/feeds/pure';

const ROOT = new URL('../../../', import.meta.url);
const suite = JSON.parse(readFileSync(new URL('tests/conformance/feeds.json', ROOT), 'utf8'));

function clone<T>(value: T): T {
  return structuredClone(value);
}

for (const c of suite.parseError) {
  test(`feeds parseError: ${c.name}`, () => {
    const options: ParseAtomFeedOptions = {
      feedUrl: c.feedUrl,
      ...(c.options ?? {})
    };
    assert.throws(
      () => parseAtomFeed(c.xml, options),
      (error: unknown) => {
        assert.ok(
          error instanceof FeedParseError,
          `Expected FeedParseError, got ${String(error)}`
        );
        assert.equal(error.code, c.errorCode);
        return true;
      }
    );
  });
}

for (const c of suite.parse) {
  test(`feeds parse: ${c.name}`, () => {
    const options: ParseAtomFeedOptions = {
      feedUrl: c.feedUrl,
      ...(c.options ?? {})
    };
    const parsed = parseAtomFeed(c.xml, options);
    const exp = c.expected;

    for (const key of [
      'id',
      'title',
      'subtitle',
      'updated',
      'selfUrl',
      'alternateUrl',
      'inferredRole',
      'totalEntries',
      'truncated',
      'omittedEntries'
    ] as const) {
      if (key in exp) {
        assert.equal(parsed[key], exp[key], `feed.${key}`);
      }
    }

    if ('author' in exp) {
      assert.deepEqual(parsed.author, exp.author, 'feed.author');
    }

    if (exp.issueCodes) {
      const codes = new Set(parsed.issues.map((item) => item.code));
      for (const code of exp.issueCodes) {
        assert.ok(codes.has(code), `Expected feed issue code "${code}", got ${[...codes].join(', ')}`);
      }
    }

    if (exp.entries) {
      assert.equal(parsed.entries.length, exp.entries.length, 'entries.length');
      for (let i = 0; i < exp.entries.length; i++) {
        const expectedEntry = exp.entries[i];
        const actualEntry = parsed.entries[i]!;

        for (const key of [
          'id',
          'idStatus',
          'title',
          'summary',
          'published',
          'updated',
          'usable'
        ] as const) {
          if (key in expectedEntry) {
            assert.equal(actualEntry[key], expectedEntry[key], `entry[${i}].${key}`);
          }
        }

        if ('documentUrl' in expectedEntry) {
          assert.equal(
            actualEntry.documentUrl ?? null,
            expectedEntry.documentUrl,
            `entry[${i}].documentUrl`
          );
        }
        if ('eventUrl' in expectedEntry) {
          assert.equal(
            actualEntry.eventUrl ?? null,
            expectedEntry.eventUrl,
            `entry[${i}].eventUrl`
          );
        }
        if ('categories' in expectedEntry) {
          assert.deepEqual(actualEntry.categories, expectedEntry.categories, `entry[${i}].categories`);
        }

        const entryCodes = new Set(actualEntry.issues.map((item) => item.code));
        if (expectedEntry.issueCodes) {
          for (const code of expectedEntry.issueCodes) {
            assert.ok(
              entryCodes.has(code),
              `entry[${i}] expected issue code "${code}", got ${[...entryCodes].join(', ')}`
            );
          }
        }
        if (expectedEntry.absentIssueCodes) {
          for (const code of expectedEntry.absentIssueCodes) {
            assert.equal(
              entryCodes.has(code),
              false,
              `entry[${i}] should not emit issue code "${code}"`
            );
          }
        }
      }
    }
  });
}

for (const c of suite.render.cases) {
  test(`feeds render: ${c.name}`, () => {
    const config: AtomFeedConfig = {
      ...clone(suite.render.defaultConfig),
      ...(c.configChanges ?? {})
    };
    const entries: FeedEntryInput[] = c.entries.map((item: {
      eventChanges?: Record<string, unknown>;
      documentUrl: string;
      updatedAt: string;
      publishedAt?: string;
      relatedUrl?: string;
      summary?: string;
    }) => ({
      event: {
        ...clone(suite.render.baselineEvent),
        ...(item.eventChanges ?? {})
      },
      documentUrl: item.documentUrl,
      updatedAt: item.updatedAt,
      ...(item.publishedAt === undefined ? {} : { publishedAt: item.publishedAt }),
      ...(item.relatedUrl === undefined ? {} : { relatedUrl: item.relatedUrl }),
      ...(item.summary === undefined ? {} : { summary: item.summary })
    }));

    const rendered = renderAtomFeed({ config, entries });
    assert.equal(rendered.updatedAt, c.expectedUpdatedAt);
    assert.equal(rendered.entryCount, c.expectedEntryCount);

    for (const snippet of c.assertContains ?? []) {
      assert.ok(rendered.xml.includes(snippet), `Expected XML to contain: ${snippet}`);
    }
    for (const snippet of c.assertNotContains ?? []) {
      assert.equal(rendered.xml.includes(snippet), false, `Expected XML not to contain: ${snippet}`);
    }

    // Round-trip every rendered feed cleanly through parseAtomFeed.
    const parsed = parseAtomFeed(rendered.xml, { feedUrl: config.selfUrl });
    assert.equal(parsed.id, config.id);
    assert.equal(parsed.updated, c.expectedUpdatedAt);
    assert.equal(parsed.totalEntries, c.expectedEntryCount);
    assert.equal(parsed.truncated, false);
    assert.equal(parsed.omittedEntries, 0);

    if (c.expectedEntryOrder) {
      assert.deepEqual(
        parsed.entries.map((entry) => entry.id),
        c.expectedEntryOrder
      );
    }

    for (const entry of parsed.entries) {
      assert.equal(entry.usable, true, `Round-tripped entry ${entry.id} should be usable`);
    }
  });
}
