import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createNodeTransport,
  resolveOpenAjang,
  ResolverSecurityError
} from '../dist/node.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../');
const SAMPLE_EVENT = fs.readFileSync(
  path.join(ROOT, 'examples/pycon-davao-2026.openajang.json'),
  'utf-8'
);

/**
 * Helper that builds a fake Node ClientRequest + IncomingMessage pair for testing
 * DNS pinning and socket-level destination verification without external network access.
 */
function createFakeRequest(onConnect) {
  const req = new EventEmitter();
  let destroyed = false;
  req.destroy = () => {
    destroyed = true;
    req.destroyed = true;
  };
  req.destroyed = false;
  req.end = () => {
    queueMicrotask(() => {
      if (destroyed) return;
      onConnect(req);
    });
  };
  return req;
}

function createFakeResponse(statusCode, headers, body = '') {
  const res = new EventEmitter();
  res.statusCode = statusCode;
  res.headers = headers;
  res.destroy = () => {
    res.destroyed = true;
  };
  res.pipe = () => {
    throw new Error('pipe not expected in fake response');
  };
  queueMicrotask(() => {
    if (body) res.emit('data', Buffer.from(body, 'utf-8'));
    res.emit('end');
  });
  return res;
}

test('Node transport pins validated DNS answers and does not re-query attacker DNS', async () => {
  const originalRequest = http.request;
  let dnsCalls = 0;
  const capturedLookups = [];

  const dnsLookup = async () => {
    dnsCalls++;
    if (dnsCalls === 1) {
      return [{ address: '93.184.216.34', family: 4 }];
    }
    // Second lookup simulates DNS rebinding flipping to loopback.
    return [{ address: '127.0.0.1', family: 4 }];
  };

  http.request = ((options: any, callback: any) => {
    // Invoke Node's lookup callback twice to confirm it always returns the pinned answer.
    options.lookup(options.hostname, { all: true }, (err: any, entries: any) => {
      assert.equal(err, null);
      capturedLookups.push(entries);
    });
    options.lookup(options.hostname, {}, (err: any, address: any, family: any) => {
      assert.equal(err, null);
      capturedLookups.push([{ address, family }]);
    });

    return createFakeRequest((req) => {
      const socket = new EventEmitter();
      Object.assign(socket, { connecting: false, remoteAddress: '93.184.216.34' });
      req.emit('socket', socket);
      const res = createFakeResponse(
        200,
        { 'content-type': 'application/vnd.openajang+json; charset=utf-8' },
        SAMPLE_EVENT
      );
      callback(res);
    });
  }) as typeof http.request;

  try {
    const transport = createNodeTransport({ dnsLookup });
    const result = await transport.request({
      url: new URL('http://rebind.example/event.json'),
      headers: {},
      maxBytes: 1024 * 1024,
      allowPrivateIps: false,
      signal: AbortSignal.timeout(2000)
    });

    assert.equal(result.status, 200);
    assert.equal(dnsCalls, 1, 'dnsLookup must be called once per hop and pinned');
    assert.deepEqual(capturedLookups, [
      [{ address: '93.184.216.34', family: 4 }],
      [{ address: '93.184.216.34', family: 4 }]
    ]);
  } finally {
    http.request = originalRequest;
  }
});

test('subsequent request after DNS rebinding to loopback is blocked before connecting', async () => {
  const originalRequest = http.request;
  let dnsCalls = 0;
  let socketAttempts = 0;

  const dnsLookup = async () => {
    dnsCalls++;
    if (dnsCalls === 1) return [{ address: '93.184.216.34', family: 4 }];
    return [{ address: '127.0.0.1', family: 4 }];
  };

  http.request = ((_options: any, callback: any) => {
    socketAttempts++;
    return createFakeRequest((req) => {
      const socket = new EventEmitter();
      Object.assign(socket, { connecting: false, remoteAddress: '93.184.216.34' });
      req.emit('socket', socket);
      callback(
        createFakeResponse(
          200,
          { 'content-type': 'application/vnd.openajang+json; charset=utf-8' },
          SAMPLE_EVENT
        )
      );
    });
  }) as typeof http.request;

  try {
    const first = await resolveOpenAjang('http://flip.example/event.json', { dnsLookup });
    assert.equal(first.provenance.sourceHost, 'flip.example');
    assert.equal(socketAttempts, 1);

    await assert.rejects(
      () => resolveOpenAjang('http://flip.example/event.json', { dnsLookup }),
      ResolverSecurityError
    );
    assert.equal(dnsCalls, 2);
    assert.equal(socketAttempts, 1, 'rebound private IP must be blocked before opening a socket');
  } finally {
    http.request = originalRequest;
  }
});

