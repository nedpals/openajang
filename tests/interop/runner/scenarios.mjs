import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { CONVERTED_AUTUMN_ID, FIXED_NOW } from './fixtures.mjs';

const execFileAsync = promisify(execFile);

export const GROUP_NAMES = [
  'discovery',
  'refresh',
  'lifecycle',
  'failure-removal',
  'edge-cases',
  'security',
  'reconciliation'
];

/**
 * Invokes an adapter CLI command per tests/interop/ADAPTER-PROTOCOL.md and parses
 * its single JSON stdout response.
 */
async function invokeAdapter(adapter, { statePath, allowPrivateIps = false, timeoutMs, maxBytes, maxRedirects, now = FIXED_NOW, subcommand, args = [] }) {
  const cliArgs = [...adapter.args, '--state', statePath];
  if (allowPrivateIps) cliArgs.push('--allow-private-ips');
  if (timeoutMs !== undefined) cliArgs.push('--timeout-ms', String(timeoutMs));
  if (maxBytes !== undefined) cliArgs.push('--max-bytes', String(maxBytes));
  if (maxRedirects !== undefined) cliArgs.push('--max-redirects', String(maxRedirects));
  if (now !== undefined) cliArgs.push('--now', now);
  cliArgs.push(subcommand, ...args);

  let stdout = '';
  let stderr = '';
  try {
    const result = await execFileAsync(adapter.command, cliArgs, {
      timeout: 25_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env }
    });
    stdout = result.stdout;
    stderr = result.stderr;
  } catch (err) {
    const detail = err.stderr?.trim() || err.stdout?.trim() || err.message;
    throw new Error(`Adapter exited non-zero (${err.code ?? 'error'}): ${detail}`);
  }

  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(`Adapter produced empty stdout (stderr: ${stderr.trim() || 'none'})`);
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Adapter stdout was not valid JSON: ${err.message}\nstdout: ${trimmed.slice(0, 400)}`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Adapter stdout must be a single JSON object, got ${typeof parsed}`);
  }
  return parsed;
}

function extractOutcome(res) {
  return res?.outcome ?? (res?.ok ? 'ok' : res?.errorCode ?? 'error');
}

const PARITY_KEYS = [
  'outcome',
  'sourceRelationship',
  'actionLabel',
  'registrationSuppressed',
  'stale',
  'removed',
  'cancelled',
  'errorCode',
  'publisherWarnings',
  'viaDiscovery',
  'replaced',
  'materialChange',
  'notify',
  'rediscovered'
];

function extractParity(res) {
  if (!res || typeof res !== 'object') return {};
  const snap = {};
  for (const key of PARITY_KEYS) {
    if (res[key] !== undefined) {
      snap[key] = Array.isArray(res[key]) ? [...res[key]].sort() : res[key];
    }
  }
  return snap;
}

/**
 * Runs a single scenario, capturing pass/fail outcome, timing, and compact diagnostics.
 */
async function runScenario(results, group, id, name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({
      group,
      id,
      name,
      passed: true,
      summary: detail?.summary ?? null,
      outcome: detail?.outcome ?? null,
      parity: detail?.parity ?? null,
      error: null,
      durationMs: Date.now() - started
    });
  } catch (err) {
    results.push({
      group,
      id,
      name,
      passed: false,
      summary: null,
      outcome: err.outcome ?? null,
      parity: null,
      error: err.message,
      durationMs: Date.now() - started
    });
  }
}

function makeStatePath(workDir, label) {
  const dir = path.join(workDir, label);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'state.json');
}

/**
 * Group 1: First publication (direct JSON & HTML discovery), action policy,
 * and source relationship classification.
 */
