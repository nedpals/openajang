import ipaddr from 'ipaddr.js';
import { parse as parseLanguageTag } from 'bcp-47';
import type { Diagnostic } from './types.js';

/**
 * Standard media type for OpenAjang documents.
 */
export const MEDIA_TYPE = 'application/vnd.openajang+json';

export class OpenAjangValidationError extends Error {
  constructor(message: string, public readonly diagnostics: Diagnostic[] = [{ code: 'invalid', path: '', message }]) {
    super(message);
    this.name = 'OpenAjangValidationError';
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STAMP_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Checks if a string is a strict full calendar date (YYYY-MM-DD).
 */
export function isFullDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y === 0 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Parsed representation of an RFC 3339 date-time instant.
 * Stores timestamp in milliseconds, fractional seconds string, and total epoch seconds as BigInt for microsecond precision.
 */
export interface ParsedStamp {
  epochSeconds: number;
  fractional: string;
  totalMicroseconds: bigint;
}

/**
 * Parses an RFC 3339 date-time with strict known-offset requirements.
 * Rejects leap seconds (:60), unknown offset (-00:00), and invalid offsets.
 */
export function parseStamp(value: string): ParsedStamp {
  const m = value.match(STAMP_RE);
  if (!m) {
    throw new OpenAjangValidationError('Expected known-offset date-time');
  }
  const base = m[1];
  const frac = m[2] || '';
  const offset = m[3];

  if (offset === '-00:00') {
    throw new OpenAjangValidationError('Expected known-offset date-time (-00:00 is forbidden)');
  }

  if (offset !== 'Z') {
    const offH = parseInt(offset.slice(1, 3), 10);
    const offM = parseInt(offset.slice(4), 10);
    if (offH > 23 || offM > 59) {
      throw new OpenAjangValidationError('Invalid offset');
    }
  }

  const [datePart, timePart] = base.split('T');
  if (!isFullDate(datePart)) {
    throw new OpenAjangValidationError('Invalid date in timestamp');
  }
  const [th, tm, ts] = timePart.split(':').map(Number);
  if (th > 23 || tm > 59 || ts > 59) {
    throw new OpenAjangValidationError('Invalid time in timestamp (seconds must be 00-59)');
  }

  const isoStr = base + (offset === 'Z' ? '+00:00' : offset);
  const dateObj = new Date(isoStr);
  if (isNaN(dateObj.getTime())) {
    throw new OpenAjangValidationError('Invalid date-time instant');
  }

  const epochSeconds = Math.floor(dateObj.getTime() / 1000);
  let fracPadded = '';
  if (frac && frac.startsWith('.')) {
    const digits = frac.slice(1);
    fracPadded = (digits + '000000000').slice(0, 9); // nanoseconds
  } else {
    fracPadded = '000000000';
  }
  const totalMicroseconds = BigInt(epochSeconds) * 1000000n + BigInt(fracPadded.slice(0, 6));

  return {
    epochSeconds,
    fractional: frac,
    totalMicroseconds
  };
}

/**
 * Compare two parsed timestamps. Returns < 0 if a < b, 0 if a == b, > 0 if a > b.
 */
export function compareStamps(a: string, b: string): number {
  const sa = parseStamp(a);
  const sb = parseStamp(b);

  if (sa.epochSeconds !== sb.epochSeconds) {
    return sa.epochSeconds - sb.epochSeconds;
  }
  const fa = sa.fractional ? sa.fractional.slice(1) : '0';
  const fb = sb.fractional ? sb.fractional.slice(1) : '0';
  const maxLen = Math.max(fa.length, fb.length);
  const faPad = fa.padEnd(maxLen, '0');
  const fbPad = fb.padEnd(maxLen, '0');
  if (faPad < fbPad) return -1;
  if (faPad > fbPad) return 1;
  return 0;
}

const ASCII_VISIBLE_RE = /^[\x21-\x7e]+$/;

/**
 * Validates RFC 3986 URI syntax.
 */
export function isValidUri(value: string): boolean {
  if (typeof value !== 'string' || !ASCII_VISIBLE_RE.test(value)) return false;
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(value);
  if (!match) return false;
  const pchar = "(?:[A-Za-z0-9._~!$&'()*+,;=:@-]|%[0-9A-Fa-f]{2})";
  const query = new RegExp(`^(?:${pchar}|[/?])*$`);
  if (!query.test(match[3] ?? '') || !query.test(match[4] ?? '')) return false;
  let path = match[2];
  if (path.startsWith('//')) {
    const slash = path.indexOf('/', 2);
    const authority = path.slice(2, slash < 0 ? undefined : slash);
    path = slash < 0 ? '' : path.slice(slash);
    const at = authority.lastIndexOf('@');
    if (at !== -1) {
      if (authority.indexOf('@') !== at) return false;
      const userinfo = authority.slice(0, at);
      if (!new RegExp(`^(?:${pchar})*$`).test(userinfo)) return false;
    }
    const hostport = authority.slice(at + 1);
    if (hostport.startsWith('[')) {
      const literal = /^\[([^\]]+)\](?::[0-9]*)?$/.exec(hostport);
      if (!literal || literal[1].includes('%') || !(ipaddr.IPv6.isValid(literal[1]) || /^v[0-9A-Fa-f]+\.[A-Za-z0-9._~!$&'()*+,;=:-]+$/.test(literal[1]))) return false;
    } else if (!/^(?:[A-Za-z0-9._~!$&'()*+,;=-]|%[0-9A-Fa-f]{2})*(?::[0-9]*)?$/.test(hostport)) return false;
  }
  return new RegExp(`^(?:${pchar}|/)*$`).test(path);
}

/**
 * Validates HTTP or HTTPS URL per OpenAjang rules:
 * - RFC 3986 absolute URI with explicit "//authority"
 * - http or https scheme
 * - Nonempty authority host validated by the WHATWG URL parser
 * - No userinfo (username / password forbidden, including empty userinfo)
 * - Port if present must be 1-65535
 * - No backslashes, whitespace, or control characters
 */
export function isValidUrl(value: string): boolean {
  if (typeof value !== 'string' || !ASCII_VISIBLE_RE.test(value)) return false;
  if (value.includes('\\') || !isValidUri(value)) return false;
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/.exec(value);
  if (!match) return false;
  const scheme = match[1].toLowerCase();
  if ((scheme !== 'http' && scheme !== 'https') || !match[2] || match[2].includes('@')) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== `${scheme}:` || !parsed.hostname) return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port) {
      const port = Number(parsed.port);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
    }
    return true;
  } catch {
    return false;
  }
}

const EMAIL_ATEXT = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_DOMAIN_LABEL = /^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$/;

/** Removes RFC 5322 comments outside quoted strings. */
function stripEmailComments(value: string): string | null {
  let out = '';
  let inQuotes = false;
  let depth = 0;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (inQuotes) {
      out += ch;
      if (ch === '\\' && i + 1 < value.length) out += value[++i];
      else if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      out += ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (depth === 0) return null;
      depth--;
    } else if (depth === 0) {
      out += ch;
    }
  }

  return depth === 0 && !inQuotes ? out : null;
}

function splitEmailLocalWords(local: string): string[] | null {
  const words: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < local.length; i++) {
    const ch = local[i];
    if (inQuotes) {
      current += ch;
      if (ch === '\\' && i + 1 < local.length) current += local[++i];
      else if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      current += ch;
    } else if (ch === '.') {
      words.push(current);
      current = '';
    } else {
      current += ch;
    }
  }

  if (inQuotes) return null;
  words.push(current);
  return words;
}

function isValidQuotedLocalPart(word: string): boolean {
  if (word.length < 2 || !word.startsWith('"') || !word.endsWith('"')) return false;

  for (let i = 1; i < word.length - 1; i++) {
    const code = word.charCodeAt(i);
    if (code === 0x5c) {
      if (i + 1 >= word.length - 1) return false;
      const next = word.charCodeAt(i + 1);
      if (next < 0x20 || next === 0x7f) return false;
      i++;
      continue;
    }
    if (code === 0x22 || code === 0x7f || (code < 0x20 && code !== 0x09)) return false;
  }

  return true;
}

function isValidEmailLocalPart(local: string): boolean {
  const words = splitEmailLocalWords(local);
  if (!words || words.some((word) => word.length === 0)) return false;
  return words.every((word) =>
    word.startsWith('"') ? isValidQuotedLocalPart(word) : EMAIL_ATEXT.test(word)
  );
}

function isValidEmailDomain(domain: string): boolean {
  if (domain.startsWith('[') && domain.endsWith(']')) {
    const literal = domain.slice(1, -1);
    if (literal.startsWith('IPv6:')) return ipaddr.IPv6.isValid(literal.slice(5));
    return ipaddr.IPv4.isValid(literal);
  }
  if (/[^\p{L}\p{N}\p{M}._-]/u.test(domain)) return false;

  let ascii: string;
  try {
    ascii = new URL(`http://${domain}`).hostname;
  } catch {
    return false;
  }
  if (ascii.endsWith('.')) ascii = ascii.slice(0, -1);
  if (!ascii || ascii.length > 253) return false;
  if (ipaddr.IPv4.isValid(ascii) || ipaddr.IPv6.isValid(ascii)) return false;

  return ascii
    .split('.')
    .every((label) => label.length > 0 && label.length <= 63 && EMAIL_DOMAIN_LABEL.test(label));
}

/**
 * Validates public email address syntax without depending on Node.js built-ins.
 * Supports RFC 5322 local parts with comments outside quoted strings, punycoded
 * domains, single-label domains, and address literals. Rejects control
 * characters and line breaks.
 */
export function isValidEmail(value: string): boolean {
  if (typeof value !== 'string' || value.length > 254 || /[\r\n]/.test(value)) return false;

  const cleaned = stripEmailComments(value);
  if (cleaned === null) return false;

  let at = -1;
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes && ch === '\\') {
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === '@' && !inQuotes) {
      at = i;
    }
  }
  if (inQuotes || at <= 0 || at === cleaned.length - 1) return false;

