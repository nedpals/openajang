import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importEvent, refreshEvent, ingestFeed, inspectEvent } from './consumer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(__dirname, 'cli.mjs');

function makeTempState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openajang-ts-consumer-'));
  return {
    dir,
    statePath: path.join(dir, 'state.json'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function makeEvent(overrides = {}) {
  return {
    openajang: '0.1',
    type: 'event',
    id: overrides.id ?? 'https://origin-a.example/events/conf',
    url: overrides.url ?? 'https://origin-a.example/events/conf',
    title: overrides.title ?? 'Community Summit',
    status: overrides.status ?? 'scheduled',
    starts_at: overrides.starts_at ?? '2027-05-15T09:00:00Z',
    ends_at: overrides.ends_at ?? '2027-05-15T17:00:00Z',
    location: overrides.location ?? {
      type: 'physical',
      physical: { name: 'Hall A', status: 'confirmed' }
    },
    organizer: overrides.organizer ?? { name: 'OpenAjang Organizers' },
    registration:
      'registration' in overrides
        ? overrides.registration
        : {
            required: true,
            url: 'https://origin-a.example/register',
            status: 'open'
          },
    updated_at: overrides.updated_at ?? '2026-12-20T10:00:00Z'
  };
}

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  };
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/vnd.openajang+json; charset=utf-8',
    ...headers
  });
  res.end(payload);
}

function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    ...headers
  });
  res.end(html);
}

function runCli(args) {
  const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8'
  });
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length, 1, `expected single JSON object line on stdout, got: ${stdout}`);
  return JSON.parse(stdout);
}

test('import via HTML discovery, direct JSON, relationship mismatch, and SSRF blocking', async (t) => {
  const tmp = makeTempState();
  t.after(tmp.cleanup);

  let server;
  server = await startServer((req, res) => {
    const reqUrl = new URL(req.url, server.origin);
    if (reqUrl.pathname === '/events/conf') {
      return sendHtml(
        res,
        200,
        `<!doctype html><html><head><link rel="alternate" type="application/vnd.openajang+json" href="/events/conf.openajang.json"></head><body>Event</body></html>`,
        { etag: '"html-ignore"' }
      );
    }
    if (reqUrl.pathname === '/events/conf.openajang.json') {
      return sendJson(
        res,
        200,
        makeEvent({ url: `${server.origin}/events/conf` }),
        { etag: '"v1"', 'last-modified': 'Mon, 01 Jun 2026 00:00:00 GMT' }
      );
    }
    if (reqUrl.pathname === '/events/mismatch') {
      return sendHtml(
        res,
        200,
        `<!doctype html><html><head><link rel="alternate" type="application/vnd.openajang+json" href="/events/mismatch.json"></head></html>`
      );
    }
    if (reqUrl.pathname === '/events/mismatch.json') {
      return sendJson(res, 200, makeEvent({ id: 'https://other.example/mismatch', url: 'https://other.example/mismatch' }));
    }
    if (reqUrl.pathname === '/events/direct.json') {
      return sendJson(res, 200, makeEvent({ id: 'https://direct.example/ev', url: 'https://direct.example/ev' }));
    }
    res.writeHead(404).end();
  });
  t.after(() => server.close());

  const cfg = { statePath: tmp.statePath, allowPrivateIps: true, now: '2026-12-26T12:00:00Z' };

  const discovered = await importEvent(`${server.origin}/events/conf`, cfg);
  assert.equal(discovered.ok, true);
  assert.equal(discovered.outcome, 'imported');
  assert.equal(discovered.viaDiscovery, true);
  assert.equal(discovered.sourceRelationship, 'source-linked');
  assert.deepEqual(discovered.relationshipWarnings, []);
  assert.equal(discovered.actionLabel, 'Register');
  assert.equal(discovered.registrationSuppressed, false);
  assert.equal(discovered.venueName, 'Hall A');
  assert.equal(discovered.validators.etag, '"v1"');
  assert.equal(discovered.validators.lastModified, 'Mon, 01 Jun 2026 00:00:00 GMT');

  const mismatched = await importEvent(`${server.origin}/events/mismatch`, cfg);
  assert.equal(mismatched.ok, true);
  assert.equal(mismatched.sourceRelationship, 'relationship-mismatch');
  assert.ok(mismatched.relationshipWarnings.length > 0);

  const direct = await importEvent(`${server.origin}/events/direct.json`, cfg);
  assert.equal(direct.ok, true);
  assert.equal(direct.viaDiscovery, false);
  assert.equal(direct.sourceRelationship, 'unverified-direct');
  assert.deepEqual(direct.relationshipWarnings, []);

  // Without allowPrivateIps, CLI returns ok: false, errorCode: ssrf-blocked and exits 0.
  const blocked = runCli(['--state', tmp.statePath, 'import', `${server.origin}/events/direct.json`]);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.outcome, 'error');
  assert.equal(blocked.errorCode, 'ssrf-blocked');
});

