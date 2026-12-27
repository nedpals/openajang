import http from 'node:http';
import zlib from 'node:zlib';
import {
  buildAtomFeedXml,
  buildCancelledEvent,
  buildCompetingOriginCEvent,
  buildConvertedAutumnInitial,
  buildConvertedAutumnSurvivor,
  buildConvertedAutumnSurvivorCancelled,
  buildConvertedAutumnSurvivorRollback,
  buildCrossOriginEvent,
  buildDateOnlyEvent,
  buildDifferentIdEvent,
  buildFeedEventF1V1,
  buildFeedEventF1V2,
  buildFeedEventF2,
  buildImplicitHeadEvent,
  buildInvalidPayloads,
  buildMismatchedUrlEvent,
  buildNativeAutumnCancelled,
  buildNativeAutumnEvent,
  buildPastDateOnlyEvent,
  buildPastTimedEvent,
  buildPostponedEvent,
  buildRedirectTargetEvent,
  buildRemovableEvent,
  buildRescheduledEvent,
  buildSummitNonAdvancing,
  buildSummitUnchangedRebuild,
  buildSummitV1,
  buildSummitV2
} from './fixtures.mjs';

/**
 * Checks whether an `If-None-Match` header matches the given strong or weak ETag
 * using RFC 9110 weak comparison for GET/HEAD.
 */
function etagMatches(ifNoneMatchHeader, currentEtag) {
  if (!ifNoneMatchHeader || !currentEtag) return false;
  const stripWeak = (tag) => tag.trim().replace(/^W\//i, '');
  const current = stripWeak(currentEtag);
  return ifNoneMatchHeader
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === '*' || stripWeak(part) === current);
}

/**
 * Checks whether `If-Modified-Since` makes the representation not modified.
 */
function notModifiedSince(ifModifiedSinceHeader, lastModified) {
  if (!ifModifiedSinceHeader || !lastModified) return false;
  const ims = Date.parse(ifModifiedSinceHeader);
  const lm = Date.parse(lastModified);
  if (Number.isNaN(ims) || Number.isNaN(lm)) return false;
  return lm <= ims;
}

function maybeSend304(req, res, { etag, lastModified }) {
  const inm = req.headers['if-none-match'];
  const ims = req.headers['if-modified-since'];
  const matched = inm
    ? etagMatches(inm, etag)
    : ims
      ? notModifiedSince(ims, lastModified)
      : false;
  if (!matched) return false;
  const headers = {};
  if (etag) headers.ETag = etag;
  if (lastModified) headers['Last-Modified'] = lastModified;
  res.writeHead(304, headers);
  res.end();
  return true;
}

function sendJson(req, res, payload, { status = 200, contentType = 'application/vnd.openajang+json; charset=utf-8', etag, lastModified, extraHeaders = {} } = {}) {
  if (status === 200 && maybeSend304(req, res, { etag, lastModified })) {
    return;
  }
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const headers = {
    'Content-Type': contentType,
    ...extraHeaders
  };
  if (etag) headers.ETag = etag;
  if (lastModified) headers['Last-Modified'] = lastModified;
  res.writeHead(status, headers);
  res.end(body);
}

function sendHtml(res, html, { status = 200, etag, extraHeaders = {} } = {}) {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    ...extraHeaders
  };
  if (etag) headers.ETag = etag;
  res.writeHead(status, headers);
  res.end(html);
}