  const local = cleaned.slice(0, at);
  const domain = cleaned.slice(at + 1);
  if (local.length > 64) return false;
  return isValidEmailLocalPart(local) && isValidEmailDomain(domain);
}

/**
 * Validates IANA Time Zone Database identifier using runtime Intl support.
 */
export function isValidTimeZone(value: string): boolean {
  if (typeof value !== 'string' || value.trim().length === 0 || /^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates BCP 47 language tag syntax.
 */
export function isValidLanguageTag(value: string): boolean {
  if (typeof value !== 'string' || !value) return false;
  let invalid = false;
  const parsed = parseLanguageTag(value, { warning: () => { invalid = true; } });
  return !invalid && Boolean(parsed.language || parsed.irregular || parsed.regular || parsed.privateuse?.length);
}

/**
 * Recursively checks that strings do not contain unpaired Unicode surrogates.
 */
export function checkUnicodeSurrogates(value: unknown, path = ''): void {
  if (typeof value === 'string') {
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        if (i + 1 >= value.length) {
          throw new OpenAjangValidationError(`Unpaired Unicode surrogate at ${path || 'root'}`);
        }
        const next = value.charCodeAt(i + 1);
        if (next < 0xdc00 || next > 0xdfff) {
          throw new OpenAjangValidationError(`Unpaired Unicode surrogate at ${path || 'root'}`);
        }
        i++; // skip valid pair
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        throw new OpenAjangValidationError(`Unpaired Unicode surrogate at ${path || 'root'}`);
      }
    }
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      checkUnicodeSurrogates(value[i], `${path}[${i}]`);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      checkUnicodeSurrogates(k, `${path}.${k}`);
      checkUnicodeSurrogates(v, `${path}.${k}`);
    }
  }
}