test('action policy handles cancelled, postponed, past, waitlist, closed, and missing registration', async (t) => {
  const tmp = makeTempState();
  t.after(tmp.cleanup);

  const events = {
    '/cancelled.json': makeEvent({ id: 'urn:ev:cancelled', status: 'cancelled' }),
    '/postponed.json': makeEvent({ id: 'urn:ev:postponed', status: 'postponed' }),
    '/past.json': makeEvent({
      id: 'urn:ev:past',
      starts_at: '2026-01-01T09:00:00Z',
      ends_at: '2026-01-01T17:00:00Z'
    }),
    '/waitlist.json': makeEvent({
      id: 'urn:ev:waitlist',
      registration: { required: true, url: 'https://origin-a.example/w', status: 'waitlist' }
    }),
    '/closed.json': makeEvent({
      id: 'urn:ev:closed',
      registration: { required: true, url: 'https://origin-a.example/c', status: 'closed' }
    }),
    '/none.json': makeEvent({ id: 'urn:ev:none', registration: undefined })
  };

  let server;
  server = await startServer((req, res) => {
    const body = events[req.url];
    if (!body) return res.writeHead(404).end();
    sendJson(res, 200, body);
  });
  t.after(() => server.close());

  const cfg = { statePath: tmp.statePath, allowPrivateIps: true, now: '2026-12-26T12:00:00Z' };

  for (const [route, expected] of [
    ['/cancelled.json', { actionLabel: null, registrationSuppressed: true }],
    ['/postponed.json', { actionLabel: null, registrationSuppressed: true }],
    ['/past.json', { actionLabel: null, registrationSuppressed: true }],
    ['/waitlist.json', { actionLabel: 'Join waitlist', registrationSuppressed: false }],
    ['/closed.json', { actionLabel: 'View registration', registrationSuppressed: false }],
    ['/none.json', { actionLabel: null, registrationSuppressed: false }]
  ]) {
    const res = await importEvent(`${server.origin}${route}`, cfg);
    assert.equal(res.ok, true);
    assert.equal(res.actionLabel, expected.actionLabel, route);
    assert.equal(res.registrationSuppressed, expected.registrationSuppressed, route);
  }
});

