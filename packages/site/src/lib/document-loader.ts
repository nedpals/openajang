export const MAX_DOCUMENT_BYTES = 1024 * 1024;
export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

export type DocumentLoadErrorKind =
  | 'invalid-url'
  | 'cors-blocked'
  | 'timeout'
  | 'too-large'
  | 'http-error'
  | 'invalid-utf8'
  | 'empty'
  | 'unknown';

export type DocumentSourceMode = 'client-cors' | 'hosted-resolver';

export interface LoadedDocument {
  ok: true;
  text: string;
  finalUrl: string;
  contentType: string | null;
  sourceMode: DocumentSourceMode;
  discoveryUrl?: string | null;
  redirectCount?: number;
  headers?: Record<string, string>;
}

export interface DocumentLoadFailure {
  ok: false;
  kind: DocumentLoadErrorKind;
  message: string;
  status?: number;
}

export type DocumentLoadResult = LoadedDocument | DocumentLoadFailure;

export interface DocumentLoadOptions {
  signal?: AbortSignal;
  baseUrl?: string;
}

/**
 * Seam for fetching remote OpenAjang documents. Both the browser-side
 * `ClientCorsAdapter` and a future edge/worker `HostedResolverAdapter` backed
 * by `@openajang/resolver` satisfy this contract.
 */
export interface DocumentLoader {
  readonly mode: DocumentSourceMode;
  loadUrl(url: string, options?: DocumentLoadOptions): Promise<DocumentLoadResult>;
}

export interface ClientCorsAdapterOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

function formatByteLimit(maxBytes: number): string {
  if (maxBytes === MAX_DOCUMENT_BYTES) return '1 MiB';
  return `${maxBytes.toLocaleString('en-US')} bytes`;
}

function parseHttpUrl(rawUrl: string, baseUrl?: string): URL | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException) {
    return error.name === 'AbortError' || error.name === 'TimeoutError';
  }
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function extractHeaders(response: Response): {
  contentType: string | null;
  headers?: Record<string, string>;
} {
  if (!response.headers) return { contentType: null };
  const contentType =
    typeof response.headers.get === 'function' ? response.headers.get('content-type') : null;
  if (typeof response.headers.forEach !== 'function') {
    return { contentType };
  }
  const collected: Record<string, string> = {};
  let hasHeaders = false;
  response.headers.forEach((value, key) => {
    collected[key.toLowerCase()] = value;
    hasHeaders = true;
  });
  return hasHeaders ? { contentType, headers: collected } : { contentType };
}

async function readResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | DocumentLoadFailure> {
  const tooLargeFailure = (): DocumentLoadFailure => ({
    ok: false,
    kind: 'too-large',
    message: `The document exceeds the ${formatByteLimit(maxBytes)} limit.`,
  });

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return tooLargeFailure();
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Reader may already be released or cancelled.
      }
    }
    if (size === 0) {
      return {
        ok: false,
        kind: 'empty',
        message: 'The response was empty.',
      };
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes };
  }

  if (typeof response.arrayBuffer === 'function') {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      return tooLargeFailure();
    }
    if (buffer.byteLength === 0) {
      return {
        ok: false,
        kind: 'empty',
        message: 'The response was empty.',
      };
    }
    return { ok: true, bytes: new Uint8Array(buffer) };
  }

  return {
    ok: false,
    kind: 'empty',
    message: 'The response was empty.',
  };
}

/**
 * Browser-safe `DocumentLoader` that fetches public HTTP/HTTPS URLs directly
 * with `credentials: 'omit'`, timeout enforcement, streaming byte limits, and
 * fatal UTF-8 decoding.
 */
export class ClientCorsAdapter implements DocumentLoader {
  readonly mode: DocumentSourceMode = 'client-cors';
  private readonly fetchImpl?: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  constructor(options: ClientCorsAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    this.maxBytes = options.maxBytes ?? MAX_DOCUMENT_BYTES;
  }

  async loadUrl(url: string, options: DocumentLoadOptions = {}): Promise<DocumentLoadResult> {
    const parsedUrl = parseHttpUrl(url, options.baseUrl);
    if (!parsedUrl) {
      return {
        ok: false,
        kind: 'invalid-url',
        message: 'Enter a valid HTTP or HTTPS URL without embedded credentials.',
      };
    }

    const callerSignal = options.signal;
    if (callerSignal?.aborted) {
      return {
        ok: false,
        kind: 'timeout',
        message: 'The request was cancelled.',
      };
    }

    const fetchFn = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return {
        ok: false,
        kind: 'unknown',
        message: 'Fetch is not available in this environment.',
      };
    }

    const controller = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => {
      controller.abort(callerSignal?.reason ?? new DOMException('Request aborted', 'AbortError'));
    };

    if (callerSignal) {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('Request timed out', 'AbortError'));
    }, this.timeoutMs);

    try {
      const response = await fetchFn(parsedUrl.href, {
        signal: controller.signal,
        credentials: 'omit',
      });

      if (!response.ok) {
        return {
          ok: false,
          kind: 'http-error',
          status: response.status,
          message: `The server returned HTTP ${response.status}.`,
        };
      }

      const bodyResult = await readResponseBytes(response, this.maxBytes);
      if (!bodyResult.ok) {
        return bodyResult;
      }

      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bodyResult.bytes);
      } catch {
        return {
          ok: false,
          kind: 'invalid-utf8',
          message: 'The response could not be decoded as valid UTF-8 text.',
        };
      }

      const { contentType, headers } = extractHeaders(response);
      return {
        ok: true,
        text,
        finalUrl: response.url || parsedUrl.href,
        contentType,
        sourceMode: this.mode,
        ...(headers ? { headers } : {}),
      };
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return {
          ok: false,
          kind: 'timeout',
          message: timedOut
            ? 'The request timed out. Try again.'
            : 'The request was cancelled.',
        };
      }
      if (error instanceof TypeError) {
        return {
          ok: false,
          kind: 'cors-blocked',
          message:
            'Could not fetch this URL. Check the address, network reachability, and whether the host permits CORS.',
        };
      }
      return {
        ok: false,
        kind: 'unknown',
        message: error instanceof Error ? error.message : 'An unknown error occurred.',
      };
    } finally {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }
}