/**
 * Parse strict JSON rejecting duplicate keys and non-standard literals (NaN, Infinity).
 */
export function parseJsonStrict(text: string): unknown {
  if (typeof text !== 'string') {
    throw new OpenAjangValidationError('JSON input must be a string');
  }

  let index = 0;
  const len = text.length;

  function skipWhitespace(): void {
    while (index < len) {
      const ch = text.charCodeAt(index);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        index++;
      } else {
        break;
      }
    }
  }

  function readString(): string {
    if (text[index] !== '"') {
      throw new OpenAjangValidationError(`Expected '"' at index ${index}`);
    }
    const start = index;
    index++; // skip "
    let out = '';
    while (index < len) {
      const ch = text[index];
      if (ch === '"') {
        index++;
        return out;
      }
      if (ch === '\\') {
        index++;
        if (index >= len) {
          throw new OpenAjangValidationError('Unterminated string escape');
        }
        const esc = text[index];
        index++;
        if (esc === '"' || esc === '\\' || esc === '/') {
          out += esc;
        } else if (esc === 'b') {
          out += '\b';
        } else if (esc === 'f') {
          out += '\f';
        } else if (esc === 'n') {
          out += '\n';
        } else if (esc === 'r') {
          out += '\r';
        } else if (esc === 't') {
          out += '\t';
        } else if (esc === 'u') {
          const hex = text.slice(index, index + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new OpenAjangValidationError(`Invalid unicode escape \\u${hex}`);
          }
          out += String.fromCharCode(parseInt(hex, 16));
          index += 4;
        } else {
          throw new OpenAjangValidationError(`Invalid escape character \\${esc}`);
        }
      } else {
        // Control characters inside string are forbidden by RFC 8259
        if (text.charCodeAt(index) < 0x20) {
          throw new OpenAjangValidationError(`Unescaped control character in string at index ${index}`);
        }
        out += ch;
        index++;
      }
    }
    throw new OpenAjangValidationError(`Unterminated string starting at index ${start}`);
  }

  function parseValue(): unknown {
    skipWhitespace();
    if (index >= len) {
      throw new OpenAjangValidationError('Unexpected end of JSON input');
    }
    const ch = text[index];

    if (ch === '{') {
      return parseObject();
    }
    if (ch === '[') {
      return parseArray();
    }
    if (ch === '"') {
      return readString();
    }
    if (ch === 't' && text.startsWith('true', index)) {
      index += 4;
      return true;
    }
    if (ch === 'f' && text.startsWith('false', index)) {
      index += 5;
      return false;
    }
    if (ch === 'n' && text.startsWith('null', index)) {
      index += 4;
      return null;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      return parseNumber();
    }

    throw new OpenAjangValidationError(`Invalid JSON token '${text.slice(index, index + 10)}' at index ${index}`);
  }

  function parseNumber(): number {
    const numStart = index;
    if (text[index] === '-') index++;
    if (text[index] === '0') {
      index++;
    } else if (text[index] >= '1' && text[index] <= '9') {
      while (index < len && text[index] >= '0' && text[index] <= '9') {
        index++;
      }
    } else {
      throw new OpenAjangValidationError(`Invalid number format at index ${numStart}`);
    }

    if (index < len && text[index] === '.') {
      index++;
      if (index >= len || !(text[index] >= '0' && text[index] <= '9')) {
        throw new OpenAjangValidationError(`Invalid fractional number at index ${numStart}`);
      }
      while (index < len && text[index] >= '0' && text[index] <= '9') {
        index++;
      }
    }

    if (index < len && (text[index] === 'e' || text[index] === 'E')) {
      index++;
      if (index < len && (text[index] === '+' || text[index] === '-')) {
        index++;
      }
      if (index >= len || !(text[index] >= '0' && text[index] <= '9')) {
        throw new OpenAjangValidationError(`Invalid exponent in number at index ${numStart}`);
      }
      while (index < len && text[index] >= '0' && text[index] <= '9') {
        index++;
      }
    }

    const numStr = text.slice(numStart, index);
    const val = Number(numStr);
    if (!Number.isFinite(val)) {
      throw new OpenAjangValidationError(`Number out of finite range at index ${numStart}`);
    }
    return val;
  }

  function parseArray(): unknown[] {
    index++; // skip '['
    const arr: unknown[] = [];
    skipWhitespace();
    if (index < len && text[index] === ']') {
      index++;
      return arr;
    }
    while (index < len) {
      arr.push(parseValue());
      skipWhitespace();
      if (index < len && text[index] === ',') {
        index++;
        skipWhitespace();
      } else if (index < len && text[index] === ']') {
        index++;
        return arr;
      } else {
        throw new OpenAjangValidationError(`Expected ',' or ']' at index ${index}`);
      }
    }
    throw new OpenAjangValidationError('Unterminated array');
  }

  function parseObject(): Record<string, unknown> {
    index++; // skip '{'
    const obj: Record<string, unknown> = {};
    const seenKeys = new Set<string>();
    skipWhitespace();
    if (index < len && text[index] === '}') {
      index++;
      return obj;
    }
    while (index < len) {
      skipWhitespace();
      if (text[index] !== '"') {
        throw new OpenAjangValidationError(`Expected property name string at index ${index}`);
      }
      const key = readString();
      if (seenKeys.has(key)) {
        throw new OpenAjangValidationError(`Duplicate JSON property: ${key}`);
      }
      seenKeys.add(key);

      skipWhitespace();
      if (index >= len || text[index] !== ':') {
        throw new OpenAjangValidationError(`Expected ':' after property name at index ${index}`);
      }
      index++; // skip ':'
      const val = parseValue();
      Object.defineProperty(obj, key, { value: val, enumerable: true, writable: true, configurable: true });

      skipWhitespace();
      if (index < len && text[index] === ',') {
        index++;
        skipWhitespace();
      } else if (index < len && text[index] === '}') {
        index++;
        return obj;
      } else {
        throw new OpenAjangValidationError(`Expected ',' or '}' at index ${index}`);
      }
    }
    throw new OpenAjangValidationError('Unterminated object');
  }

  const result = parseValue();
  skipWhitespace();
  if (index < len) {
    throw new OpenAjangValidationError(`Trailing characters after JSON value at index ${index}`);
  }
  checkUnicodeSurrogates(result);
  return result;
}