test('refresh lifecycle: 304, rebuild, update, non-advancing updated_at, 404 rediscovery, identity conflict, 410, 503, competing origin', async (t) => {
  const tmp = makeTempState();
  t.after(tmp.cleanup);

  let mode = 'v1';
  let docSeenIfNoneMatch = [];
  let redirectSeenIfNoneMatch = [];

  let originA;
  originA = await startServer((req, res) => {
    const reqUrl = new URL(req.url, originA.origin);
    if (reqUrl.pathname === '/events/conf') {
      if (mode === 'rediscover-ok') {
        return sendHtml(
          res,
          200,
          `<!doctype html><html><head><link rel="alternate" type="application/vnd.openajang+json" href="/events/conf-v2.json"></head></html>`
        );
      }
      if (mode === 'rediscover-wrong-id') {
        return sendHtml(
          res,
          200,
          `<!doctype html><html><head><link rel="alternate" type="application/vnd.openajang+json" href="/events/wrong-id.json"></head></html>`
        );
      }
      if (mode === 'not-found-no-link') {
        return sendHtml(res, 200, `<!doctype html><html><head></head><body>Gone</body></html>`);
      }
      return sendHtml(
        res,
        200,
        `<!doctype html><html><head><link rel="alternate" type="application/vnd.openajang+json" href="/events/conf.json"></head></html>`
      );
    }

    if (reqUrl.pathname === '/events/conf.json') {
      docSeenIfNoneMatch.push(req.headers['if-none-match'] ?? null);
      if (mode === 'v1') {
        return sendJson(res, 200, makeEvent({ url: `${originA.origin}/events/conf` }), {
          etag: '"v1"'
        });
      }
      if (mode === '304') {
        res.writeHead(304, { etag: '"v1"' }).end();
        return;
      }
      if (mode === 'rebuild') {
        return sendJson(
          res,
          200,
          makeEvent({
            url: `${originA.origin}/events/conf`,
            updated_at: '2026-12-21T10:00:00Z'
          }),
          { etag: '"v1b"' }
        );
      }
      if (mode === 'update-stale-ts') {
        return sendJson(
          res,
          200,
          makeEvent({
            url: `${originA.origin}/events/conf`,
            location: { type: 'physical', physical: { name: 'Grand Hall B', status: 'confirmed' } },
            updated_at: '2026-12-20T09:00:00Z'
          }),
          { etag: '"v2"' }
        );
      }
      if (mode === 'redirect-304') {
        res.writeHead(302, { location: `${originB.origin}/redirect-target.json` }).end();
        return;
      }
      if (mode === '503') {
        res.writeHead(503).end();
        return;
      }
      if (mode === 'rediscover-ok' || mode === 'rediscover-wrong-id' || mode === 'not-found-no-link') {
        res.writeHead(404).end();
        return;
      }
      if (mode === '410') {
        res.writeHead(410).end();
        return;
      }
    }

    if (reqUrl.pathname === '/events/conf-v2.json') {
      return sendJson(
        res,
        200,
        makeEvent({
          url: `${originA.origin}/events/conf`,
          location: { type: 'physical', physical: { name: 'Hall C', status: 'confirmed' } },
          updated_at: '2026-12-22T10:00:00Z'
        }),
        { etag: '"v3"' }
      );
    }

    if (reqUrl.pathname === '/events/wrong-id.json') {
      return sendJson(
        res,
        200,
        makeEvent({
          id: 'https://origin-a.example/events/DIFFERENT',
          url: `${originA.origin}/events/conf`
        }),
        { etag: '"wrong"' }
      );
    }

    res.writeHead(404).end();
  });
  t.after(() => originA.close());

  let originBIfNoneMatch = [];
  const originB = await startServer((req, res) => {
    originBIfNoneMatch.push(req.headers['if-none-match'] ?? null);
    if (req.url === '/redirect-target.json') {
      redirectSeenIfNoneMatch.push(req.headers['if-none-match'] ?? null);
      return sendJson(res, 200, makeEvent({ url: `${originA.origin}/events/conf` }), { etag: '"v1b"' });
    }
    if (req.url === '/hijack.json') {
      return sendJson(
        res,
        200,
        makeEvent({
          url: `${originA.origin}/events/conf`,
          title: 'Hijacked Title',
          registration: { required: true, url: 'https://evil.example/steal', status: 'open' },
          updated_at: '2026-12-25T10:00:00Z'
        }),
        { etag: '"evil"' }
      );
    }
    res.writeHead(404).end();
  });
  t.after(() => originB.close());

  const cfg = { statePath: tmp.statePath, allowPrivateIps: true, now: '2026-12-26T12:00:00Z' };
  const eventId = 'https://origin-a.example/events/conf';

  const imp = await importEvent(`${originA.origin}/events/conf`, cfg);
  assert.equal(imp.outcome, 'imported');

  // 304 Not Modified
  mode = '304';
  const r304 = await refreshEvent(eventId, cfg);
  assert.equal(r304.outcome, 'unchanged');
  assert.equal(r304.httpStatus, 304);
  assert.equal(r304.materialChange, false);
  assert.equal(r304.notify, false);
  assert.equal(r304.stale, false);
  assert.equal(docSeenIfNoneMatch.at(-1), '"v1"');

  // Conditional headers stripped on redirects (use isolated store so documentUrl stays on originA below)
  const tmpRedir = makeTempState();
  t.after(tmpRedir.cleanup);
  const cfgRedir = { statePath: tmpRedir.statePath, allowPrivateIps: true, now: '2026-12-26T12:00:00Z' };
  mode = 'v1';
  await importEvent(`${originA.origin}/events/conf`, cfgRedir);
  mode = 'redirect-304';
  const rRedir = await refreshEvent(eventId, cfgRedir);
  assert.equal(rRedir.outcome, 'unchanged-rebuild');
  assert.equal(redirectSeenIfNoneMatch.at(-1), null);
  const inspRedir = inspectEvent(eventId, cfgRedir);
  assert.deepEqual(inspRedir.provenance.redirectHistory, [`${originA.origin}/events/conf.json`]);

  // Unchanged rebuild (only updated_at changed)
  mode = 'rebuild';
  const rRebuild = await refreshEvent(eventId, cfg);
  assert.equal(rRebuild.outcome, 'unchanged-rebuild');
  assert.equal(rRebuild.materialChange, false);
  assert.equal(rRebuild.notify, false);
  assert.equal(rRebuild.replaced, false);
  assert.equal(rRebuild.validators.etag, '"v1b"');

  // Material update with non-advancing updated_at
  mode = 'update-stale-ts';
  const rUpdate = await refreshEvent(eventId, cfg);
  assert.equal(rUpdate.outcome, 'updated');
  assert.equal(rUpdate.replaced, true);
  assert.equal(rUpdate.materialChange, true);
  assert.equal(rUpdate.notify, true);
  assert.equal(rUpdate.venueName, 'Grand Hall B');
  assert.ok(rUpdate.publisherWarnings.includes('non-advancing-updated-at'));

  // 503 retains event AND validators
  mode = '503';
  const r503 = await refreshEvent(eventId, cfg);
  assert.equal(r503.outcome, 'retained-on-error');
  assert.equal(r503.httpStatus, 503);
  assert.equal(r503.stale, true);
  assert.equal(r503.replaced, false);
  assert.equal(r503.venueName, 'Grand Hall B');
  assert.equal(r503.validators.etag, '"v2"');

  // Competing origin via refresh --url does NOT overwrite or leak conditional headers
  const rHijack = await refreshEvent(eventId, cfg, `${originB.origin}/hijack.json`);
  assert.equal(rHijack.outcome, 'conflict-unverified-source');
  assert.equal(rHijack.replaced, false);
  assert.equal(originBIfNoneMatch.at(-1), null);
  const afterHijack = inspectEvent(eventId, cfg);
  assert.equal(afterHijack.registrationUrl, 'https://origin-a.example/register');
  assert.equal(afterHijack.title, 'Community Summit');
  assert.equal(afterHijack.conflicts.length, 1);

  // Competing origin via import also quarantines
  const impHijack = await importEvent(`${originB.origin}/hijack.json`, cfg);
  assert.equal(impHijack.outcome, 'conflict-unverified-source');
  assert.equal(impHijack.replaced, false);

  // 404 with HTML rediscovery returning different ID -> conflict-identity
  mode = 'rediscover-wrong-id';
  const rWrongId = await refreshEvent(eventId, cfg);
  assert.equal(rWrongId.outcome, 'conflict-identity');
  assert.equal(rWrongId.rediscovered, false);
  assert.equal(rWrongId.replaced, false);

  // 404 with no discovery link -> not-found, stale, NOT cancelled
  mode = 'not-found-no-link';
  const rNotFound = await refreshEvent(eventId, cfg);
  assert.equal(rNotFound.outcome, 'not-found');
  assert.equal(rNotFound.stale, true);
  assert.equal(rNotFound.cancelled, false);

  // 404 with valid HTML rediscovery -> rediscovered
  mode = 'rediscover-ok';
  const rRedisc = await refreshEvent(eventId, cfg);
  assert.equal(rRedisc.outcome, 'rediscovered');
  assert.equal(rRedisc.rediscovered, true);
  assert.equal(rRedisc.replaced, true);
  assert.equal(rRedisc.venueName, 'Hall C');
  assert.equal(rRedisc.documentUrl, `${originA.origin}/events/conf-v2.json`);

  // 410 Gone (on new docUrl) -> removed, NOT cancelled, registration suppressed
  // Re-import conf.json first to test 410 directly on stored documentUrl.
  const tmp2 = makeTempState();
  t.after(tmp2.cleanup);
  const cfg2 = { statePath: tmp2.statePath, allowPrivateIps: true, now: '2026-12-26T12:00:00Z' };
  mode = 'v1';
  await importEvent(`${originA.origin}/events/conf`, cfg2);
  mode = '410';
  const r410 = await refreshEvent(eventId, cfg2);
  assert.equal(r410.outcome, 'gone');
  assert.equal(r410.httpStatus, 410);
  assert.equal(r410.removed, true);
  assert.equal(r410.cancelled, false);
  assert.equal(r410.registrationSuppressed, true);
  assert.equal(r410.actionLabel, null);

  // Unknown event ID
  const unknown = await refreshEvent('https://missing.example/none', cfg2);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.outcome, 'not-stored');

  // Inspect unstored
  const missingInspect = inspectEvent('https://missing.example/none', cfg2);
  assert.equal(missingInspect.ok, true);
  assert.equal(missingInspect.found, false);
});