function htmlPage({ title, headExtra = '', body = '' }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  ${headExtra}
</head>
<body>
  <h1>${title}</h1>
  ${body}
</body>
</html>
`;
}

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeServer(server, sockets) {
  for (const socket of sockets) {
    socket.destroy();
  }
  sockets.clear();
  return new Promise((resolve) => server.close(() => resolve()));
}

/**
 * Starts the 3 controlled local HTTP servers required by Issue #44:
 * - Origin A: primary organizer (HTML discovery, mutable JSON lifecycle, error & security endpoints)
 * - Origin B: cross-origin JSON host + Atom 1.0 feed host
 * - Origin C: competing unverified origin serving same Event ID with altered registration URL
 */
export async function startInteropServers() {
  const state = {
    summitMode: 'v1',
    removableMode: 'v1',
    redirectSourceMode: 'v1',
    feedSnapshot: 1,
    f1Mode: 'v1',
    convertedMode: 'initial',
    nativeAutumnMode: 'no-link'
  };

  /** @type {Array<{ origin: string, method: string, path: string, url: string, headers: Record<string, string | string[] | undefined>, timestamp: string }>} */
  const requests = [];
  const sockets = new Set();

  let originA = '';
  let originB = '';
  let originC = '';

  const trackSocket = (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  };

  const recordRequest = (originLabel, req) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    requests.push({
      origin: originLabel,
      method: req.method || 'GET',
      path: parsed.pathname,
      url: req.url || '/',
      headers: { ...req.headers },
      timestamp: new Date().toISOString()
    });
    return parsed;
  };

  const sendSlowResponse = (res) => {
    res.writeHead(200, { 'Content-Type': 'application/vnd.openajang+json; charset=utf-8' });
    res.write('{"openajang":"0.1","title":"Slow');
    // Leave socket open until client times out or server closes.
  };

  const serverA = http.createServer((req, res) => {
    const parsed = recordRequest('A', req);
    const pathname = parsed.pathname;
    const origins = { originA, originB, originC };
    const invalid = buildInvalidPayloads(origins);

    // Primary HTML event page
    if (pathname === '/events/summit') {
      if (state.summitMode === 'html-moved') {
        res.writeHead(301, { Location: '/events/summit-v2-page' });
        res.end();
        return;
      }
      const alternateHref =
        state.summitMode === 'not-found-moved'
          ? '/events/summit-moved.openajang.json'
          : state.summitMode === 'not-found-moved-diff-id'
            ? '/events/summit-diff-id.openajang.json'
            : '/events/summit.openajang.json';
      sendHtml(
        res,
        htmlPage({
          title: 'OpenAjang Interop Summit 2027',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="${alternateHref}">`
        }),
        { etag: '"html-summit-1"' }
      );
      return;
    }

    // Moved HTML page target for page-redirect + rediscovery scenario
    if (pathname === '/events/summit-v2-page') {
      sendHtml(
        res,
        htmlPage({
          title: 'OpenAjang Interop Summit 2027 (Moved)',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="/events/summit-moved.openajang.json">`
        }),
        { etag: '"html-summit-moved-1"' }
      );
      return;
    }

    // Primary mutable JSON endpoint
    if (pathname === '/events/summit.openajang.json') {
      switch (state.summitMode) {
        case 'v1':
          sendJson(req, res, buildSummitV1(origins), {
            etag: '"summit-v1"',
            lastModified: 'Sun, 20 Dec 2026 10:00:00 GMT'
          });
          return;
        case 'v1-rebuild':
          sendJson(req, res, buildSummitUnchangedRebuild(origins), {
            etag: '"summit-v1-rebuild"',
            lastModified: 'Wed, 23 Dec 2026 10:00:00 GMT'
          });
          return;
        case 'v2':
          sendJson(req, res, buildSummitV2(origins), {
            etag: '"summit-v2"',
            lastModified: 'Tue, 22 Dec 2026 10:00:00 GMT'
          });
          return;
        case 'non-advancing':
          sendJson(req, res, buildSummitNonAdvancing(origins), {
            etag: '"summit-v3"',
            lastModified: 'Thu, 24 Dec 2026 10:00:00 GMT'
          });
          return;
        case 'invalid-missing':
          sendJson(req, res, invalid.missingRequired, {
            etag: '"summit-bad-missing"',
            contentType: 'application/json; charset=utf-8'
          });
          return;
        case 'invalid-schema':
          sendJson(req, res, invalid.brokenSchema, {
            etag: '"summit-bad-schema"',
            contentType: 'application/json; charset=utf-8'
          });
          return;
        case 'invalid-dup-keys':
          sendJson(req, res, invalid.duplicateKeys, {
            etag: '"summit-bad-dup"',
            contentType: 'application/json; charset=utf-8'
          });
          return;
        case 'not-found-moved':
        case 'not-found-moved-diff-id':
        case 'html-moved':
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
          return;
        case 'gone':
          res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Gone');
          return;
        case 'error-503':
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Service Unavailable');
          return;
        case 'slow':
          sendSlowResponse(res);
          return;
        case 'different-id':
          sendJson(req, res, buildDifferentIdEvent(origins), {
            etag: '"summit-diff-id"'
          });
          return;
        case 'redirect-chain':
          res.writeHead(302, { Location: '/events/summit-redirect-target.json' });
          res.end();
          return;
        default:
          sendJson(req, res, buildSummitV1(origins), {
            etag: '"summit-v1"',
            lastModified: 'Sun, 20 Dec 2026 10:00:00 GMT'
          });
          return;
      }
    }

    // Moved valid same-ID JSON endpoint (used by 404 rediscovery)
    if (pathname === '/events/summit-moved.openajang.json') {
      sendJson(req, res, buildSummitV2(origins), {
        etag: '"summit-moved-v2"',
        lastModified: 'Tue, 22 Dec 2026 10:00:00 GMT'
      });
      return;
    }

    // Different-ID JSON endpoint (used by 404 rediscovery identity-conflict check)
    if (pathname === '/events/summit-diff-id.openajang.json') {
      sendJson(req, res, buildDifferentIdEvent(origins), {
        etag: '"summit-moved-diff-id"'
      });
      return;
    }

    // Removable event (410 Gone)
    if (pathname === '/events/removable.openajang.json') {
      if (state.removableMode === 'gone') {
        res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Gone');
        return;
      }
      sendJson(req, res, buildRemovableEvent(origins), {
        etag: '"removable-v1"',
        lastModified: 'Sun, 20 Dec 2026 12:00:00 GMT'
      });
      return;
    }

    // Redirect conditional-header stripping endpoint
    if (pathname === '/events/redir-source.json') {
      if (state.redirectSourceMode === 'redirect') {
        res.writeHead(302, { Location: '/events/summit-redirect-target.json' });
        res.end();
        return;
      }
      sendJson(req, res, buildRedirectTargetEvent(origins), {
        etag: '"redir-v1"',
        lastModified: 'Sun, 20 Dec 2026 12:00:00 GMT'
      });
      return;
    }

    if (pathname === '/events/summit-redirect-target.json') {
      sendJson(req, res, buildRedirectTargetEvent(origins), {
        etag: '"redir-target-v1"'
      });
      return;
    }

    // Organizer autumn meetup page & native JSON (Issue #26 reconciliation)
    if (pathname === '/events/autumn-meetup') {
      const headExtra =
        state.nativeAutumnMode === 'no-link'
          ? ''
          : `<link rel="alternate" type="application/vnd.openajang+json" href="/events/autumn-meetup.openajang.json">`;
      sendHtml(
        res,
        htmlPage({
          title: 'Autumn Civic Meetup 2027',
          headExtra,
          body: '<p>Evening gathering for local organizers and open-standards maintainers.</p>'
        }),
        {
          etag: state.nativeAutumnMode === 'no-link' ? '"html-autumn-nolink"' : '"html-autumn-native"'
        }
      );
      return;
    }

    if (pathname === '/events/autumn-meetup.openajang.json') {
      if (state.nativeAutumnMode === 'no-link') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      if (state.nativeAutumnMode === 'cancelled') {
        sendJson(req, res, buildNativeAutumnCancelled(origins), {
          etag: '"native-autumn-cancelled"',
          lastModified: 'Thu, 24 Dec 2026 09:00:00 GMT'
        });
        return;
      }
      sendJson(req, res, buildNativeAutumnEvent(origins), {
        etag: '"native-autumn-v1"',
        lastModified: 'Fri, 18 Dec 2026 09:00:00 GMT'
      });
      return;
    }

    // Lifecycle fixtures (HTML + JSON)
    const lifecycleRoutes = [
      ['/events/date-only', buildDateOnlyEvent, '"date-only-v1"'],
      ['/events/postponed', buildPostponedEvent, '"postponed-v1"'],
      ['/events/rescheduled', buildRescheduledEvent, '"rescheduled-v1"'],
      ['/events/cancelled', buildCancelledEvent, '"cancelled-v1"'],
      ['/events/past-timed', buildPastTimedEvent, '"past-timed-v1"'],
      ['/events/past-date-only', buildPastDateOnlyEvent, '"past-date-only-v1"']
    ];
    for (const [basePath, builder, etag] of lifecycleRoutes) {
      if (pathname === basePath) {
        sendHtml(
          res,
          htmlPage({
            title: builder(origins).title,
            headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="${basePath}.openajang.json">`
          })
        );
        return;
      }
      if (pathname === `${basePath}.openajang.json`) {
        sendJson(req, res, builder(origins), { etag });
        return;
      }
    }

    // Cross-origin JSON linked from Origin A HTML
    if (pathname === '/events/cross-origin') {
      sendHtml(
        res,
        htmlPage({
          title: 'Cross-Origin Hosted Seminar',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="${originB}/events/cross-origin.openajang.json">`
        })
      );
      return;
    }

    // Duplicate distinct HTML alternate links (ambiguous-links)
    if (pathname === '/events/ambiguous') {
      sendHtml(
        res,
        htmlPage({
          title: 'Ambiguous Links Page',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="/events/summit.openajang.json">
  <link rel="alternate" type="application/vnd.openajang+json" href="/events/date-only.openajang.json">`
        })
      );
      return;
    }

    // Mismatched event.url HTML page (relationship-mismatch)
    if (pathname === '/events/mismatch') {
      sendHtml(
        res,
        htmlPage({
          title: 'Mismatched Event URL',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="/events/mismatch.openajang.json">`
        })
      );
      return;
    }
    if (pathname === '/events/mismatch.openajang.json') {
      sendJson(req, res, buildMismatchedUrlEvent(origins), { etag: '"mismatch-v1"' });
      return;
    }

    // Implicit <head> + inert <template> HTML discovery
    if (pathname === '/events/implicit-head') {
      sendHtml(
        res,
        `<!DOCTYPE html><meta charset="utf-8"><template><link rel="alternate" type="application/vnd.openajang+json" href="/events/summit.openajang.json"></template><link rel="alternate" type="application/vnd.openajang+json" href="/events/implicit-head.openajang.json"><p>Implicit head page.</p>`
      );
      return;
    }
    if (pathname === '/events/implicit-head.openajang.json') {
      sendJson(req, res, buildImplicitHeadEvent(origins), { etag: '"implicit-v1"' });
      return;
    }

    // Credential-bearing alternate link
    if (pathname === '/events/cred-link') {
      sendHtml(
        res,
        htmlPage({
          title: 'Credential Link Page',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="https://user:pass@example.org/event.json">`
        })
      );
      return;
    }

    // Redirect with Set-Cookie to verify cookies are never echoed
    if (pathname === '/events/redirect-cookie-hop') {
      res.writeHead(302, {
        Location: '/events/cookie-check.json',
        'Set-Cookie': 'oa_session=secret123; Path=/; HttpOnly'
      });
      res.end();
      return;
    }
    if (pathname === '/events/cookie-check.json') {
      sendJson(req, res, buildRedirectTargetEvent(origins), {
        etag: '"cookie-check-v1"',
        extraHeaders: {
          'Set-Cookie': 'oa_track=do_not_echo; Path=/'
        }
      });
      return;
    }

    // Redirects to private / loopback destinations
    if (pathname === '/events/redirect-to-private') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
      return;
    }
    if (pathname === '/events/redirect-to-loopback') {
      res.writeHead(302, { Location: `${originA}/events/summit.openajang.json` });
      res.end();
      return;
    }

    // Slow stream timeout endpoint
    if (pathname === '/events/slow') {
      sendSlowResponse(res);
      return;
    }

    // Gzip decompression bomb (~3 MiB spaces compressed to a few KB)
    if (pathname === '/events/gzip-bomb.json') {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openajang+json; charset=utf-8',
        'Content-Encoding': 'gzip'
      });
      const gz = zlib.createGzip();
      gz.pipe(res);
      gz.end(Buffer.alloc(3 * 1024 * 1024, 0x20));
      return;
    }

    // Uncompressed oversized wire body (> 1.2 MiB)
    if (pathname === '/events/oversized.json') {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openajang+json; charset=utf-8'
      });
      res.end(Buffer.alloc(1280 * 1024, 0x20));
      return;
    }

    // Standalone invalid JSON endpoints
    if (pathname === '/events/invalid-missing.json') {
      sendJson(req, res, invalid.missingRequired, { contentType: 'application/json' });
      return;
    }
    if (pathname === '/events/invalid-dup-keys.json') {
      sendJson(req, res, invalid.duplicateKeys, { contentType: 'application/json' });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  const serverB = http.createServer((req, res) => {
    const parsed = recordRequest('B', req);
    const pathname = parsed.pathname;
    const origins = { originA, originB, originC };

    if (pathname === '/events/converted-autumn.openajang.json') {
      switch (state.convertedMode) {
        case 'survivor':
          sendJson(req, res, buildConvertedAutumnSurvivor(origins), {
            etag: '"converted-autumn-v2"',
            lastModified: 'Tue, 22 Dec 2026 10:00:00 GMT'
          });
          return;
        case 'survivor-rollback':
          sendJson(req, res, buildConvertedAutumnSurvivorRollback(origins), {
            etag: '"converted-autumn-rollback"',
            lastModified: 'Wed, 23 Dec 2026 10:00:00 GMT'
          });
          return;
        case 'swap-native-id':
          sendJson(req, res, buildNativeAutumnEvent(origins), {
            etag: '"converted-autumn-swap-native"',
            lastModified: 'Fri, 18 Dec 2026 09:00:00 GMT'
          });
          return;
        case 'redirect-to-native':
          res.writeHead(301, { Location: `${originA}/events/autumn-meetup.openajang.json` });
          res.end();
          return;
        case 'gone':
          res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Gone');
          return;
        case 'survivor-cancelled':
          sendJson(req, res, buildConvertedAutumnSurvivorCancelled(origins), {
            etag: '"converted-autumn-cancelled"',
            lastModified: 'Wed, 23 Dec 2026 12:00:00 GMT'
          });
          return;
        case 'initial':
        default:
          sendJson(req, res, buildConvertedAutumnInitial(origins), {
            etag: '"converted-autumn-v1"',
            lastModified: 'Sun, 20 Dec 2026 12:00:00 GMT'
          });
          return;
      }
    }

    if (pathname === '/events/cross-origin.openajang.json') {
      sendJson(req, res, buildCrossOriginEvent(origins), {
        etag: '"cross-origin-v1"',
        lastModified: 'Sat, 19 Dec 2026 12:00:00 GMT'
      });
      return;
    }

    if (pathname === '/events.atom') {
      const xml = buildAtomFeedXml({ originB, snapshot: state.feedSnapshot });
      const etag = state.feedSnapshot === 1 ? '"feed-snap-1"' : '"feed-snap-2"';
      if (maybeSend304(req, res, { etag })) return;
      res.writeHead(200, {
        'Content-Type': 'application/atom+xml; charset=utf-8',
        ETag: etag
      });
      res.end(xml);
      return;
    }

    if (pathname === '/events/f1.openajang.json') {
      const event = state.f1Mode === 'v2' ? buildFeedEventF1V2(origins) : buildFeedEventF1V1(origins);
      const etag = state.f1Mode === 'v2' ? '"f1-v2"' : '"f1-v1"';
      const lastModified =
        state.f1Mode === 'v2' ? 'Thu, 24 Dec 2026 09:00:00 GMT' : 'Tue, 15 Dec 2026 09:00:00 GMT';
      sendJson(req, res, event, { etag, lastModified });
      return;
    }

    if (pathname === '/events/f2.openajang.json') {
      sendJson(req, res, buildFeedEventF2(origins), {
        etag: '"f2-v1"',
        lastModified: 'Wed, 16 Dec 2026 09:00:00 GMT'
      });
      return;
    }

    if (pathname === '/events/f1') {
      sendHtml(
        res,
        htmlPage({
          title: 'Feed Event One',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="/events/f1.openajang.json">`
        })
      );
      return;
    }

    if (pathname === '/events/f2') {
      sendHtml(
        res,
        htmlPage({
          title: 'Feed Event Two',
          headExtra: `<link rel="alternate" type="application/vnd.openajang+json" href="/events/f2.openajang.json">`
        })
      );
      return;
    }

    if (pathname === '/') {
      sendHtml(
        res,
        htmlPage({
          title: 'Origin B Feed Service',
          headExtra: `<link rel="alternate" type="application/atom+xml" href="/events.atom">`
        })
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  const serverC = http.createServer((req, res) => {
    const parsed = recordRequest('C', req);
    const pathname = parsed.pathname;
    const origins = { originA, originB, originC };

    if (pathname === '/events/competing-summit.openajang.json') {
      sendJson(req, res, buildCompetingOriginCEvent(origins), {
        etag: '"origin-c-hijack-v1"',
        lastModified: 'Fri, 25 Dec 2026 12:00:00 GMT'
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  serverA.on('connection', trackSocket);
  serverB.on('connection', trackSocket);
  serverC.on('connection', trackSocket);

  [originA, originB, originC] = await Promise.all([
    listenEphemeral(serverA),
    listenEphemeral(serverB),
    listenEphemeral(serverC)
  ]);

  return {
    origins: { originA, originB, originC },
    state,
    setSummitMode(mode) {
      state.summitMode = mode;
    },
    setRemovableMode(mode) {
      state.removableMode = mode;
    },
    setRedirectSourceMode(mode) {
      state.redirectSourceMode = mode;
    },
    setFeedSnapshot(snapshot) {
      state.feedSnapshot = snapshot;
    },
    setF1Mode(mode) {
      state.f1Mode = mode;
    },
    setConvertedMode(mode) {
      state.convertedMode = mode;
    },
    setNativeAutumnMode(mode) {
      state.nativeAutumnMode = mode;
    },
    reset() {
      state.summitMode = 'v1';
      state.removableMode = 'v1';
      state.redirectSourceMode = 'v1';
      state.feedSnapshot = 1;
      state.f1Mode = 'v1';
      state.convertedMode = 'initial';
      state.nativeAutumnMode = 'no-link';
      requests.length = 0;
    },
    clearRequests() {
      requests.length = 0;
    },
    getRequests({ origin, path } = {}) {
      return requests.filter((entry) => {
        if (origin && entry.origin !== origin) return false;
        if (path && entry.path !== path) return false;
        return true;
      });
    },
    async close() {
      await Promise.all([
        closeServer(serverA, sockets),
        closeServer(serverB, sockets),
        closeServer(serverC, sockets)
      ]);
    }
  };
}
