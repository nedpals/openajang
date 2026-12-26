import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  ClientCorsAdapter,
  DEFAULT_FETCH_TIMEOUT_MS,
  MAX_DOCUMENT_BYTES,
  type DocumentLoader,
} from '../src/lib/document-loader.ts';

function streamingResponse(
  chunks: Uint8Array[],
  init: { status?: number; headers?: Record<string, string>; onCancel?: () => void } = {},
): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    },
    cancel() {
      init.onCancel?.();
    },
  });
  return new Response(body, {
    status: init.status ?? 200,
    headers: init.headers,
  });
}

test('ClientCorsAdapter exposes mode and default constants matching the DocumentLoader seam', () => {
  assert.equal(MAX_DOCUMENT_BYTES, 1024 * 1024);
  assert.equal(DEFAULT_FETCH_TIMEOUT_MS, 10_000);
  const loader: DocumentLoader = new ClientCorsAdapter();
  assert.equal(loader.mode, 'client-cors');
});

test('loads valid UTF-8 JSON with contentType, headers, and credentials omitted', async () => {
  let receivedInit: RequestInit | undefined;
  const payload = JSON.stringify({ openajang: '0.1', title: 'Test Event' });
  const adapter = new ClientCorsAdapter({
    fetchImpl: async (input, init) => {
      assert.equal(String(input), 'https://events.example.org/event.json');
      receivedInit = init;
      return new Response(payload, {
        status: 200,
        headers: { 'content-type': 'application/vnd.openajang+json; charset=utf-8' },
      });
    },
  });

  const result = await adapter.loadUrl('https://events.example.org/event.json');
  assert.equal(result.ok, true);
  assert.equal(receivedInit?.credentials, 'omit');
  assert.equal(result.text, payload);
  assert.equal(result.sourceMode, 'client-cors');
  assert.equal(result.finalUrl, 'https://events.example.org/event.json');
  assert.equal(result.contentType, 'application/vnd.openajang+json; charset=utf-8');
  assert.equal(result.headers?.['content-type'], 'application/vnd.openajang+json; charset=utf-8');
});

test('falls back to arrayBuffer when mock response has no streaming body', async () => {
  const bytes = new TextEncoder().encode('{"ok":true}');
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () =>
      ({
        ok: true,
        status: 200,
        url: 'https://events.example.org/final.json',
        headers: new Headers({ 'content-type': 'application/json' }),
        body: null,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      }) as unknown as Response,
  });

  const result = await adapter.loadUrl('https://events.example.org/start.json');
  assert.equal(result.ok, true);
  assert.equal(result.text, '{"ok":true}');
  assert.equal(result.finalUrl, 'https://events.example.org/final.json');
  assert.equal(result.contentType, 'application/json');
});

test('maps fetch TypeError to cors-blocked with explanatory message', async () => {
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });

  const result = await adapter.loadUrl('https://blocked.example.org/event.json');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'cors-blocked');
  assert.match(result.message, /CORS/i);
  assert.match(result.message, /network/i);
});

test('maps non-OK HTTP responses to http-error with status code', async () => {
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });

  const result = await adapter.loadUrl('https://events.example.org/missing.json');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'http-error');
  assert.equal(result.status, 404);
  assert.match(result.message, /404/);
});

test('enforces >1 MiB streaming body limit and cancels the reader', async () => {
  let cancelled = false;
  const half = new Uint8Array(600 * 1024).fill(0x61);
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () =>
      streamingResponse([half, half, half], {
        headers: { 'content-type': 'application/json' },
        onCancel: () => {
          cancelled = true;
        },
      }),
  });

  const result = await adapter.loadUrl('https://events.example.org/huge.json');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'too-large');
  assert.equal(cancelled, true);
  assert.match(result.message, /1 MiB/);
});

test('maps request timeout to timeout error kind', async () => {
  const adapter = new ClientCorsAdapter({
    timeoutMs: 25,
    fetchImpl: async (_input, init) =>
      await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted.', 'AbortError')),
          { once: true },
        );
      }),
  });

  const result = await adapter.loadUrl('https://slow.example.org/event.json');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'timeout');
  assert.match(result.message, /timed out/i);
});

test('honors pre-aborted caller signal without invoking fetch', async () => {
  let called = false;
  const controller = new AbortController();
  controller.abort();
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () => {
      called = true;
      return new Response('{}', { status: 200 });
    },
  });

  const result = await adapter.loadUrl('https://events.example.org/event.json', {
    signal: controller.signal,
  });
  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'timeout');
});

test('rejects invalid protocols, malformed URLs, and embedded credentials', async () => {
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () => {
      throw new Error('fetch should not be called');
    },
  });

  for (const badUrl of [
    '',
    'javascript:alert(1)',
    'ftp://events.example.org/event.json',
    'file:///etc/passwd',
    'https://user:pass@events.example.org/event.json',
    'https://user@events.example.org/event.json',
    'not a url',
  ]) {
    const result = await adapter.loadUrl(badUrl);
    assert.equal(result.ok, false, `Expected failure for ${badUrl}`);
    assert.equal(result.kind, 'invalid-url', `Expected invalid-url for ${badUrl}`);
  }
});

test('rejects invalid UTF-8 bytes with invalid-utf8 instead of cors-blocked', async () => {
  const invalidUtf8 = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () =>
      streamingResponse([invalidUtf8], {
        headers: { 'content-type': 'application/json' },
      }),
  });

  const result = await adapter.loadUrl('https://events.example.org/bad-utf8.json');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'invalid-utf8');
});

test('rejects empty responses with empty error kind', async () => {
  const adapter = new ClientCorsAdapter({
    fetchImpl: async () => new Response('', { status: 200 }),
  });

  const result = await adapter.loadUrl('https://events.example.org/empty.json');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'empty');
});
