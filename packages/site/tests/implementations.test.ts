import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatImplementationHost,
  getFeaturedImplementations,
  groupImplementationsByRole,
  implementationRoles,
  parseImplementationMarkdown,
  resolveImplementationScreenshot,
  roleBadgeLabel,
  roleSectionLabel,
  sortImplementations,
  type ImplementationEntry,
  type ImplementationRole,
} from '../src/lib/implementations.ts';

const siteDir = fileURLToPath(new URL('..', import.meta.url));
const contentDir = join(siteDir, 'src', 'content', 'implementations');
const assetsDir = join(siteDir, 'src', 'assets', 'implementations');

const makeEntry = (overrides: Partial<ImplementationEntry['data']> & { id: string }): ImplementationEntry => ({
  id: overrides.id,
  data: {
    name: overrides.name ?? overrides.id,
    role: overrides.role ?? 'reader',
    tagline: overrides.tagline ?? 'A sample OpenAjang tool.',
    repo: overrides.repo ?? `https://github.com/example/${overrides.id}`,
    live: overrides.live,
    license: overrides.license,
    trustNote: overrides.trustNote,
    featured: overrides.featured,
    order: overrides.order,
    screenshotAlt: overrides.screenshotAlt,
    screenshotUrl: overrides.screenshotUrl,
    screenshotWaitForSelector: overrides.screenshotWaitForSelector,
    screenshotWaitForMs: overrides.screenshotWaitForMs,
  },
});

test('roleBadgeLabel and roleSectionLabel cover every canonical role', () => {
  assert.equal(roleBadgeLabel('reader'), 'Event reader');
  assert.equal(roleBadgeLabel('converter'), 'Converter & bridge');
  assert.equal(roleBadgeLabel('publisher'), 'Publisher');
  assert.equal(roleBadgeLabel('directory'), 'Directory');
  assert.equal(roleBadgeLabel('library'), 'Library or tool');

  assert.equal(roleSectionLabel('reader'), 'Event readers');
  assert.equal(roleSectionLabel('converter'), 'Converters and bridges');
  assert.equal(roleSectionLabel('publisher'), 'Publishers and platforms');
  assert.equal(roleSectionLabel('directory'), 'Directories and feeds');
  assert.equal(roleSectionLabel('library'), 'Libraries and tools');
});

test('sortImplementations orders by numeric order, then name, then id', () => {
  const entries = [
    makeEntry({ id: 'zeta', name: 'Zeta' }),
    makeEntry({ id: 'beta', name: 'Beta', order: 2 }),
    makeEntry({ id: 'alpha-b', name: 'Alpha', order: 1 }),
    makeEntry({ id: 'alpha-a', name: 'Alpha', order: 1 }),
    makeEntry({ id: 'aardvark', name: 'Aardvark' }),
  ];

  const sorted = sortImplementations(entries).map((entry) => entry.id);
  assert.deepEqual(sorted, ['alpha-a', 'alpha-b', 'beta', 'aardvark', 'zeta']);
});

test('groupImplementationsByRole uses canonical role order and omits empty groups', () => {
  const entries = [
    makeEntry({ id: 'lib-1', name: 'Lib One', role: 'library', order: 1 }),
    makeEntry({ id: 'conv-1', name: 'Conv One', role: 'converter', order: 2 }),
    makeEntry({ id: 'read-2', name: 'Read Two', role: 'reader', order: 2 }),
    makeEntry({ id: 'read-1', name: 'Read One', role: 'reader', order: 1 }),
  ];

  const groups = groupImplementationsByRole(entries);
  assert.deepEqual(
    groups.map((group) => ({ id: group.id, label: group.label, ids: group.entries.map((entry) => entry.id) })),
    [
      { id: 'reader', label: 'Event readers', ids: ['read-1', 'read-2'] },
      { id: 'converter', label: 'Converters and bridges', ids: ['conv-1'] },
      { id: 'library', label: 'Libraries and tools', ids: ['lib-1'] },
    ],
  );
});

test('getFeaturedImplementations filters featured entries in display order', () => {
  const entries = [
    makeEntry({ id: 'hidden', name: 'Hidden', featured: false, order: 0 }),
    makeEntry({ id: 'unset', name: 'Unset', order: 1 }),
    makeEntry({ id: 'second', name: 'Second', featured: true, order: 2 }),
    makeEntry({ id: 'first', name: 'First', featured: true, order: 1 }),
  ];

  assert.deepEqual(
    getFeaturedImplementations(entries).map((entry) => entry.id),
    ['first', 'second'],
  );
});