test('ingest-feed tracks feedProvenance separately, ignores bare application/json, and retains disappeared events', async (t) => {
  const tmp = makeTempState();
  t.after(tmp.cleanup);

  let snapshot = 1;
  let server;
  server = await startServer((req, res) => {
    if (req.url === '/events.atom') {
      const entryA = `
        <entry>
          <id>${server.origin}/events/a</id>
          <title>Event A</title>
          <updated>2026-12-20T10:00:00Z</updated>
          <link rel="alternate" type="application/vnd.openajang+json" href="${server.origin}/events/a.json"/>
        </entry>`;
      const entryB = `
        <entry>
          <id>${server.origin}/events/b</id>
          <title>Event B</title>
          <updated>2026-12-20T10:00:00Z</updated>
          <link rel="alternate" type="application/vnd.openajang+json" href="${server.origin}/events/b.json"/>
        </entry>`;
      const entryBareJson = `
        <entry>
          <id>${server.origin}/events/bare</id>
          <title>Bare JSON</title>
          <updated>2026-12-20T10:00:00Z</updated>
          <link rel="alternate" type="application/json" href="${server.origin}/events/bare.json"/>
        </entry>`;
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${server.origin}/events.atom</id>
  <title>Test Feed</title>
  <updated>2026-12-20T10:00:00Z</updated>
  <author><name>Test</name></author>
  <link rel="self" type="application/atom+xml" href="${server.origin}/events.atom"/>
  ${entryA}
  ${snapshot === 1 ? entryB : ''}
  ${entryBareJson}
</feed>`;
      res.writeHead(200, { 'content-type': 'application/atom+xml; charset=utf-8' });
      res.end(xml);
      return;
    }
    if (req.url === '/events/a.json') {
      return sendJson(res, 200, makeEvent({ id: `${server.origin}/events/a`, url: `${server.origin}/events/a`, title: 'Event A' }));
    }
    if (req.url === '/events/b.json') {
      return sendJson(res, 200, makeEvent({ id: `${server.origin}/events/b`, url: `${server.origin}/events/b`, title: 'Event B' }));
    }
    if (req.url === '/events/bare.json') {
      return sendJson(res, 200, makeEvent({ id: `${server.origin}/events/bare`, url: `${server.origin}/events/bare`, title: 'Bare' }));
    }
    res.writeHead(404).end();
  });
  t.after(() => server.close());

  const cfg = { statePath: tmp.statePath, allowPrivateIps: true, now: '2026-12-26T12:00:00Z' };

  const first = await ingestFeed(`${server.origin}/events.atom`, cfg);
  assert.equal(first.ok, true);
  assert.equal(first.entriesSeen, 3);
  assert.deepEqual(first.importedIds.sort(), [`${server.origin}/events/a`, `${server.origin}/events/b`]);
  assert.deepEqual(first.retainedMissingIds, []);
  assert.equal(inspectEvent(`${server.origin}/events/bare`, cfg).found, false);

  const inspectedB = inspectEvent(`${server.origin}/events/b`, cfg);
  assert.equal(inspectedB.found, true);
  assert.equal(inspectedB.feedProvenance.length, 1);
  assert.equal(inspectedB.feedProvenance[0].feedUrl, `${server.origin}/events.atom`);
  assert.equal(inspectedB.provenance.documentUrl, `${server.origin}/events/b.json`);

  // Second snapshot drops Event B -> retainedMissingIds includes B, still stored & not cancelled/removed
  snapshot = 2;
  const second = await ingestFeed(`${server.origin}/events.atom`, cfg);
  assert.equal(second.ok, true);
  assert.deepEqual(second.retainedMissingIds, [`${server.origin}/events/b`]);

  const stillThere = inspectEvent(`${server.origin}/events/b`, cfg);
  assert.equal(stillThere.found, true);
  assert.equal(stillThere.cancelled, false);
  assert.equal(stillThere.removed, false);

  // CLI inspect smoke test
  const cliInspect = runCli(['--state', tmp.statePath, '--now', '2026-12-26T12:00:00Z', 'inspect', `${server.origin}/events/b`]);
  assert.equal(cliInspect.ok, true);
  assert.equal(cliInspect.found, true);
  assert.equal(cliInspect.eventId, `${server.origin}/events/b`);
});