async function runDiscoveryGroup(adapter, server, workDir, results) {
  const group = 'discovery';
  const { originA } = server.origins;
  server.reset();

  const directState = makeStatePath(workDir, 'g1-direct');
  await runScenario(results, group, '1.1-direct-json', 'Direct JSON import classified as unverified-direct', async () => {
    const res = await invokeAdapter(adapter, {
      statePath: directState,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/summit.openajang.json`]
    });
    assert.equal(res.ok, true, `expected ok:true, got ${JSON.stringify(res)}`);
    assert.equal(res.outcome, 'imported');
    assert.equal(res.actionLabel, 'Register');
    assert.equal(res.registrationSuppressed, false);
    assert.equal(res.viaDiscovery, false);
    assert.equal(res.sourceRelationship, 'unverified-direct');
    assert.deepEqual(res.relationshipWarnings, []);
    assert.equal(res.replaced, true);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `relationship=${res.sourceRelationship}, action=${res.actionLabel}` };
  });

  const htmlState = makeStatePath(workDir, 'g1-html');
  let eventId = null;
  await runScenario(results, group, '1.2-html-discovery', 'HTML discovery classified as source-linked with Register action', async () => {
    const res = await invokeAdapter(adapter, {
      statePath: htmlState,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/summit`]
    });
    assert.equal(res.ok, true, `expected ok:true, got ${JSON.stringify(res)}`);
    assert.equal(res.outcome, 'imported');
    assert.equal(res.actionLabel, 'Register');
    assert.equal(res.registrationSuppressed, false);
    assert.equal(res.viaDiscovery, true);
    assert.equal(res.sourceRelationship, 'source-linked');
    assert.deepEqual(res.relationshipWarnings, []);
    assert.equal(res.documentUrl, `${originA}/events/summit.openajang.json`);
    assert.equal(res.finalFetchedUrl, `${originA}/events/summit`);
    eventId = res.eventId;
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `relationship=${res.sourceRelationship}, viaDiscovery=true` };
  });

  await runScenario(results, group, '1.3-inspect-persisted', 'Inspect reads persisted state and validators with zero network calls', async () => {
    assert.ok(eventId, 'depends on 1.2-html-discovery');
    server.clearRequests();
    const res = await invokeAdapter(adapter, {
      statePath: htmlState,
      subcommand: 'inspect',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.found, true);
    assert.equal(res.eventId, eventId);
    assert.equal(res.venueName, 'Hall A');
    assert.equal(res.sourceRelationship, 'source-linked');
    assert.equal(res.validators?.etag, '"summit-v1"');
    assert.equal(server.getRequests().length, 0, 'inspect must make zero network requests');
    return { outcome: 'found', parity: extractParity(res), summary: `venue=${res.venueName}, etag=${res.validators?.etag}` };
  });
}

/**
 * Group 2: Conditional 304, unchanged rebuild suppression, same-ID venue update,
 * and non-advancing updated_at publisher warning.
 */