test('resolveImplementationScreenshot gracefully returns undefined outside Vite runtime', () => {
  assert.equal(resolveImplementationScreenshot('non-existent'), undefined);
});

test('formatImplementationHost returns clean hostnames without www prefix', () => {
  assert.equal(formatImplementationHost('https://tapok.nedpals.xyz/'), 'tapok.nedpals.xyz');
  assert.equal(formatImplementationHost('https://www.example.org/events'), 'example.org');
  assert.equal(formatImplementationHost('not-a-url'), 'not-a-url');
});

test('parseImplementationMarkdown parses scalars, URLs, quotes, and body cleanly', () => {
  const parsed = parseImplementationMarkdown(`---
name: Example Reader
role: reader
tagline: "Reads OpenAjang \\"0.1\\" feeds."
repo: https://github.com/example/reader
featured: true
order: 3
note: 'It''s local-first'
---

Short description here.
`);
  assert.deepEqual(parsed.data, {
    name: 'Example Reader',
    role: 'reader',
    tagline: 'Reads OpenAjang "0.1" feeds.',
    repo: 'https://github.com/example/reader',
    featured: true,
    order: 3,
    note: "It's local-first",
  });
  assert.equal(parsed.body, 'Short description here.');

  assert.throws(() => parseImplementationMarkdown('# No frontmatter'), /opening frontmatter delimiter/);
  assert.throws(() => parseImplementationMarkdown('---\nname: Missing close\n'), /closing frontmatter delimiter/);
  assert.throws(() => parseImplementationMarkdown('---\nname: "unclosed\n---\n'), /Unclosed double-quoted/);
  assert.throws(() => parseImplementationMarkdown('---\nname: A\nname: B\n---\n'), /Duplicate frontmatter key/);
});

test('all implementation Markdown entries are valid, voice-clean, and match assets', () => {
  const files = readdirSync(contentDir)
    .filter((file) => file.endsWith('.md'))
    .sort();
  assert.ok(files.length >= 2, 'Expected at least Tapok and Lintas entries');

  const allowedRoles = new Set<string>(implementationRoles);
  const bannedPhrases = /\b(ecosystem|seamless|robust|leverage|crucial|platform replacement)\b/i;
  const bareIssue =
    /\((?:[^()]*\b(?:issues?|prs?|see|per|from|ref)\s+)?#\d+(?:\s*,\s*#\d+)*\)|\b(?:issues?|pr)\s+#\d+\b/i;
  const slugs = new Set(files.map((file) => file.slice(0, -'.md'.length)));

  for (const file of files) {
    const raw = readFileSync(join(contentDir, file), 'utf8');
    const { data, body } = parseImplementationMarkdown(raw);

    for (const key of ['name', 'role', 'tagline']) {
      assert.equal(typeof data[key], 'string', `${file} missing string field "${key}"`);
      assert.ok((data[key] as string).trim().length > 0, `${file} has blank field "${key}"`);
    }
    assert.ok(allowedRoles.has(data.role as ImplementationRole), `${file} has invalid role "${data.role}"`);
    assert.ok((data.tagline as string).length <= 180, `${file} tagline exceeds 180 chars`);
    assert.ok(
      data.live !== undefined || data.repo !== undefined,
      `${file} must define at least one public https:// URL (live or repo)`,
    );
    if (data.repo !== undefined) {
      assert.ok(typeof data.repo === 'string' && data.repo.startsWith('https://'), `${file} repo must use https://`);
    }
    if (data.live !== undefined) {
      assert.ok(typeof data.live === 'string' && data.live.startsWith('https://'), `${file} live must use https://`);
    }
    assert.ok(body.length > 0, `${file} should have a concise Markdown description`);

    const prose = [
      data.name,
      data.tagline,
      data.trustNote,
      data.screenshotAlt,
      body.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, ''),
    ].filter((value): value is string => typeof value === 'string');

    for (const chunk of prose) {
      assert.ok(!/[–—]/.test(chunk), `${file} contains em/en dash: ${chunk.slice(0, 60)}`);
      assert.ok(!bannedPhrases.test(chunk), `${file} contains banned phrase: ${chunk.slice(0, 60)}`);
      assert.ok(!bareIssue.test(chunk), `${file} contains bare issue ref: ${chunk.slice(0, 60)}`);
    }
  }

  if (existsSync(assetsDir)) {
    const strayPngs = readdirSync(assetsDir)
      .filter((file) => file.endsWith('.png'))
      .filter((file) => !slugs.has(file.slice(0, -'.png'.length)));
    assert.deepEqual(strayPngs, [], `Orphaned implementation screenshots without matching Markdown: ${strayPngs.join(', ')}`);
  }
});
