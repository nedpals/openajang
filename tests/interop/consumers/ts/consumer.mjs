import {
  eventId as getEventId,
  eventActionPolicy,
  classifyEventTiming,
  compareEventRevisions,
  OpenAjangValidationError
} from '../../../../packages/core/dist/index.js';
import {
  resolveOpenAjang,
  refreshOpenAjang,
  normalizeDiscoveryUrl,
  ResolverSecurityError,
  ResolverDiscoveryError
} from '../../../../packages/resolver/dist/node.js';
import {
  fetchAtomFeed,
  FeedFetchError,
  FeedParseError
} from '../../../../packages/feeds/dist/node.js';
import { loadStore, saveStore } from './store.mjs';

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_BYTES = 1048576;
const DEFAULT_MAX_REDIRECTS = 5;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function resolveNowDate(nowInput) {
  if (!nowInput) return new Date();
  if (nowInput instanceof Date) return new Date(nowInput.getTime());
  const parsed = new Date(nowInput);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid --now timestamp: ${nowInput}`);
  }
  return parsed;
}

function safeNormalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    return normalizeDiscoveryUrl(rawUrl);
  } catch {
    try {
      const parsed = new URL(rawUrl);
      parsed.hash = '';
      return parsed.toString();
    } catch {
      return rawUrl;
    }
  }
}

function originOf(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

function venueFields(event) {
  const location = event?.location;
  if (!location || typeof location !== 'object') {
    return { venueName: null, venueStatus: null };
  }
  const physical = location.physical && typeof location.physical === 'object' ? location.physical : null;
  const virtual = location.virtual && typeof location.virtual === 'object' ? location.virtual : null;
  return {
    venueName: physical?.name ?? virtual?.platform ?? null,
    venueStatus: physical?.status ?? virtual?.status ?? null
  };
}

function isPastPerProtocol(event, nowDate) {
  if (event?.status === 'completed') return true;
  const nowIso = nowDate.toISOString();
  const nowDateUtc = nowIso.slice(0, 10);
  const nowMs = nowDate.getTime();

  const ref = typeof event?.ends_at === 'string' && event.ends_at
    ? event.ends_at
    : typeof event?.starts_at === 'string' && event.starts_at
      ? event.starts_at
      : null;

  if (!ref) return false;

  if (DATE_ONLY_RE.test(ref)) {
    return ref < nowDateUtc;
  }

  const refMs = Date.parse(ref);
  if (!Number.isNaN(refMs)) {
    return refMs < nowMs;
  }

  return classifyEventTiming(event, nowDate) === 'ended';
}

export function evaluateActionPolicy(event, nowDate, removed = false) {
  if (removed || !event || typeof event !== 'object') {
    return { actionLabel: null, registrationSuppressed: true };
  }

  if (event.status === 'cancelled' || event.status === 'postponed') {
    return { actionLabel: null, registrationSuppressed: true };
  }

  if (isPastPerProtocol(event, nowDate)) {
    return { actionLabel: null, registrationSuppressed: true };
  }

  const reg = event.registration && typeof event.registration === 'object' ? event.registration : null;
  const regUrl = typeof reg?.url === 'string' && reg.url.trim().length > 0 ? reg.url : null;
  if (!regUrl) {
    return { actionLabel: null, registrationSuppressed: false };
  }

  // Consult @openajang/core policy first, then align closed / not_yet_open /
  // omitted statuses with ADAPTER-PROTOCOL.md's summary rules.
  const policy = eventActionPolicy(event, { now: nowDate, freshness: 'fresh' });
  if (policy.action?.label) {
    return { actionLabel: policy.action.label, registrationSuppressed: false };
  }

  if (reg.status === 'open') {
    return { actionLabel: 'Register', registrationSuppressed: false };
  }
  if (reg.status === 'waitlist') {
    return { actionLabel: 'Join waitlist', registrationSuppressed: false };
  }
  return { actionLabel: 'View registration', registrationSuppressed: false };
}

export function mapErrorToCode(error, httpStatus = null) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const name = error instanceof Error ? error.name : '';

  if (error instanceof OpenAjangValidationError || name === 'OpenAjangValidationError') {
    return 'invalid-document';
  }
  if (error instanceof FeedParseError || name === 'FeedParseError') {
    return error.code === 'ERR_INVALID_URL' ? 'invalid-url' : 'invalid-document';
  }
  if (name === 'SyntaxError') {
    return 'invalid-document';
  }

  if (/credential|userinfo/i.test(message)) {
    return 'credentials-forbidden';
  }
  if (/downgrade|HTTPS to HTTP/i.test(message)) {
    return 'downgrade-blocked';
  }
  if (/too many redirects|redirect.*limit|exceeded limit of/i.test(message)) {
    return 'redirect-limit';
  }
  if (/timed out|timeout|TimeoutError|AbortError/i.test(message) || name === 'TimeoutError' || name === 'AbortError') {
    return 'timeout';
  }
  if (/wire size|decompressed.*size|exceeds limit|exceeded.*limit|too large/i.test(message)) {
    return 'size-limit';
  }
  if (/SSRF blocked|non-public|private|reserved|DNS resolution returned no addresses/i.test(message)) {
    return 'ssrf-blocked';
  }
  if (/ambiguous OpenAjang links|multiple distinct/i.test(message)) {
    return 'ambiguous-links';
  }
  if (/no OpenAjang discovery link/i.test(message)) {
    return 'no-discovery-link';
  }
  if (/Content-Type|unsupported.*media|must return JSON|Expected an Atom XML feed/i.test(message)) {
    return 'invalid-content-type';
  }
  if (
    /invalid url|invalid discovery url|invalid redirect location|only http\(s\)|invalid scheme|ERR_INVALID_URL/i.test(
      message
    )
  ) {
    return 'invalid-url';
  }
  if (
    error instanceof FeedFetchError &&
    (error.code === 'ERR_HTTP_STATUS' || error.code === 'ERR_UNEXPECTED_NOT_MODIFIED')
  ) {
    return 'http-error';
  }
  if (error instanceof FeedFetchError && error.code === 'ERR_INVALID_FEED') {
    return 'invalid-content-type';
  }
  if (/HTTP \d{3}/i.test(message) || (httpStatus !== null && httpStatus !== 200)) {
    return 'http-error';
  }
  if (
    /duplicate|NaN|Infinity|JSON|schema|not valid UTF-8|validation/i.test(message) ||
    error instanceof ResolverDiscoveryError
  ) {
    return 'invalid-document';
  }
  if (error instanceof ResolverSecurityError) {
    return 'ssrf-blocked';
  }
  return 'network-error';
}

function classifySourceRelationship(provenance, relationshipWarnings) {
  if (!provenance.viaDiscovery) {
    return { sourceRelationship: 'unverified-direct', relationshipWarnings: [] };
  }
  if (Array.isArray(relationshipWarnings) && relationshipWarnings.length > 0) {
    return {
      sourceRelationship: 'relationship-mismatch',
      relationshipWarnings: [...relationshipWarnings]
    };
  }
  return { sourceRelationship: 'source-linked', relationshipWarnings: [] };
}

function hasSourceContinuity(existingRecord, candidateProvenance) {
  const prevDocUrl = safeNormalizeUrl(existingRecord.provenance.documentUrl);
  const prevFinalUrl = safeNormalizeUrl(existingRecord.provenance.finalFetchedUrl);
  const prevOrigin = existingRecord.provenance.sourceOrigin;

  const candDocUrl = safeNormalizeUrl(candidateProvenance.documentUrl);
  const candOrigin = originOf(candidateProvenance.documentUrl);
  const candRedirects = (candidateProvenance.redirectHistory ?? []).map(safeNormalizeUrl);

  if (prevOrigin && candOrigin === prevOrigin && prevDocUrl && candDocUrl === prevDocUrl) {
    return true;
  }
  if (prevDocUrl && candRedirects.includes(prevDocUrl)) {
    return true;
  }
  if (prevOrigin && candOrigin === prevOrigin && prevFinalUrl && candRedirects.includes(prevFinalUrl)) {
    return true;
  }
  return false;
}

function buildProvenanceRecord(resolvedProvenance, retainedEventPageUrl = null) {
  return {
    suppliedUrl: resolvedProvenance.suppliedUrl,
    finalFetchedUrl: resolvedProvenance.finalFetchedUrl,
    documentUrl: resolvedProvenance.documentUrl,
    retainedEventPageUrl: resolvedProvenance.viaDiscovery
      ? resolvedProvenance.finalFetchedUrl
      : retainedEventPageUrl,
    declaredEventUrl: resolvedProvenance.declaredEventUrl,
    sourceOrigin: originOf(resolvedProvenance.documentUrl),
    viaDiscovery: Boolean(resolvedProvenance.viaDiscovery),
    redirectHistory: [...(resolvedProvenance.redirectHistory ?? [])],
    contentType: resolvedProvenance.contentType ?? '',
    retrievedAt: resolvedProvenance.retrievedAt ?? new Date().toISOString()
  };
}

function buildResolverOptions(config) {
  return {
    allowPrivateIps: Boolean(config.allowPrivateIps),
    timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxJsonBytes: config.maxBytes ?? DEFAULT_MAX_BYTES,
    maxHtmlBytes: config.maxBytes ?? DEFAULT_MAX_BYTES,
    maxRedirects: config.maxRedirects ?? DEFAULT_MAX_REDIRECTS
  };
}

function recordConflict(record, conflict) {
  if (!Array.isArray(record.conflicts)) {
    record.conflicts = [];
  }
  record.conflicts.push({
    ...conflict,
    detectedAt: new Date().toISOString()
  });
}

function upsertFeedProvenance(record, entry) {
  if (!Array.isArray(record.feedProvenance)) {
    record.feedProvenance = [];
  }
  const idx = record.feedProvenance.findIndex(
    (item) =>
      safeNormalizeUrl(item.feedUrl) === safeNormalizeUrl(entry.feedUrl) &&
      item.entryId === entry.entryId
  );
  if (idx >= 0) {
    record.feedProvenance[idx] = entry;
  } else {
    record.feedProvenance.push(entry);
  }
}

export async function importEvent(url, config) {
  const nowDate = resolveNowDate(config.now);
  const store = loadStore(config.statePath);
  const resolverOpts = buildResolverOptions(config);

  let resolved;
  try {
    resolved = await resolveOpenAjang(url, resolverOpts);
  } catch (error) {
    return {
      ok: false,
      outcome: 'error',
      eventId: null,
      title: null,
      status: null,
      venueName: null,
      actionLabel: null,
      registrationSuppressed: false,
      viaDiscovery: false,
      documentUrl: null,
      finalFetchedUrl: null,
      declaredEventUrl: null,
      sourceOrigin: null,
      sourceRelationship: null,
      relationshipWarnings: [],
      redirectHistory: [],
      validators: {},
      contentType: null,
      replaced: false,
      errorCode: mapErrorToCode(error),
      errorMessage: error instanceof Error ? error.message : String(error)
    };
  }

  const event = resolved.event;
  const id = getEventId(event);
  const rel = classifySourceRelationship(resolved.provenance, resolved.relationshipWarnings);
  const prov = buildProvenanceRecord(resolved.provenance);
  const { venueName } = venueFields(event);
  const policy = evaluateActionPolicy(event, nowDate, false);
  const existing = store.events[id];

  if (existing) {
    if (!hasSourceContinuity(existing, resolved.provenance)) {
      recordConflict(existing, {
        kind: 'unverified-source',
        eventId: id,
        documentUrl: prov.documentUrl,
        sourceOrigin: prov.sourceOrigin,
        finalFetchedUrl: prov.finalFetchedUrl,
        viaDiscovery: prov.viaDiscovery,
        message: `Unverified competing source ${prov.sourceOrigin} attempted to replace stored source ${existing.provenance.sourceOrigin}.`
      });
      saveStore(config.statePath, store);

      const existingPolicy = evaluateActionPolicy(existing.event, nowDate, Boolean(existing.removed));
      const existingVenue = venueFields(existing.event);
      return {
        ok: true,
        outcome: 'conflict-unverified-source',
        eventId: id,
        title: existing.event.title ?? null,
        status: existing.event.status ?? null,
        venueName: existingVenue.venueName,
        actionLabel: existingPolicy.actionLabel,
        registrationSuppressed: existingPolicy.registrationSuppressed,
        viaDiscovery: existing.provenance.viaDiscovery,
        documentUrl: existing.provenance.documentUrl,
        finalFetchedUrl: existing.provenance.finalFetchedUrl,
        declaredEventUrl: existing.provenance.declaredEventUrl,
        sourceOrigin: existing.provenance.sourceOrigin,
        sourceRelationship: existing.sourceRelationship,
        relationshipWarnings: existing.relationshipWarnings,
        redirectHistory: existing.provenance.redirectHistory,
        validators: existing.validators ?? {},
        contentType: existing.provenance.contentType,
        replaced: false,
        errorCode: null,
        errorMessage: null
      };
    }

    const comparison = compareEventRevisions(existing.event, event);
    const publisherWarnings = [...(existing.publisherWarnings ?? [])];
    if (comparison.changed && comparison.staleUpdatedAt && !publisherWarnings.includes('non-advancing-updated-at')) {
      publisherWarnings.push('non-advancing-updated-at');
    }

    const nextProv = buildProvenanceRecord(
      resolved.provenance,
      existing.provenance.retainedEventPageUrl
    );
    store.events[id] = {
      ...existing,
      event,
      stale: false,
      removed: false,
      sourceRelationship: resolved.provenance.viaDiscovery
        ? rel.sourceRelationship
        : existing.sourceRelationship,
      relationshipWarnings: resolved.provenance.viaDiscovery
        ? rel.relationshipWarnings
        : existing.relationshipWarnings,
      provenance: nextProv,
      validators: resolved.provenance.validators ?? {},
      publisherWarnings
    };
    saveStore(config.statePath, store);

    return {
      ok: true,
      outcome: 'updated',
      eventId: id,
      title: event.title ?? null,
      status: event.status ?? null,
      venueName,
      actionLabel: policy.actionLabel,
      registrationSuppressed: policy.registrationSuppressed,
      viaDiscovery: nextProv.viaDiscovery,
      documentUrl: nextProv.documentUrl,
      finalFetchedUrl: nextProv.finalFetchedUrl,
      declaredEventUrl: nextProv.declaredEventUrl,
      sourceOrigin: nextProv.sourceOrigin,
      sourceRelationship: store.events[id].sourceRelationship,
      relationshipWarnings: store.events[id].relationshipWarnings,
      redirectHistory: nextProv.redirectHistory,
      validators: store.events[id].validators,
      contentType: nextProv.contentType,
      replaced: true,
      errorCode: null,
      errorMessage: null
    };
  }

  store.events[id] = {
    eventId: id,
    event,
    stale: false,
    removed: false,
    sourceRelationship: rel.sourceRelationship,
    relationshipWarnings: rel.relationshipWarnings,
    provenance: prov,
    feedProvenance: [],
    validators: resolved.provenance.validators ?? {},
    publisherWarnings: [],
    conflicts: []
  };
  saveStore(config.statePath, store);

  return {
    ok: true,
    outcome: 'imported',
    eventId: id,
    title: event.title ?? null,
    status: event.status ?? null,
    venueName,
    actionLabel: policy.actionLabel,
    registrationSuppressed: policy.registrationSuppressed,
    viaDiscovery: prov.viaDiscovery,
    documentUrl: prov.documentUrl,
    finalFetchedUrl: prov.finalFetchedUrl,
    declaredEventUrl: prov.declaredEventUrl,
    sourceOrigin: prov.sourceOrigin,
    sourceRelationship: rel.sourceRelationship,
    relationshipWarnings: rel.relationshipWarnings,
    redirectHistory: prov.redirectHistory,
    validators: store.events[id].validators,
    contentType: prov.contentType,
    replaced: true,
    errorCode: null,
    errorMessage: null
  };
}

function buildRefreshResponse(record, nowDate, overrides) {
  const { venueName } = venueFields(record.event);
  const removed = Boolean(record.removed);
  const cancelled = record.event?.status === 'cancelled';
  const policy = evaluateActionPolicy(record.event, nowDate, removed);

  return {
    ok: true,
    outcome: overrides.outcome,
    eventId: record.eventId,
    httpStatus: overrides.httpStatus ?? null,
    replaced: Boolean(overrides.replaced),
    materialChange: Boolean(overrides.materialChange),
    notify: Boolean(overrides.notify),
    stale: Boolean(record.stale),
    removed,
    cancelled,
    rediscovered: Boolean(overrides.rediscovered),
    status: record.event?.status ?? null,
    venueName,
    actionLabel: policy.actionLabel,
    registrationSuppressed: policy.registrationSuppressed,
    documentUrl: record.provenance.documentUrl,
    sourceOrigin: record.provenance.sourceOrigin,
    validators: record.validators ?? {},
    publisherWarnings: overrides.publisherWarnings ?? [],
    errorCode: overrides.errorCode ?? null,
    errorMessage: overrides.errorMessage ?? null
  };
}

export async function refreshEvent(targetEventId, config, candidateUrl = null) {
  const nowDate = resolveNowDate(config.now);
  const store = loadStore(config.statePath);
  const existing = store.events[targetEventId];

  if (!existing) {
    return {
      ok: false,
      outcome: 'not-stored',
      eventId: targetEventId,
      httpStatus: null,
      replaced: false,
      materialChange: false,
      notify: false,
      stale: false,
      removed: false,
      cancelled: false,
      rediscovered: false,
      status: null,
      venueName: null,
      actionLabel: null,
      registrationSuppressed: false,
      documentUrl: null,
      sourceOrigin: null,
      validators: {},
      publisherWarnings: [],
      errorCode: 'not-stored',
      errorMessage: `Event "${targetEventId}" is not stored.`
    };
  }

  const resolverOpts = buildResolverOptions(config);
  const usingCandidateUrl = typeof candidateUrl === 'string' && candidateUrl.length > 0;
  const fetchUrl = usingCandidateUrl ? candidateUrl : existing.provenance.documentUrl;
  const validators = usingCandidateUrl ? undefined : existing.validators ?? {};

  const result = await refreshOpenAjang(fetchUrl, {
    ...resolverOpts,
    validators
  });

  if (result.outcome === 'unchanged') {
    existing.stale = false;
    existing.validators = result.provenance.validators ?? existing.validators ?? {};
    existing.provenance.retrievedAt = result.provenance.retrievedAt;
    saveStore(config.statePath, store);
    return buildRefreshResponse(existing, nowDate, {
      outcome: 'unchanged',
      httpStatus: 304,
      replaced: false,
      materialChange: false,
      notify: false
    });
  }

  if (result.outcome === 'updated') {
    const candidateId = getEventId(result.event);
    if (candidateId !== targetEventId) {
      recordConflict(existing, {
        kind: 'identity',
        expectedEventId: targetEventId,
        actualEventId: candidateId,
        documentUrl: result.provenance.documentUrl,
        sourceOrigin: originOf(result.provenance.documentUrl),
        message: `Refreshed document changed effective event ID from "${targetEventId}" to "${candidateId}".`
      });
      saveStore(config.statePath, store);
      return buildRefreshResponse(existing, nowDate, {
        outcome: 'conflict-identity',
        httpStatus: 200,
        replaced: false,
        materialChange: false,
        notify: false
      });
    }

    if (!hasSourceContinuity(existing, result.provenance)) {
      recordConflict(existing, {
        kind: 'unverified-source',
        eventId: targetEventId,
        documentUrl: result.provenance.documentUrl,
        sourceOrigin: originOf(result.provenance.documentUrl),
        message: `Unverified candidate source ${originOf(result.provenance.documentUrl)} attempted to replace stored source ${existing.provenance.sourceOrigin}.`
      });
      saveStore(config.statePath, store);
      return buildRefreshResponse(existing, nowDate, {
        outcome: 'conflict-unverified-source',
        httpStatus: 200,
        replaced: false,
        materialChange: false,
        notify: false
      });
    }

    const comparison = compareEventRevisions(existing.event, result.event);
    existing.stale = false;
    existing.removed = false;
    existing.validators = result.provenance.validators ?? {};
    existing.provenance.retrievedAt = result.provenance.retrievedAt;

    if (!comparison.changed) {
      if (Array.isArray(result.provenance.redirectHistory) && result.provenance.redirectHistory.length > 0) {
        existing.provenance.documentUrl = result.provenance.documentUrl;
        existing.provenance.sourceOrigin = originOf(result.provenance.documentUrl);
        existing.provenance.redirectHistory = [...result.provenance.redirectHistory];
      }
      saveStore(config.statePath, store);
      return buildRefreshResponse(existing, nowDate, {
        outcome: 'unchanged-rebuild',
        httpStatus: 200,
        replaced: false,
        materialChange: false,
        notify: false
      });
    }

    const publisherWarnings = [];
    if (comparison.staleUpdatedAt) {
      publisherWarnings.push('non-advancing-updated-at');
    }

    existing.event = result.event;
    existing.provenance = {
      ...existing.provenance,
      documentUrl: result.provenance.documentUrl,
      declaredEventUrl: result.provenance.declaredEventUrl,
      sourceOrigin: originOf(result.provenance.documentUrl),
      redirectHistory: [...(result.provenance.redirectHistory ?? [])],
      contentType: result.provenance.contentType,
      retrievedAt: result.provenance.retrievedAt
    };
    existing.publisherWarnings = publisherWarnings;
    saveStore(config.statePath, store);

    return buildRefreshResponse(existing, nowDate, {
      outcome: 'updated',
      httpStatus: 200,
      replaced: true,
      materialChange: true,
      notify: true,
      publisherWarnings
    });
  }

  if (result.outcome === 'not_found') {
    if (usingCandidateUrl) {
      existing.stale = true;
      saveStore(config.statePath, store);
      return buildRefreshResponse(existing, nowDate, {
        outcome: 'retained-on-error',
        httpStatus: 404,
        replaced: false,
        errorCode: 'http-error',
        errorMessage: 'Candidate URL returned HTTP 404'
      });
    }

    const pageUrl = existing.provenance.retainedEventPageUrl;
    if (pageUrl) {
      try {
        const rediscovered = await resolveOpenAjang(pageUrl, resolverOpts);
        const rediscoveredId = getEventId(rediscovered.event);
        if (rediscoveredId !== targetEventId) {
          recordConflict(existing, {
            kind: 'identity',
            expectedEventId: targetEventId,
            actualEventId: rediscoveredId,
            documentUrl: rediscovered.provenance.documentUrl,
            sourceOrigin: originOf(rediscovered.provenance.documentUrl),
            message: `Rediscovered document at ${pageUrl} has different effective event ID "${rediscoveredId}".`
          });
          saveStore(config.statePath, store);
          return buildRefreshResponse(existing, nowDate, {
            outcome: 'conflict-identity',
            httpStatus: 404,
            replaced: false,
            rediscovered: false
          });
        }

        const comparison = compareEventRevisions(existing.event, rediscovered.event);
        const rel = classifySourceRelationship(
          rediscovered.provenance,
          rediscovered.relationshipWarnings
        );
        const publisherWarnings = [];
        if (comparison.changed && comparison.staleUpdatedAt) {
          publisherWarnings.push('non-advancing-updated-at');
        }

        existing.event = rediscovered.event;
        existing.stale = false;
        existing.removed = false;
        existing.sourceRelationship = rel.sourceRelationship;
        existing.relationshipWarnings = rel.relationshipWarnings;
        existing.provenance = buildProvenanceRecord(rediscovered.provenance, pageUrl);
        existing.validators = rediscovered.provenance.validators ?? {};
        existing.publisherWarnings = publisherWarnings;
        saveStore(config.statePath, store);

        return buildRefreshResponse(existing, nowDate, {
          outcome: 'rediscovered',
          httpStatus: 200,
          replaced: true,
          materialChange: comparison.changed,
          notify: comparison.changed,
          rediscovered: true,
          publisherWarnings
        });
      } catch (err) {
        existing.stale = true;
        saveStore(config.statePath, store);
        return buildRefreshResponse(existing, nowDate, {
          outcome: 'not-found',
          httpStatus: 404,
          replaced: false,
          rediscovered: false,
          errorCode: mapErrorToCode(err),
          errorMessage: err instanceof Error ? err.message : String(err)
        });
      }
    }

    existing.stale = true;
    saveStore(config.statePath, store);
    return buildRefreshResponse(existing, nowDate, {
      outcome: 'not-found',
      httpStatus: 404,
      replaced: false,
      rediscovered: false
    });
  }

  if (result.outcome === 'gone') {
    if (usingCandidateUrl) {
      existing.stale = true;
      saveStore(config.statePath, store);
      return buildRefreshResponse(existing, nowDate, {
        outcome: 'retained-on-error',
        httpStatus: 410,
        replaced: false,
        errorCode: 'http-error',
        errorMessage: 'Candidate URL returned HTTP 410'
      });
    }

    existing.removed = true;
    existing.stale = false;
    saveStore(config.statePath, store);
    return buildRefreshResponse(existing, nowDate, {
      outcome: 'gone',
      httpStatus: 410,
      replaced: false
    });
  }

  // outcome === 'failed': retain last valid representation and stored validators unchanged.
  existing.stale = true;
  saveStore(config.statePath, store);
  const errorCode =
    result.reason === 'invalid-content-type'
      ? 'invalid-content-type'
      : result.reason === 'invalid-document'
        ? 'invalid-document'
        : mapErrorToCode(
            Object.assign(new Error(result.message), { name: result.errorName }),
            result.status
          );

  return buildRefreshResponse(existing, nowDate, {
    outcome: 'retained-on-error',
    httpStatus: result.status,
    replaced: false,
    errorCode,
    errorMessage: result.message
  });
}

export async function ingestFeed(feedUrl, config) {
  const store = loadStore(config.statePath);
  const resolverOpts = buildResolverOptions(config);

  let fetched;
  try {
    fetched = await fetchAtomFeed(feedUrl, {
      allowPrivateIps: resolverOpts.allowPrivateIps,
      timeoutMs: resolverOpts.timeoutMs,
      maxBytes: resolverOpts.maxJsonBytes,
      maxRedirects: resolverOpts.maxRedirects
    });
  } catch (error) {
    return {
      ok: false,
      feedUrl,
      entriesSeen: 0,
      importedIds: [],
      updatedIds: [],
      skippedIds: [],
      conflicts: [],
      retainedMissingIds: [],
      errorCode: mapErrorToCode(error),
      errorMessage: error instanceof Error ? error.message : String(error)
    };
  }

  const feed = fetched.feed;
  const canonicalFeedUrl = safeNormalizeUrl(feed.finalUrl ?? feedUrl) ?? feedUrl;
  const retrievedAt = fetched.fetchedAt;

  // Gather previously linked event IDs for this feed (both feed registry and event feedProvenance).
  const previousIds = new Set();
  const prevFeedRecord = store.feeds[canonicalFeedUrl] ?? store.feeds[safeNormalizeUrl(feedUrl)];
  if (prevFeedRecord && Array.isArray(prevFeedRecord.eventIds)) {
    for (const id of prevFeedRecord.eventIds) previousIds.add(id);
  }
  for (const [id, record] of Object.entries(store.events)) {
    if (Array.isArray(record.feedProvenance)) {
      const linked = record.feedProvenance.some(
        (fp) =>
          safeNormalizeUrl(fp.feedUrl) === canonicalFeedUrl ||
          safeNormalizeUrl(fp.feedUrl) === safeNormalizeUrl(feedUrl)
      );
      if (linked) previousIds.add(id);
    }
  }

  const importedIds = [];
  const updatedIds = [];
  const skippedIds = [];
  const conflicts = [];
  const seenEventIds = new Set();

  for (const entry of feed.entries) {
    if (!entry.usable || !entry.documentUrl || !entry.id) {
      if (entry.id) skippedIds.push(entry.id);
      continue;
    }

    let resolved;
    try {
      resolved = await resolveOpenAjang(entry.documentUrl, resolverOpts);
    } catch (error) {
      conflicts.push({
        kind: 'fetch-error',
        entryId: entry.id,
        documentUrl: entry.documentUrl,
        errorCode: mapErrorToCode(error),
        message: error instanceof Error ? error.message : String(error)
      });
      continue;
    }

    const actualId = getEventId(resolved.event);
    if (actualId !== entry.id) {
      const conflict = {
        kind: 'identity',
        entryId: entry.id,
        actualEventId: actualId,
        documentUrl: entry.documentUrl,
        message: `Feed entry id "${entry.id}" does not match document effective event ID "${actualId}".`
      };
      conflicts.push(conflict);
      if (store.events[actualId]) {
        recordConflict(store.events[actualId], conflict);
      }
      continue;
    }

    seenEventIds.add(actualId);
    const feedProvEntry = {
      feedUrl: feed.finalUrl ?? feedUrl,
      entryId: entry.id,
      entryUpdated: entry.updated ?? null,
      retrievedAt
    };

    const existing = store.events[actualId];
    if (!existing) {
      const prov = buildProvenanceRecord(resolved.provenance);
      const rel = classifySourceRelationship(resolved.provenance, resolved.relationshipWarnings);
      store.events[actualId] = {
        eventId: actualId,
        event: resolved.event,
        stale: false,
        removed: false,
        sourceRelationship: rel.sourceRelationship,
        relationshipWarnings: rel.relationshipWarnings,
        provenance: prov,
        feedProvenance: [feedProvEntry],
        validators: resolved.provenance.validators ?? {},
        publisherWarnings: [],
        conflicts: []
      };
      importedIds.push(actualId);
      continue;
    }

    if (!hasSourceContinuity(existing, resolved.provenance)) {
      const conflict = {
        kind: 'unverified-source',
        entryId: entry.id,
        eventId: actualId,
        documentUrl: resolved.provenance.documentUrl,
        sourceOrigin: originOf(resolved.provenance.documentUrl),
        message: `Feed entry source ${originOf(resolved.provenance.documentUrl)} conflicts with stored source ${existing.provenance.sourceOrigin}.`
      };
      recordConflict(existing, conflict);
      conflicts.push(conflict);
      continue;
    }

    upsertFeedProvenance(existing, feedProvEntry);
    const comparison = compareEventRevisions(existing.event, resolved.event);
    existing.stale = false;
    existing.validators = resolved.provenance.validators ?? existing.validators ?? {};
    existing.provenance.retrievedAt = resolved.provenance.retrievedAt;

    if (comparison.changed) {
      existing.event = resolved.event;
      existing.removed = false;
      existing.provenance = {
        ...existing.provenance,
        documentUrl: resolved.provenance.documentUrl,
        declaredEventUrl: resolved.provenance.declaredEventUrl,
        sourceOrigin: originOf(resolved.provenance.documentUrl),
        redirectHistory: [...(resolved.provenance.redirectHistory ?? [])],
        contentType: resolved.provenance.contentType,
        retrievedAt: resolved.provenance.retrievedAt
      };
      if (comparison.staleUpdatedAt) {
        existing.publisherWarnings = ['non-advancing-updated-at'];
      }
      updatedIds.push(actualId);
    } else {
      skippedIds.push(actualId);
    }
  }

  // Events previously discovered via this feed that disappeared stay stored,
  // are NOT marked cancelled or removed, and are reported in retainedMissingIds.
  const retainedMissingIds = [];
  for (const prevId of previousIds) {
    if (!seenEventIds.has(prevId) && store.events[prevId]) {
      retainedMissingIds.push(prevId);
    }
  }
  retainedMissingIds.sort();

  const knownEventIds = [...new Set([...previousIds, ...seenEventIds])].sort();
  store.feeds[canonicalFeedUrl] = {
    feedUrl: feed.finalUrl ?? feedUrl,
    eventIds: knownEventIds,
    validators: fetched.validators ?? {},
    lastFetchedAt: retrievedAt
  };
  saveStore(config.statePath, store);

  return {
    ok: true,
    feedUrl: feed.finalUrl ?? feedUrl,
    entriesSeen: feed.entries.length,
    importedIds,
    updatedIds,
    skippedIds,
    conflicts,
    retainedMissingIds,
    errorCode: null,
    errorMessage: null
  };
}

export function inspectEvent(targetEventId, config) {
  const nowDate = resolveNowDate(config.now);
  const store = loadStore(config.statePath);
  const record = store.events[targetEventId];

  if (!record) {
    return {
      ok: true,
      found: false,
      eventId: targetEventId
    };
  }

  const event = record.event;
  const { venueName, venueStatus } = venueFields(event);
  const removed = Boolean(record.removed);
  const cancelled = event?.status === 'cancelled';
  const policy = evaluateActionPolicy(event, nowDate, removed);

  return {
    ok: true,
    found: true,
    eventId: record.eventId,
    title: event?.title ?? null,
    status: event?.status ?? null,
    startsAt: event?.starts_at ?? null,
    endsAt: event?.ends_at ?? null,
    previousStartsAt: Array.isArray(event?.previous_starts_at) ? event.previous_starts_at : [],
    updatedAt: event?.updated_at ?? null,
    venueName,
    venueStatus,
    registrationUrl: event?.registration?.url ?? null,
    actionLabel: policy.actionLabel,
    registrationSuppressed: policy.registrationSuppressed,
    stale: Boolean(record.stale),
    removed,
    cancelled,
    sourceRelationship: record.sourceRelationship ?? null,
    relationshipWarnings: Array.isArray(record.relationshipWarnings) ? record.relationshipWarnings : [],
    provenance: {
      suppliedUrl: record.provenance.suppliedUrl,
      finalFetchedUrl: record.provenance.finalFetchedUrl,
      documentUrl: record.provenance.documentUrl,
      retainedEventPageUrl: record.provenance.retainedEventPageUrl ?? null,
      declaredEventUrl: record.provenance.declaredEventUrl,
      sourceOrigin: record.provenance.sourceOrigin,
      viaDiscovery: Boolean(record.provenance.viaDiscovery),
      redirectHistory: Array.isArray(record.provenance.redirectHistory) ? record.provenance.redirectHistory : [],
      contentType: record.provenance.contentType ?? null,
      retrievedAt: record.provenance.retrievedAt ?? null
    },
    feedProvenance: Array.isArray(record.feedProvenance) ? record.feedProvenance : [],
    validators: record.validators ?? {},
    conflicts: Array.isArray(record.conflicts) ? record.conflicts : []
  };
}