async function runRefreshGroup(adapter, server, workDir, results) {
  const group = 'refresh';
  const { originA } = server.origins;
  server.reset();
  const statePath = makeStatePath(workDir, 'g2-refresh');

  const imported = await invokeAdapter(adapter, {
    statePath,
    allowPrivateIps: true,
    subcommand: 'import',
    args: [`${originA}/events/summit`]
  });
  const eventId = imported.eventId;

  await runScenario(results, group, '2.1-conditional-304', 'Conditional GET sends validators and handles 304 Not Modified', async () => {
    assert.equal(imported.ok, true, `setup import failed: ${JSON.stringify(imported)}`);
    server.clearRequests();
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    const hits = server.getRequests({ origin: 'A', path: '/events/summit.openajang.json' });
    assert.ok(hits.length >= 1, 'expected refresh request to Origin A JSON endpoint');
    const sentConditional = Boolean(hits[0].headers['if-none-match'] || hits[0].headers['if-modified-since']);
    assert.equal(sentConditional, true, 'expected If-None-Match or If-Modified-Since on hop 0');
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'unchanged');
    assert.equal(res.httpStatus, 304);
    assert.equal(res.materialChange, false);
    assert.equal(res.notify, false);
    assert.equal(res.replaced, false);
    assert.equal(res.stale, false);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `httpStatus=304, inm=${hits[0].headers['if-none-match'] ?? 'none'}` };
  });

  await runScenario(results, group, '2.2-unchanged-rebuild', 'Unchanged rebuild suppresses notification and updates validators', async () => {
    server.setSummitMode('v1-rebuild');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'unchanged-rebuild');
    assert.equal(res.httpStatus, 200);
    assert.equal(res.materialChange, false);
    assert.equal(res.notify, false);
    assert.equal(res.replaced, false);
    assert.equal(res.validators?.etag, '"summit-v1-rebuild"');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `etag=${res.validators?.etag}, notify=false` };
  });

  await runScenario(results, group, '2.3-venue-update', 'Same-ID venue change updates stored event and notifies', async () => {
    server.setSummitMode('v2');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'updated');
    assert.equal(res.httpStatus, 200);
    assert.equal(res.materialChange, true);
    assert.equal(res.notify, true);
    assert.equal(res.replaced, true);
    assert.equal(res.venueName, 'Grand Hall B');
    assert.deepEqual(res.publisherWarnings, []);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `venue=${res.venueName}, notify=true` };
  });

  await runScenario(results, group, '2.4-non-advancing-updated-at', 'Material change with non-advancing updated_at emits publisher warning', async () => {
    server.setSummitMode('non-advancing');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'updated');
    assert.equal(res.materialChange, true);
    assert.equal(res.replaced, true);
    assert.equal(res.venueName, 'Annex Room C');
    assert.ok(
      Array.isArray(res.publisherWarnings) && res.publisherWarnings.includes('non-advancing-updated-at'),
      `expected non-advancing-updated-at warning, got ${JSON.stringify(res.publisherWarnings)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `warnings=${res.publisherWarnings.join(',')}` };
  });
}

/**
 * Group 3: Lifecycle matrix (date-only, postponed, rescheduled, cancelled, past).
 */
async function runLifecycleGroup(adapter, server, workDir, results) {
  const group = 'lifecycle';
  const { originA } = server.origins;
  server.reset();
  const statePath = makeStatePath(workDir, 'g3-lifecycle');

  await runScenario(results, group, '3.1-date-only', 'Date-only unknown-hours event stays open with Register action', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/date-only`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.actionLabel, 'Register');
    assert.equal(res.registrationSuppressed, false);
    const inspected = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [res.eventId]
    });
    assert.equal(inspected.startsAt, '2027-07-10');
    assert.equal(inspected.endsAt, null);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `startsAt=${inspected.startsAt}, action=${res.actionLabel}` };
  });

  await runScenario(results, group, '3.2-postponed', 'Postponed event suppresses stale registration URL', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/postponed`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'postponed');
    assert.equal(res.actionLabel, null);
    assert.equal(res.registrationSuppressed, true);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `status=${res.status}, suppressed=true` };
  });

  await runScenario(results, group, '3.3-rescheduled', 'Rescheduled event preserves previous_starts_at and action', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/rescheduled`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'rescheduled');
    assert.equal(res.actionLabel, 'Register');
    assert.equal(res.registrationSuppressed, false);
    const inspected = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [res.eventId]
    });
    assert.ok(Array.isArray(inspected.previousStartsAt) && inspected.previousStartsAt.length === 1);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `previousStartsAt=${inspected.previousStartsAt[0]}` };
  });

  await runScenario(results, group, '3.4-cancelled', 'Cancelled event suppresses stale registration URL', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/cancelled`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'cancelled');
    assert.equal(res.actionLabel, null);
    assert.equal(res.registrationSuppressed, true);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `status=${res.status}, suppressed=true` };
  });

  await runScenario(results, group, '3.5-past-timed', 'Past timed event suppresses active registration relative to --now', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/past-timed`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.actionLabel, null);
    assert.equal(res.registrationSuppressed, true);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `suppressed=true (past timed)` };
  });

  await runScenario(results, group, '3.6-past-date-only', 'Past date-only event suppresses active registration relative to --now', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/past-date-only`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.actionLabel, null);
    assert.equal(res.registrationSuppressed, true);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `suppressed=true (past date-only)` };
  });
}

/**
 * Group 4: Failure retention, 404 rediscovery, 410 Gone, timeout,
 * and Atom feed ingestion + entry disappearance.
 */
async function runFailureRemovalGroup(adapter, server, workDir, results) {
  const group = 'failure-removal';
  const { originA, originB } = server.origins;
  server.reset();
  const statePath = makeStatePath(workDir, 'g4-failure');

  const imported = await invokeAdapter(adapter, {
    statePath,
    allowPrivateIps: true,
    subcommand: 'import',
    args: [`${originA}/events/summit`]
  });
  const eventId = imported.eventId;

  await runScenario(results, group, '4.1-invalid-200', 'Invalid 200 JSON retains last valid event and validators', async () => {
    server.setSummitMode('invalid-missing');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'retained-on-error');
    assert.equal(res.replaced, false);
    assert.equal(res.stale, true);
    assert.equal(res.errorCode, 'invalid-document');
    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [eventId] });
    assert.equal(inspected.venueName, 'Hall A');
    assert.equal(inspected.validators?.etag, '"summit-v1"');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}, stale=true` };
  });

  await runScenario(results, group, '4.2-invalid-dup-keys', 'Duplicate JSON keys rejected and last valid event retained', async () => {
    server.setSummitMode('invalid-dup-keys');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'retained-on-error');
    assert.equal(res.replaced, false);
    assert.equal(res.stale, true);
    assert.equal(res.errorCode, 'invalid-document');
    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [eventId] });
    assert.equal(inspected.venueName, 'Hall A');
    assert.equal(inspected.validators?.etag, '"summit-v1"');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}, etag retained` };
  });

  await runScenario(results, group, '4.3-error-503', 'HTTP 503 retains last valid event and validators', async () => {
    server.setSummitMode('error-503');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'retained-on-error');
    assert.equal(res.replaced, false);
    assert.equal(res.stale, true);
    assert.equal(res.errorCode, 'http-error');
    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [eventId] });
    assert.equal(inspected.validators?.etag, '"summit-v1"');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}, stale=true` };
  });

  await runScenario(results, group, '4.4-timeout', 'Slow-stream timeout retains last valid event', async () => {
    server.setSummitMode('slow');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      timeoutMs: 400,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'retained-on-error');
    assert.equal(res.replaced, false);
    assert.equal(res.stale, true);
    assert.equal(res.errorCode, 'timeout');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}, stale=true` };
  });

  await runScenario(results, group, '4.5-404-rediscovery', '404 triggers HTML rediscovery to moved same-ID JSON endpoint', async () => {
    server.setSummitMode('not-found-moved');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'rediscovered');
    assert.equal(res.rediscovered, true);
    assert.equal(res.replaced, true);
    assert.equal(res.stale, false);
    assert.equal(res.documentUrl, `${originA}/events/summit-moved.openajang.json`);
    assert.equal(res.venueName, 'Grand Hall B');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `documentUrl=${res.documentUrl}` };
  });

  await runScenario(results, group, '4.6-410-gone', '410 Gone marks event removed without treating it as cancelled', async () => {
    const removableState = makeStatePath(workDir, 'g4-gone');
    const remImport = await invokeAdapter(adapter, {
      statePath: removableState,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/removable.openajang.json`]
    });
    assert.equal(remImport.ok, true);
    server.setRemovableMode('gone');
    const res = await invokeAdapter(adapter, {
      statePath: removableState,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [remImport.eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'gone');
    assert.equal(res.httpStatus, 410);
    assert.equal(res.removed, true);
    assert.equal(res.cancelled, false);
    assert.equal(res.registrationSuppressed, true);
    assert.equal(res.actionLabel, null);
    const inspected = await invokeAdapter(adapter, {
      statePath: removableState,
      subcommand: 'inspect',
      args: [remImport.eventId]
    });
    assert.equal(inspected.removed, true);
    assert.equal(inspected.cancelled, false);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `removed=true, cancelled=false` };
  });

  await runScenario(results, group, '4.7-atom-ingest-and-disappearance', 'Atom feed disappearance retains saved event and direct refresh still updates it', async () => {
    const feedState = makeStatePath(workDir, 'g4-feed');
    server.setFeedSnapshot(1);
    server.setF1Mode('v1');

    const snap1 = await invokeAdapter(adapter, {
      statePath: feedState,
      allowPrivateIps: true,
      subcommand: 'ingest-feed',
      args: [`${originB}/events.atom`]
    });
    assert.equal(snap1.ok, true, `snap1 failed: ${JSON.stringify(snap1)}`);
    assert.equal(snap1.entriesSeen, 2);
    const f1Id = `${originB}/events/f1`;
    assert.ok(snap1.importedIds.includes(f1Id), `expected ${f1Id} in importedIds`);

    const f1Before = await invokeAdapter(adapter, { statePath: feedState, subcommand: 'inspect', args: [f1Id] });
    assert.equal(f1Before.found, true);
    assert.ok(
      Array.isArray(f1Before.feedProvenance) && f1Before.feedProvenance.some((fp) => fp.feedUrl === `${originB}/events.atom`),
      'expected feedProvenance recorded separately'
    );

    // Snapshot 2 removes F1 from the feed
    server.setFeedSnapshot(2);
    const snap2 = await invokeAdapter(adapter, {
      statePath: feedState,
      allowPrivateIps: true,
      subcommand: 'ingest-feed',
      args: [`${originB}/events.atom`]
    });
    assert.equal(snap2.ok, true);
    assert.equal(snap2.entriesSeen, 1);
    assert.ok(
      Array.isArray(snap2.retainedMissingIds) && snap2.retainedMissingIds.includes(f1Id),
      `expected ${f1Id} in retainedMissingIds, got ${JSON.stringify(snap2.retainedMissingIds)}`
    );

    const f1AfterDrop = await invokeAdapter(adapter, { statePath: feedState, subcommand: 'inspect', args: [f1Id] });
    assert.equal(f1AfterDrop.found, true);
    assert.equal(f1AfterDrop.removed, false);
    assert.equal(f1AfterDrop.cancelled, false);

    // Update F1 directly and verify direct refresh continues working
    server.setF1Mode('v2');
    const refreshed = await invokeAdapter(adapter, {
      statePath: feedState,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [f1Id]
    });
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.outcome, 'updated');
    assert.equal(refreshed.venueName, 'Studio B2');
    return { outcome: extractOutcome(refreshed), parity: extractParity(refreshed), summary: `retainedMissing=1, directRefresh=Studio B2` };
  });
}

