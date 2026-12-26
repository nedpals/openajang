import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSafe } from '../packages/core/dist/index.js';
import { refreshOpenAjang, resolveOpenAjang } from '../packages/resolver/dist/node.js';

const DEFAULT_BASE_URL = 'https://openajang.nedpals.xyz';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = {
    baseUrl: DEFAULT_BASE_URL,
    eventUrl: null,
    strictFixture: false,
    json: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--strict-fixture') {
      args.strictFixture = true;
    } else if (arg === '--json') {
      args.json = true;
    } else if (arg === '--base-url') {
      args.baseUrl = argv[++i];
      if (!args.baseUrl) throw new Error('--base-url requires a URL argument');
    } else if (arg.startsWith('--base-url=')) {
      args.baseUrl = arg.slice('--base-url='.length);
    } else if (arg === '--event-url') {
      args.eventUrl = argv[++i];
      if (!args.eventUrl) throw new Error('--event-url requires a URL argument');
    } else if (arg.startsWith('--event-url=')) {
      args.eventUrl = arg.slice('--event-url='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  args.baseUrl = args.baseUrl.replace(/\/+$/, '');
  return args;
}

const LIVE_TIMEOUT_MS = 15_000;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isJsonContentType(value) {
  if (!value) return false;
  const mediaType = value.split(';', 1)[0].trim().toLowerCase();
  return mediaType === 'application/json' || mediaType.endsWith('+json');
}

function requiresHttps(urlString) {
  return new URL(urlString).protocol === 'https:';
}

function checkResult(name, status, details) {
  return { name, status, ...details };
}

async function checkSchema(baseUrl) {
  const url = `${baseUrl}/schema/0.1/event.json`;
  const localPath = path.join(repo, 'schema/0.1/event.json');
  const localBytes = await readFile(localPath);
  const localHash = sha256(localBytes);

  const res = await fetch(url, {
    headers: { Accept: 'application/schema+json, application/json;q=0.9' },
    signal: AbortSignal.timeout(LIVE_TIMEOUT_MS)
  });
  const contentType = res.headers.get('content-type') ?? '';
  const acao = res.headers.get('access-control-allow-origin') ?? '';
  const etag = res.headers.get('etag');
  const lastModified = res.headers.get('last-modified');
  const liveBytes = new Uint8Array(await res.arrayBuffer());
  const liveHash = sha256(liveBytes);

  const issues = [];
  if (res.status !== 200) issues.push(`expected HTTP 200, got ${res.status}`);
  if (!isJsonContentType(contentType)) issues.push(`unexpected Content-Type: "${contentType}"`);
  if (acao !== '*') issues.push(`expected Access-Control-Allow-Origin: *, got "${acao}"`);
  if (!etag && !lastModified) issues.push('missing ETag and Last-Modified headers');
  if (liveHash !== localHash) issues.push(`SHA-256 mismatch (live=${liveHash}, local=${localHash})`);

  let conditionalStatus = null;
  let conditionalHeader = null;
  if (etag || lastModified) {
    const headers = {};
    if (etag) {
      headers['If-None-Match'] = etag;
      conditionalHeader = 'If-None-Match';
    } else if (lastModified) {
      headers['If-Modified-Since'] = lastModified;
      conditionalHeader = 'If-Modified-Since';
    }
    const condRes = await fetch(url, { headers, signal: AbortSignal.timeout(LIVE_TIMEOUT_MS) });
    conditionalStatus = condRes.status;
    await condRes.body?.cancel().catch(() => {});
    if (conditionalStatus !== 304) {
      issues.push(`expected conditional ${conditionalHeader} -> 304, got ${conditionalStatus}`);
    }
  }

  return checkResult('schema', issues.length === 0 ? 'pass' : 'fail', {
    url,
    httpStatus: res.status,
    contentType,
    accessControlAllowOrigin: acao || null,
    etag,
    lastModified,
    conditionalHeader,
    conditionalStatus,
    sha256: liveHash,
    matchesLocal: liveHash === localHash,
    ...(issues.length > 0 ? { issues } : {})
  });
}

async function checkExampleEvent(baseUrl) {
  const url = `${baseUrl}/examples/pycon-davao-2026.openajang.json`;
  const res = await fetch(url, {
    headers: { Accept: 'application/vnd.openajang+json, application/json;q=0.9' },
    signal: AbortSignal.timeout(LIVE_TIMEOUT_MS)
  });
  const contentType = res.headers.get('content-type') ?? '';
  const acao = res.headers.get('access-control-allow-origin') ?? '';
  await res.body?.cancel().catch(() => {});

  const issues = [];
  if (res.status !== 200) issues.push(`expected HTTP 200, got ${res.status}`);
  if (!isJsonContentType(contentType)) issues.push(`unexpected Content-Type: "${contentType}"`);
  if (acao !== '*') issues.push(`expected Access-Control-Allow-Origin: *, got "${acao}"`);

  let resolved = null;
  let refresh = null;
  if (res.status === 200) {
    resolved = await resolveOpenAjang(url, {
      requireHttps: requiresHttps(url)
    });
    const validation = validateSafe(resolved.event);
    if (!validation.valid) {
      issues.push(`@openajang/core validateSafe() failed with ${validation.errors.length} error(s)`);
    }
    if (resolved.event.openajang !== '0.1') {
      issues.push(`expected openajang "0.1", got "${resolved.event.openajang}"`);
    }

    refresh = await refreshOpenAjang(resolved.provenance.documentUrl, {
      requireHttps: requiresHttps(resolved.provenance.documentUrl),
      validators: resolved.provenance.validators
    });
    if (refresh.outcome !== 'unchanged' || refresh.status !== 304) {
      issues.push(`expected conditional refresh -> 304 unchanged, got ${refresh.outcome} (${refresh.status})`);
    }
  }

  return checkResult('example-event', issues.length === 0 ? 'pass' : 'fail', {
    url,
    httpStatus: res.status,
    contentType,
    accessControlAllowOrigin: acao || null,
    title: resolved?.event.title ?? null,
    validators: resolved?.provenance.validators ?? null,
    refreshOutcome: refresh?.outcome ?? null,
    refreshStatus: refresh?.status ?? null,
    ...(issues.length > 0 ? { issues } : {})
  });
}

async function checkFixtureEvent({ baseUrl, eventUrl, strictFixture }) {
  const isCustomUrl = Boolean(eventUrl);
  const url = eventUrl ?? `${baseUrl}/interop/demo-event/`;
  const strict = strictFixture || isCustomUrl;

  const probe = await fetch(url, {
    headers: { Accept: 'text/html, application/xhtml+xml, application/vnd.openajang+json;q=0.9' },
    signal: AbortSignal.timeout(LIVE_TIMEOUT_MS)
  });
  const probeContentType = probe.headers.get('content-type') ?? '';
  await probe.body?.cancel().catch(() => {});

  if (probe.status === 404 && !strict) {
    return checkResult('interop-fixture', 'pending-deploy', {
      url,
      httpStatus: probe.status,
      note: 'Endpoint returned 404 before merge/deploy. Pass --strict-fixture to treat this as a failure.'
    });
  }

  const issues = [];
  if (probe.status !== 200) {
    issues.push(`expected HTTP 200, got ${probe.status}`);
    return checkResult('interop-fixture', 'fail', {
      url,
      httpStatus: probe.status,
      contentType: probeContentType,
      issues
    });
  }

  let resolved = null;
  let docHeaders = null;
  let refresh = null;
  try {
    resolved = await resolveOpenAjang(url, {
      requireHttps: requiresHttps(url)
    });
  } catch (err) {
    issues.push(`resolveOpenAjang failed: ${err instanceof Error ? err.message : String(err)}`);
    return checkResult('interop-fixture', 'fail', {
      url,
      httpStatus: probe.status,
      contentType: probeContentType,
      issues
    });
  }

  const sourceRelationship =
    resolved.provenance.viaDiscovery && resolved.relationshipWarnings.length === 0
      ? 'source-linked'
      : resolved.provenance.viaDiscovery
        ? 'discovery-warning'
        : 'direct';

  if (!resolved.provenance.viaDiscovery) {
    issues.push('expected HTML rel="alternate" discovery (viaDiscovery: true)');
  }
  if (resolved.relationshipWarnings.length > 0) {
    issues.push(`expected no relationshipWarnings, got: ${resolved.relationshipWarnings.join('; ')}`);
  }

  const docRes = await fetch(resolved.provenance.documentUrl, {
    headers: { Accept: 'application/vnd.openajang+json, application/json;q=0.9' },
    signal: AbortSignal.timeout(LIVE_TIMEOUT_MS)
  });
  docHeaders = {
    status: docRes.status,
    contentType: docRes.headers.get('content-type') ?? '',
    accessControlAllowOrigin: docRes.headers.get('access-control-allow-origin') ?? ''
  };
  await docRes.body?.cancel().catch(() => {});
  if (!isJsonContentType(docHeaders.contentType)) {
    issues.push(`unexpected discovered document Content-Type: "${docHeaders.contentType}"`);
  }
  if (!isCustomUrl && docHeaders.accessControlAllowOrigin !== '*') {
    issues.push(
      `expected discovered document Access-Control-Allow-Origin: *, got "${docHeaders.accessControlAllowOrigin}"`
    );
  }

  refresh = await refreshOpenAjang(resolved.provenance.documentUrl, {
    requireHttps: requiresHttps(resolved.provenance.documentUrl),
    validators: resolved.provenance.validators
  });
  if (refresh.outcome !== 'unchanged' || refresh.status !== 304) {
    issues.push(`expected conditional refresh -> 304 unchanged, got ${refresh.outcome} (${refresh.status})`);
  }

  return checkResult('interop-fixture', issues.length === 0 ? 'pass' : 'fail', {
    url,
    documentUrl: resolved.provenance.documentUrl,
    declaredEventUrl: resolved.provenance.declaredEventUrl,
    viaDiscovery: resolved.provenance.viaDiscovery,
    sourceRelationship,
    relationshipWarnings: resolved.relationshipWarnings,
    documentContentType: docHeaders.contentType,
    documentAccessControlAllowOrigin: docHeaders.accessControlAllowOrigin || null,
    validators: resolved.provenance.validators,
    refreshOutcome: refresh.outcome,
    refreshStatus: refresh.status,
    ...(isCustomUrl && docHeaders.accessControlAllowOrigin !== '*'
      ? { note: `CORS header not set to "*" (got "${docHeaders.accessControlAllowOrigin || 'none'}"); browser-based cross-origin fetch requires CORS.` }
      : {}),
    ...(issues.length > 0 ? { issues } : {})
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'Usage: node scripts/interop-live-check.mjs [--base-url https://openajang.nedpals.xyz] [--event-url <url>] [--strict-fixture] [--json]'
    );
    return;
  }

  const results = [];
  for (const [name, run] of [
    ['schema', () => checkSchema(args.baseUrl)],
    ['example-event', () => checkExampleEvent(args.baseUrl)],
    ['interop-fixture', () => checkFixtureEvent(args)]
  ]) {
    try {
      results.push(await run());
    } catch (err) {
      results.push(
        checkResult(name, 'fail', {
          issues: [err instanceof Error ? err.message : String(err)]
        })
      );
    }
  }

  const failed = results.filter((r) => r.status === 'fail');
  const pending = results.filter((r) => r.status === 'pending-deploy');
  const summary = {
    baseUrl: args.baseUrl,
    ok: failed.length === 0,
    checkedAt: new Date().toISOString(),
    results
  };

  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const r of results) {
      console.log(`[${r.status.toUpperCase()}] ${r.name}${r.url ? ` (${r.url})` : ''}`);
      if (r.contentType) console.log(`  content-type: ${r.contentType}`);
      if (r.accessControlAllowOrigin) console.log(`  access-control-allow-origin: ${r.accessControlAllowOrigin}`);
      if (r.matchesLocal !== undefined) console.log(`  sha256 matches local: ${r.matchesLocal} (${r.sha256})`);
      if (r.conditionalStatus !== undefined && r.conditionalStatus !== null) {
        console.log(`  conditional ${r.conditionalHeader}: HTTP ${r.conditionalStatus}`);
      }
      if (r.sourceRelationship) console.log(`  relationship: ${r.sourceRelationship} (viaDiscovery=${r.viaDiscovery})`);
      if (r.documentUrl) console.log(`  documentUrl: ${r.documentUrl}`);
      if (r.refreshOutcome) console.log(`  refresh: ${r.refreshOutcome} (HTTP ${r.refreshStatus})`);
      if (r.note) console.log(`  note: ${r.note}`);
      if (r.issues?.length) {
        for (const issue of r.issues) console.log(`  issue: ${issue}`);
      }
    }
    console.log(
      `\nlive interop check: ${results.length - failed.length - pending.length} passed, ${pending.length} pending-deploy, ${failed.length} failed`
    );
  }

  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