test('Node transport blocks non-public actual socket destination IP on connect', async () => {
  for (const privateIp of ['127.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    const originalRequest = http.request;
    let requestDestroyed = false;

    http.request = ((_options: any, callback: any) => {
      const req = createFakeRequest((r) => {
        const socket = new EventEmitter();
        Object.assign(socket, { connecting: true, remoteAddress: undefined });
        r.emit('socket', socket);
        // Simulate OS/proxy connecting the socket to a private IP despite public DNS answer.
        Object.assign(socket, { remoteAddress: privateIp });
        socket.emit('connect');
        // Emit response afterwards to prove transport already failed and aborted.
        if (!r.destroyed) {
          callback(createFakeResponse(200, { 'content-type': 'application/json' }, SAMPLE_EVENT));
        }
      });
      const origDestroy = req.destroy.bind(req);
      req.destroy = () => {
        requestDestroyed = true;
        origDestroy();
      };
      return req;
    }) as typeof http.request;

    try {
      await assert.rejects(
        () =>
          resolveOpenAjang('http://spoofed-socket.example/event.json', {
            dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }]
          }),
        (err: unknown) => {
          assert.ok(err instanceof ResolverSecurityError);
          assert.match(err.message, /non-public actual destination IP/i);
          return true;
        }
      );
      assert.equal(requestDestroyed, true, `expected request destroyed for ${privateIp}`);
    } finally {
      http.request = originalRequest;
    }
  }
});

test('redirect from allowed public host to hostname resolving to private IP is rejected on hop 2', async () => {
  const cases = [
    { targetHost: 'hop-loopback.example', ip: '127.0.0.1', family: 4 as const },
    { targetHost: 'hop-metadata.example', ip: '169.254.169.254', family: 4 as const },
    { targetHost: 'hop-v6-loopback.example', ip: '::1', family: 6 as const },
    { targetHost: 'hop-v4-mapped.example', ip: '::ffff:127.0.0.1', family: 6 as const }
  ];

  for (const { targetHost, ip, family } of cases) {
    const originalRequest = http.request;
    const requestedHosts: string[] = [];

    const dnsLookup = async (hostname: string) => {
      if (hostname === 'allowed.example') {
        return [{ address: '93.184.216.34', family: 4 as const }];
      }
      if (hostname === targetHost) {
        return [{ address: ip, family }];
      }
      throw new Error(`Unexpected DNS lookup for ${hostname}`);
    };

    http.request = ((options: any, callback: any) => {
      requestedHosts.push(options.hostname);
      return createFakeRequest((req) => {
        const socket = new EventEmitter();
        Object.assign(socket, { connecting: false, remoteAddress: '93.184.216.34' });
        req.emit('socket', socket);
        callback(
          createFakeResponse(302, {
            location: `http://${targetHost}/secret.json`
          })
        );
      });
    }) as typeof http.request;

    try {
      await assert.rejects(
        () => resolveOpenAjang('http://allowed.example/start.json', { dnsLookup }),
        (err: unknown) => {
          assert.ok(err instanceof ResolverSecurityError);
          assert.match(err.message, /SSRF blocked/i);
          return true;
        },
        `expected redirect to ${targetHost} (${ip}) to be blocked`
      );
      assert.deepEqual(
        requestedHosts,
        ['allowed.example'],
        `hop 2 request to ${targetHost} (${ip}) must never be sent`
      );
    } finally {
      http.request = originalRequest;
    }
  }
});

test('redirect to host returning mixed public and private DNS answers is rejected on hop 2', async () => {
  const originalRequest = http.request;
  const requestedHosts: string[] = [];

  const dnsLookup = async (hostname: string) => {
    if (hostname === 'allowed-mixed.example') {
      return [{ address: '93.184.216.34', family: 4 as const }];
    }
    if (hostname === 'mixed-target.example') {
      return [
        { address: '93.184.216.34', family: 4 as const },
        { address: '10.0.0.5', family: 4 as const }
      ];
    }
    throw new Error(`Unexpected DNS lookup for ${hostname}`);
  };

  http.request = ((options: any, callback: any) => {
    requestedHosts.push(options.hostname);
    return createFakeRequest((req) => {
      const socket = new EventEmitter();
      Object.assign(socket, { connecting: false, remoteAddress: '93.184.216.34' });
      req.emit('socket', socket);
      callback(
        createFakeResponse(302, {
          location: 'http://mixed-target.example/event.json'
        })
      );
    });
  }) as typeof http.request;

  try {
    await assert.rejects(
      () => resolveOpenAjang('http://allowed-mixed.example/start.json', { dnsLookup }),
      ResolverSecurityError
    );
    assert.deepEqual(requestedHosts, ['allowed-mixed.example']);
  } finally {
    http.request = originalRequest;
  }
});