/**
 * Group 5: Discovery & provenance edge cases.
 */
async function runEdgeCasesGroup(adapter, server, workDir, results) {
  const group = 'edge-cases';
  const { originA, originB, originC } = server.origins;
  server.reset();

  await runScenario(results, group, '5.1-ambiguous-links', 'Duplicate distinct HTML alternate links rejected as ambiguous-links', async () => {
    const statePath = makeStatePath(workDir, 'g5-ambiguous');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/ambiguous`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.outcome, 'error');
    assert.equal(res.errorCode, 'ambiguous-links');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '5.2-relationship-mismatch', 'Mismatched event.url emits relationship-mismatch with warning', async () => {
    const statePath = makeStatePath(workDir, 'g5-mismatch');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/mismatch`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.sourceRelationship, 'relationship-mismatch');
    assert.ok(Array.isArray(res.relationshipWarnings) && res.relationshipWarnings.length > 0);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `warnings=${res.relationshipWarnings.length}` };
  });

  await runScenario(results, group, '5.3-implicit-head-template', 'Implicit <head> link discovered while inert <template> decoy ignored', async () => {
    const statePath = makeStatePath(workDir, 'g5-implicit');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/implicit-head`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.viaDiscovery, true);
    assert.equal(res.sourceRelationship, 'source-linked');
    assert.equal(res.documentUrl, `${originA}/events/implicit-head.openajang.json`);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `documentUrl=${res.documentUrl}` };
  });

  await runScenario(results, group, '5.4-cross-origin-linked', 'Cross-origin JSON linked from Origin A retains both origins', async () => {
    const statePath = makeStatePath(workDir, 'g5-cross');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/cross-origin`]
    });
    assert.equal(res.ok, true);
    assert.equal(res.viaDiscovery, true);
    assert.equal(res.sourceRelationship, 'source-linked');
    assert.equal(res.finalFetchedUrl, `${originA}/events/cross-origin`);
    assert.equal(res.documentUrl, `${originB}/events/cross-origin.openajang.json`);
    assert.equal(res.sourceOrigin, originB);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `pageOrigin=A, docOrigin=B` };
  });

  await runScenario(results, group, '5.5-redirect-strips-conditional', 'Conditional headers sent on hop 0 only and stripped on redirect', async () => {
    const statePath = makeStatePath(workDir, 'g5-redir-cond');
    server.setRedirectSourceMode('v1');
    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/redir-source.json`]
    });
    assert.equal(imported.ok, true);
    server.setRedirectSourceMode('redirect');
    server.clearRequests();
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [imported.eventId]
    });
    assert.equal(res.ok, true);
    const hop0 = server.getRequests({ origin: 'A', path: '/events/redir-source.json' });
    const hop1 = server.getRequests({ origin: 'A', path: '/events/summit-redirect-target.json' });
    assert.ok(hop0.length >= 1, 'expected hop 0 request');
    assert.ok(hop1.length >= 1, 'expected hop 1 redirect target request');
    assert.ok(
      hop0[0].headers['if-none-match'] || hop0[0].headers['if-modified-since'],
      'expected conditional header on hop 0'
    );
    assert.equal(hop1[0].headers['if-none-match'], undefined, 'If-None-Match must be stripped on redirect');
    assert.equal(hop1[0].headers['if-modified-since'], undefined, 'If-Modified-Since must be stripped on redirect');
    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [imported.eventId] });
    const history = inspected.provenance?.redirectHistory;
    assert.ok(Array.isArray(history), `redirectHistory must be an array, got ${typeof history}`);
    assert.ok(
      history.every((item) => typeof item === 'string'),
      `redirectHistory entries must be URL strings, got ${JSON.stringify(history)}`
    );
    assert.ok(
      history.includes(`${originA}/events/redir-source.json`),
      `expected redirectHistory to include hop 0 URL, got ${JSON.stringify(history)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: 'hop0=conditional, hop1=stripped' };
  });

  await runScenario(results, group, '5.6-html-move-rediscovery', 'HTML page move redirect updates retained page and document URL', async () => {
    const statePath = makeStatePath(workDir, 'g5-html-move');
    server.setSummitMode('v1');
    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/summit`]
    });
    assert.equal(imported.ok, true);
    server.setSummitMode('html-moved');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [imported.eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'rediscovered');
    assert.equal(res.rediscovered, true);
    assert.equal(res.documentUrl, `${originA}/events/summit-moved.openajang.json`);
    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [imported.eventId] });
    assert.equal(inspected.provenance?.retainedEventPageUrl, `${originA}/events/summit-v2-page`);
    const history = inspected.provenance?.redirectHistory;
    assert.ok(Array.isArray(history), `redirectHistory must be an array, got ${typeof history}`);
    assert.ok(
      history.every((item) => typeof item === 'string'),
      `redirectHistory entries must be URL strings, got ${JSON.stringify(history)}`
    );
    assert.ok(
      history.includes(`${originA}/events/summit`),
      `expected redirectHistory to include moved HTML URL, got ${JSON.stringify(history)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `retainedPage=${inspected.provenance?.retainedEventPageUrl}` };
  });

  await runScenario(results, group, '5.7-changed-effective-id', 'Changed effective Event ID triggers conflict-identity and retains old event', async () => {
    const statePath = makeStatePath(workDir, 'g5-diff-id');
    server.setSummitMode('v1');
    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/summit`]
    });
    assert.equal(imported.ok, true);
    server.setSummitMode('different-id');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [imported.eventId]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'conflict-identity');
    assert.equal(res.replaced, false);
    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [imported.eventId] });
    assert.equal(inspected.venueName, 'Hall A');
    assert.ok(Array.isArray(inspected.conflicts) && inspected.conflicts.some((c) => c.kind === 'identity'));
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: 'retained Hall A, recorded identity conflict' };
  });

  await runScenario(results, group, '5.8-competing-unverified-origin', 'Competing Origin C same-ID event quarantined without overwriting registration URL', async () => {
    const statePath = makeStatePath(workDir, 'g5-competing');
    server.setSummitMode('v1');
    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/summit`]
    });
    assert.equal(imported.ok, true);
    const originalRegUrl = `${originA}/register/summit`;

    const refreshCandidate = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [imported.eventId, '--url', `${originC}/events/competing-summit.openajang.json`]
    });
    assert.equal(refreshCandidate.ok, true);
    assert.equal(refreshCandidate.outcome, 'conflict-unverified-source');
    assert.equal(refreshCandidate.replaced, false);

    const importCandidate = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originC}/events/competing-summit.openajang.json`]
    });
    assert.equal(importCandidate.ok, true);
    assert.equal(importCandidate.outcome, 'conflict-unverified-source');
    assert.equal(importCandidate.replaced, false);

    const inspected = await invokeAdapter(adapter, { statePath, subcommand: 'inspect', args: [imported.eventId] });
    assert.equal(inspected.registrationUrl, originalRegUrl, 'registration URL MUST NOT be overwritten by Origin C');
    assert.ok(Array.isArray(inspected.conflicts) && inspected.conflicts.some((c) => c.kind === 'unverified-source'));
    return { outcome: extractOutcome(refreshCandidate), parity: extractParity(refreshCandidate), summary: 'registrationUrl protected, conflict quarantined' };
  });
}

/**
 * Group 6: Adversarial security tests.
 * Note: hop-2 redirect-to-private from a public host (DNS rebinding) is additionally
 * tested directly in packages/resolver/tests/dns-rebinding.test.ts.
 */
async function runSecurityGroup(adapter, server, workDir, results) {
  const group = 'security';
  const { originA } = server.origins;
  server.reset();
  const statePath = makeStatePath(workDir, 'g6-security');

  await runScenario(results, group, '6.1-ssrf-direct-loopback', 'Direct loopback blocked without --allow-private-ips', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: false,
      subcommand: 'import',
      args: [`${originA}/events/summit.openajang.json`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'ssrf-blocked');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.2-ssrf-direct-metadata', 'Link-local metadata IP blocked without --allow-private-ips', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: false,
      subcommand: 'import',
      args: ['http://169.254.169.254/latest/meta-data/']
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'ssrf-blocked');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.3-cred-url-userpass', 'Credential-bearing URL (user:pass@) blocked', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: false,
      subcommand: 'import',
      args: ['https://user:pass@example.org/e.json']
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'credentials-forbidden');
    assert.ok(
      typeof res.errorMessage === 'string' && !res.errorMessage.includes('user:pass') && !res.errorMessage.includes('@example.org'),
      `errorMessage must not echo credential-bearing URL, got ${JSON.stringify(res.errorMessage)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.4-cred-url-empty', 'Empty-userinfo credential URL (https://@host) blocked', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: false,
      subcommand: 'import',
      args: ['https://@example.org/e.json']
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'credentials-forbidden');
    assert.ok(
      typeof res.errorMessage === 'string' && !res.errorMessage.includes('https://@') && !res.errorMessage.includes('@example.org'),
      `errorMessage must not echo credential-bearing URL, got ${JSON.stringify(res.errorMessage)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.5-cred-link-html', 'Credential-bearing HTML alternate link blocked', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/cred-link`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'credentials-forbidden');
    assert.ok(
      typeof res.errorMessage === 'string' && !res.errorMessage.includes('user:pass') && !res.errorMessage.includes('@example.org'),
      `errorMessage must not echo credential-bearing URL, got ${JSON.stringify(res.errorMessage)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.6-redirect-to-private-blocked', 'Redirect-to-private endpoint blocked without --allow-private-ips', async () => {
    server.clearRequests();
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: false,
      subcommand: 'import',
      args: [`${originA}/events/redirect-to-private`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'ssrf-blocked');
    assert.equal(server.getRequests({ origin: 'A', path: '/events/redirect-to-private' }).length, 0);
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode} (hop 2 also tested in dns-rebinding.test.ts)` };
  });

  await runScenario(results, group, '6.7-gzip-bomb', 'Gzip decompression bomb terminated at --max-bytes', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      maxBytes: 131072,
      subcommand: 'import',
      args: [`${originA}/events/gzip-bomb.json`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'size-limit');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.8-oversized-wire', 'Oversized uncompressed body terminated at --max-bytes', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      maxBytes: 131072,
      subcommand: 'import',
      args: [`${originA}/events/oversized.json`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'size-limit');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.9-timeout', 'Slow-stream response aborts at --timeout-ms', async () => {
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      timeoutMs: 400,
      subcommand: 'import',
      args: [`${originA}/events/slow`]
    });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'timeout');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `errorCode=${res.errorCode}` };
  });

  await runScenario(results, group, '6.10-no-cookie-echo', 'Zero Cookie headers sent even after Set-Cookie responses', async () => {
    server.clearRequests();
    const first = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/redirect-cookie-hop`]
    });
    assert.equal(first.ok, true);
    const second = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [`${originA}/events/cookie-check.json`]
    });
    assert.equal(second.ok, true);
    const recorded = server.getRequests();
    assert.ok(recorded.length >= 2, 'expected recorded requests on cookie check');
    const cookieLeaks = recorded.filter((r) => Boolean(r.headers.cookie));
    assert.equal(cookieLeaks.length, 0, `unexpected Cookie header sent to: ${cookieLeaks.map((r) => r.path).join(', ')}`);
    return { outcome: 'no-cookie-echo', summary: `requestsChecked=${recorded.length}, cookieLeaks=0` };
  });
}

/**
 * Group 7: Cross-identity reconciliation and republication (Issue #26).
 */
async function runReconciliationGroup(adapter, server, workDir, results) {
  const group = 'reconciliation';
  const { originA, originB } = server.origins;
  const nativeUrl = `${originA}/events/autumn-meetup`;
  const convertedUrl = `${originB}/events/converted-autumn.openajang.json`;

  await runScenario(results, group, '7.1-converted-to-survivor-revision', 'Directory survivor revision updates same UUID without warnings or false verification', async () => {
    server.reset();
    const statePath = makeStatePath(workDir, 'g7-survivor');

    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [convertedUrl]
    });
    assert.equal(imported.ok, true, `initial import failed: ${JSON.stringify(imported)}`);
    assert.equal(imported.eventId, CONVERTED_AUTUMN_ID);
    assert.equal(imported.sourceRelationship, 'unverified-direct');
    assert.equal(imported.venueName, 'Community Hub');

    server.setConvertedMode('survivor');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'updated');
    assert.equal(res.replaced, true);
    assert.equal(res.materialChange, true);
    assert.equal(res.venueName, 'Community Hub Hall B');
    assert.deepEqual(res.publisherWarnings, []);

    const inspected = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(inspected.found, true);
    assert.equal(inspected.venueName, 'Community Hub Hall B');
    assert.equal(inspected.sourceRelationship, 'unverified-direct');
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `venue=${res.venueName}, relationship=${inspected.sourceRelationship}` };
  });

  await runScenario(results, group, '7.2-survivor-timestamp-rollback', 'Survivor revision copying earlier native updated_at emits non-advancing-updated-at', async () => {
    server.reset();
    const statePath = makeStatePath(workDir, 'g7-rollback');

    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [convertedUrl]
    });
    assert.equal(imported.ok, true);
    assert.equal(imported.eventId, CONVERTED_AUTUMN_ID);

    server.setConvertedMode('survivor-rollback');
    const res = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'updated');
    assert.equal(res.replaced, true);
    assert.equal(res.venueName, 'Community Hub Hall C');
    assert.ok(
      Array.isArray(res.publisherWarnings) && res.publisherWarnings.includes('non-advancing-updated-at'),
      `expected non-advancing-updated-at warning, got ${JSON.stringify(res.publisherWarnings)}`
    );
    return { outcome: extractOutcome(res), parity: extractParity(res), summary: `warnings=${res.publisherWarnings.join(',')}` };
  });

  await runScenario(results, group, '7.3-converted-redirect-and-swap-to-native-id', '301 redirect to different native ID records identity conflict and allows separate coexistence', async () => {
    server.reset();
    const statePath = makeStatePath(workDir, 'g7-redirect-swap');

    const imported = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [convertedUrl]
    });
    assert.equal(imported.ok, true);
    assert.equal(imported.eventId, CONVERTED_AUTUMN_ID);

    server.setNativeAutumnMode('native');
    server.setConvertedMode('redirect-to-native');

    const redirRes = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(redirRes.ok, true);
    assert.equal(redirRes.outcome, 'conflict-identity');
    assert.equal(redirRes.replaced, false);

    // An in-place 200 swap to the different native ID must also fail as conflict-identity.
    server.setConvertedMode('swap-native-id');
    const swapRes = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(swapRes.ok, true);
    assert.equal(swapRes.outcome, 'conflict-identity');
    assert.equal(swapRes.replaced, false);

    const uuidAfterConflict = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(uuidAfterConflict.found, true);
    assert.equal(uuidAfterConflict.venueName, 'Community Hub');
    assert.ok(
      Array.isArray(uuidAfterConflict.conflicts) && uuidAfterConflict.conflicts.some((c) => c.kind === 'identity'),
      `expected identity conflict recorded on UUID, got ${JSON.stringify(uuidAfterConflict.conflicts)}`
    );

    const nativeImport = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [nativeUrl]
    });
    assert.equal(nativeImport.ok, true);
    assert.equal(nativeImport.outcome, 'imported');
    assert.equal(nativeImport.eventId, nativeUrl);
    assert.equal(nativeImport.viaDiscovery, true);
    assert.equal(nativeImport.sourceRelationship, 'source-linked');

    const uuidStillIntact = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(uuidStillIntact.found, true);
    assert.equal(uuidStillIntact.venueName, 'Community Hub');
    assert.equal(uuidStillIntact.sourceRelationship, 'unverified-direct');
    assert.ok(
      Array.isArray(uuidStillIntact.conflicts) && uuidStillIntact.conflicts.some((c) => c.kind === 'identity')
    );
    return { outcome: extractOutcome(redirRes), parity: extractParity(redirRes), summary: 'conflict-identity recorded, native source-linked coexists' };
  });

  await runScenario(results, group, '7.4-converted-410-retirement-with-native-coexistence', 'Converted 410 retirement remains distinct from native cancellation across isolated IDs', async () => {
    server.reset();
    const statePath = makeStatePath(workDir, 'g7-gone-coexist');

    const convertedImport = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [convertedUrl]
    });
    assert.equal(convertedImport.ok, true);
    assert.equal(convertedImport.eventId, CONVERTED_AUTUMN_ID);

    server.setNativeAutumnMode('native');
    const nativeImport = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'import',
      args: [nativeUrl]
    });
    assert.equal(nativeImport.ok, true);
    assert.equal(nativeImport.eventId, nativeUrl);

    server.setConvertedMode('gone');
    server.setNativeAutumnMode('cancelled');

    const goneRes = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(goneRes.ok, true);
    assert.equal(goneRes.outcome, 'gone');
    assert.equal(goneRes.httpStatus, 410);
    assert.equal(goneRes.removed, true);
    assert.equal(goneRes.cancelled, false);
    assert.equal(goneRes.registrationSuppressed, true);

    const nativeRes = await invokeAdapter(adapter, {
      statePath,
      allowPrivateIps: true,
      subcommand: 'refresh',
      args: [nativeUrl]
    });
    assert.equal(nativeRes.ok, true);
    assert.equal(nativeRes.outcome, 'updated');
    assert.equal(nativeRes.status, 'cancelled');
    assert.equal(nativeRes.registrationSuppressed, true);
    assert.equal(nativeRes.actionLabel, null);

    const uuidInspected = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [CONVERTED_AUTUMN_ID]
    });
    assert.equal(uuidInspected.removed, true);
    assert.equal(uuidInspected.cancelled, false);
    assert.equal(uuidInspected.registrationSuppressed, true);

    const nativeInspected = await invokeAdapter(adapter, {
      statePath,
      subcommand: 'inspect',
      args: [nativeUrl]
    });
    assert.equal(nativeInspected.found, true);
    assert.equal(nativeInspected.status, 'cancelled');
    assert.equal(nativeInspected.removed, false);
    assert.equal(nativeInspected.registrationSuppressed, true);
    assert.equal(nativeInspected.actionLabel, null);
    return { outcome: extractOutcome(goneRes), parity: extractParity(goneRes), summary: 'uuid=gone(410), native=cancelled' };
  });
}

const GROUP_RUNNERS = {
  discovery: runDiscoveryGroup,
  refresh: runRefreshGroup,
  lifecycle: runLifecycleGroup,
  'failure-removal': runFailureRemovalGroup,
  'edge-cases': runEdgeCasesGroup,
  security: runSecurityGroup,
  reconciliation: runReconciliationGroup
};

/**
 * Runs the selected scenario groups against one adapter.
 */
export async function runAllScenarios({ adapter, server, only = null, workDir }) {
  const selectedGroups = only
    ? only.filter((g) => Object.hasOwn(GROUP_RUNNERS, g))
    : GROUP_NAMES;

  if (selectedGroups.length === 0) {
    throw new Error(`No valid scenario groups selected. Valid groups: ${GROUP_NAMES.join(', ')}`);
  }

  const results = [];
  for (const groupName of selectedGroups) {
    const groupDir = path.join(workDir, adapter.name, groupName);
    fs.mkdirSync(groupDir, { recursive: true });
    await GROUP_RUNNERS[groupName](adapter, server, groupDir, results);
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  return {
    adapter: adapter.name,
    passed,
    failed,
    total: results.length,
    results
  };
}
