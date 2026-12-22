import { caseFold } from 'unicode-case-folding';
import { ISO_3166_1_ALPHA_2, ISO_4217_ALPHA_3 } from './codes.js';
import {
  OpenAjangValidationError,
  isFullDate,
  parseStamp,
  parseJsonStrict,
  compareStamps,
  checkUnicodeSurrogates
} from './parser.js';
import type { ConsumerValidationResult, Diagnostic, OpenAjangEvent, ValidationResult } from './types.js';
import { schemaValidate as schemaValidateRaw } from './validator.generated.js';

export interface ParseEventOptions {
  mode?: 'strict' | 'resilient';
}

const STAMP_OFFSET_RE = /(Z|[+-]\d{2}:\d{2})$/;

// Matches schema/0.1/event.json $defs.text non-blank character requirement.
const NON_BLANK_RE = /[^\u0009-\u000D\u001C-\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]/;

const TOP_LEVEL_OPTIONAL_FIELDS = [
  '$schema',
  'id',
  'summary',
  'description',
  'language',
  'status_note',
  'ends_at',
  'time_zone',
  'co_organizers',
  'publisher',
  'registration',
  'tickets',
  'image',
  'tags',
  'series',
  'same_as',
  'extensions'
] as const;

const PARTY_OPTIONAL_FIELDS = ['id', 'url', 'email', 'phone'] as const;
const ADDRESS_OPTIONAL_FIELDS = ['street', 'locality', 'region', 'postal_code', 'country'] as const;
const VIRTUAL_OPTIONAL_FIELDS = ['status', 'url', 'platform', 'instructions'] as const;
const REGISTRATION_OPTIONAL_FIELDS = ['url', 'status', 'opens_at', 'closes_at', 'instructions'] as const;
const TICKET_OPTIONAL_FIELDS = ['description', 'url', 'seller', 'price', 'availability', 'sales_start', 'sales_end'] as const;
const IMAGE_OPTIONAL_FIELDS = ['alt', 'width', 'height'] as const;
const SERIES_OPTIONAL_FIELDS = ['title', 'url'] as const;
const PLACEHOLDER_VENUES = new Set(['tba', 'tbd', 'to be announced']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isBlankString(value: unknown): value is string {
  return typeof value === 'string' && !NON_BLANK_RE.test(value);
}

function isEmptyOptional(value: unknown): boolean {
  return value === null || isBlankString(value) || (Array.isArray(value) && value.length === 0);
}

function deepClone<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => deepClone(item)) as unknown as T;
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
      Object.defineProperty(out, key, {
        value: deepClone((value as Record<string, unknown>)[key]),
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return out as T;
  }
  return value;
}

interface SchemaError {
  instancePath: string;
  keyword: string;
  message?: string;
  params: Record<string, unknown>;
}

type SchemaValidator = ((data: unknown) => boolean) & {
  errors?: SchemaError[] | null;
};

// The schema validator is generated at build time by scripts/generate-validator.mjs.
const schemaValidate = schemaValidateRaw as SchemaValidator;

/**
 * Validates an OpenAjang document object against the bundled authoritative schema
 * and procedural rules per SPEC.md.
 * Throws OpenAjangValidationError on invalid data.
 */
export function validate(d: unknown): OpenAjangEvent {
  if (typeof d !== 'object' || d === null || Array.isArray(d)) {
    throw new OpenAjangValidationError('Document must be a single JSON object');
  }

  checkUnicodeSurrogates(d);

  const diagnostics: Diagnostic[] = [];
  const messages: string[] = [];
  const schemaPaths = new Set<string>();
  if (!schemaValidate(d) && schemaValidate.errors) {
    for (const e of schemaValidate.errors as SchemaError[]) {
      const message = e.message ?? 'Invalid value';
      diagnostics.push({ code: e.keyword, path: e.instancePath, message, params: { ...e.params } });
      messages.push(`${e.instancePath || '/'}: ${message}`);
      schemaPaths.add(e.instancePath);
    }
  }

  const doc = d as OpenAjangEvent;
  const procedural = (code: string, path: string, message: string) => {
    diagnostics.push({ code, path, message });
    messages.push(message);
  };
  // Procedural rules run only on values the schema accepted, so one bad field
  // does not hide, or crash, checks on the others.
  const usable = (path: string, value: unknown): value is string => typeof value === 'string' && !schemaPaths.has(path);
  const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null;

  const startUsable = usable('/starts_at', doc.starts_at);
  const startIsDate = startUsable && isFullDate(doc.starts_at);

  if (startUsable && usable('/ends_at', doc.ends_at)) {
    const endIsDate = isFullDate(doc.ends_at);
    if (startIsDate !== endIsDate) {
      procedural('end-precision-mismatch', '/ends_at', '/ends_at: mixed start/end date-time precision is invalid');
    } else if (startIsDate ? doc.ends_at < doc.starts_at : compareStamps(doc.ends_at, doc.starts_at) <= 0) {
      procedural('end-before-start', '/ends_at', 'Event end does not follow start');
    }
  }

  const reg = doc.registration;
  if (isRecord(reg) && usable('/registration/opens_at', reg.opens_at) && usable('/registration/closes_at', reg.closes_at)
      && compareStamps(reg.closes_at, reg.opens_at) <= 0) {
    procedural('registration-close-before-open', '/registration/closes_at', 'closes_at must follow opens_at');
  }

  if (startUsable && Array.isArray(doc.previous_starts_at)) {
    doc.previous_starts_at.forEach((old, i) => {
      const path = `/previous_starts_at/${i}`;
      if (!usable(path, old) || isFullDate(old) !== startIsDate) return;
      if (startIsDate ? old === doc.starts_at : compareStamps(old, doc.starts_at) === 0) {
        procedural('history-contains-current-start', path, 'History contains current start');
      }
    });
  }

  if (Array.isArray(doc.tickets)) {
    const ticketIds = new Set<string>();
    doc.tickets.forEach((t, i) => {
      if (!isRecord(t)) return;
      if (usable(`/tickets/${i}/sales_start`, t.sales_start) && usable(`/tickets/${i}/sales_end`, t.sales_end)
          && compareStamps(t.sales_end, t.sales_start) <= 0) {
        procedural('ticket-sales-end-before-start', `/tickets/${i}/sales_end`, 'sales_end must follow sales_start');
      }
      if (usable(`/tickets/${i}/id`, t.id)) {
        if (ticketIds.has(t.id)) procedural('ticket-id-duplicate', `/tickets/${i}/id`, 'Duplicate ticket IDs');
        ticketIds.add(t.id);
      }
    });
  }

  // Tags: unique after Unicode case folding
  if (Array.isArray(doc.tags)) {
    const seenTags = new Set<string>();
    doc.tags.forEach((tag, i) => {
      if (!usable(`/tags/${i}`, tag)) return;
      const folded = caseFold(tag);
      if (seenTags.has(folded)) procedural('tag-duplicate', `/tags/${i}`, 'Duplicate tags after case folding');
      seenTags.add(folded);
    });
  }

  if (diagnostics.length) throw new OpenAjangValidationError(messages.join('; '), diagnostics);

  return doc;
}

function parseEncodedOffsetMinutes(stamp: string): number | null {
  const match = stamp.match(STAMP_OFFSET_RE);
  if (!match) return null;
  const offset = match[1];
  if (offset === 'Z') return 0;
  const sign = offset[0] === '-' ? -1 : 1;
  const hours = parseInt(offset.slice(1, 3), 10);
  const minutes = parseInt(offset.slice(4, 6), 10);
  return sign * (hours * 60 + minutes);
}

function zoneOffsetMinutesAt(stamp: string, timeZone: string): number | null {
  try {
    const parsed = parseStamp(stamp);
    const instant = new Date(parsed.epochSeconds * 1000);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      numberingSystem: 'latn'
    }).formatToParts(instant);
    const values: Record<string, string> = {};
    for (const part of parts) values[part.type] = part.value;
    if (!values.year || !values.month || !values.day || !values.hour || !values.minute || !values.second) {
      return null;
    }
    const localAsUtc = new Date(0);
    localAsUtc.setUTCFullYear(Number(values.year), Number(values.month) - 1, Number(values.day));
    localAsUtc.setUTCHours(Number(values.hour) % 24, Number(values.minute), Number(values.second), 0);
    const localEpochSeconds = Math.floor(localAsUtc.getTime() / 1000);
    return Math.round((localEpochSeconds - parsed.epochSeconds) / 60);
  } catch {
    return null;
  }
}

function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

function checkTimezoneOffset(
  warnings: Diagnostic[],
  stamp: string | undefined,
  path: '/starts_at' | '/ends_at',
  timeZone: string
): void {
  if (!stamp || isFullDate(stamp)) return;
  const encodedOffset = parseEncodedOffsetMinutes(stamp);
  const zoneOffset = zoneOffsetMinutesAt(stamp, timeZone);
  if (encodedOffset === null || zoneOffset === null || encodedOffset === zoneOffset) return;
  warnings.push({
    code: 'timezone-offset-mismatch',
    path,
    message: `Timestamp offset ${formatUtcOffset(encodedOffset)} does not match ${timeZone} offset ${formatUtcOffset(zoneOffset)} at this instant`
  });
}

/**
 * Parses a JSON string or already-parsed value and validates it in strict
 * (default) or resilient consumer mode without throwing validation errors.
 */
export function parseEvent(input: string | unknown, options?: ParseEventOptions): ConsumerValidationResult {
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = parseJsonStrict(input);
    } catch (e: unknown) {
      if (e instanceof OpenAjangValidationError) {
        return { valid: false, errors: e.diagnostics, warnings: [] };
      }
      throw e;
    }
  }
  return options?.mode === 'resilient'
    ? validateForConsumer(parsed)
    : { ...validateSafe(parsed), warnings: [] };
}

/**
 * Non-throwing safe validation function.
 */
export function validateSafe(d: unknown): ValidationResult {
  try {
    const event = validate(d);
    return { valid: true, event, errors: [] };
  } catch (e: unknown) {
    if (e instanceof OpenAjangValidationError) return { valid: false, errors: e.diagnostics };
    throw e;
  }
}

/**
 * Consumer-oriented validation helper that deep-clones input, deterministically
 * normalizes harmless optional-field slips (with warnings), runs strict
 * validateSafe(), and reports non-fatal publisher-quality warnings.
 */
export function validateForConsumer(d: unknown): ConsumerValidationResult {
  if (!isPlainObject(d)) {
    return {
      valid: false,
      errors: [{ code: 'invalid', path: '', message: 'Document must be a single JSON object' }],
      warnings: []
    };
  }

  const normalized = deepClone(d) as Record<string, unknown>;
  const warnings: Diagnostic[] = [];

  const stripEmpty = (obj: Record<string, unknown>, basePath: string, fields: readonly string[]): void => {
    for (const field of fields) {
      if (hasOwn(obj, field) && isEmptyOptional(obj[field])) {
        delete obj[field];
        warnings.push({
          code: 'normalized-empty-optional',
          path: `${basePath}/${field}`,
          message: `Removed empty optional field ${basePath}/${field}`
        });
      }
    }
  };

  // Top-level optional fields (tags handled below so blank/duplicate entries inside arrays are also normalized).
  stripEmpty(normalized, '', TOP_LEVEL_OPTIONAL_FIELDS);
  if (normalized.status !== 'rescheduled' && hasOwn(normalized, 'previous_starts_at') && isEmptyOptional(normalized.previous_starts_at)) {
    delete normalized.previous_starts_at;
    warnings.push({
      code: 'normalized-empty-optional',
      path: '/previous_starts_at',
      message: 'Removed empty optional field /previous_starts_at'
    });
  }

  // Tags array normalization.
  if (hasOwn(normalized, 'tags') && Array.isArray(normalized.tags)) {
    const seenTags = new Set<string>();
    const nextTags: unknown[] = [];
    normalized.tags.forEach((entry, i) => {
      if (entry === null || isBlankString(entry)) {
        warnings.push({
          code: 'normalized-empty-optional',
          path: `/tags/${i}`,
          message: `Removed empty tag entry at /tags/${i}`
        });
        return;
      }
      if (typeof entry === 'string') {
        const folded = caseFold(entry);
        if (seenTags.has(folded)) {
          warnings.push({
            code: 'tag-duplicate-deduped',
            path: `/tags/${i}`,
            message: `Removed duplicate tag after case folding at /tags/${i}`
          });
          return;
        }
        seenTags.add(folded);
      }
      nextTags.push(entry);
    });
    if (nextTags.length === 0) {
      delete normalized.tags;
      warnings.push({
        code: 'normalized-empty-optional',
        path: '/tags',
        message: 'Removed empty optional field /tags'
      });
    } else {
      normalized.tags = nextTags;
    }
  }

  // Party objects.
  if (isPlainObject(normalized.organizer)) {
    stripEmpty(normalized.organizer, '/organizer', PARTY_OPTIONAL_FIELDS);
  }
  if (isPlainObject(normalized.publisher)) {
    stripEmpty(normalized.publisher, '/publisher', PARTY_OPTIONAL_FIELDS);
  }
  if (Array.isArray(normalized.co_organizers)) {
    normalized.co_organizers.forEach((party, i) => {
      if (isPlainObject(party)) {
        stripEmpty(party, `/co_organizers/${i}`, PARTY_OPTIONAL_FIELDS);
      }
    });
  }

  // Location objects.
  if (isPlainObject(normalized.location)) {
    const loc = normalized.location;
    if (isPlainObject(loc.physical)) {
      const phys = loc.physical;
      const physFields = phys.status === 'to_be_announced'
        ? (['status', 'name', 'id', 'url', 'address', 'coordinates', 'instructions'] as const)
        : (['status', 'id', 'url', 'address', 'coordinates', 'instructions'] as const);
      stripEmpty(phys, '/location/physical', physFields);

      if (isPlainObject(phys.address)) {
        const addr = phys.address;
        stripEmpty(addr, '/location/physical/address', ADDRESS_OPTIONAL_FIELDS);
        if (typeof addr.country === 'string' && /^[a-zA-Z]{2}$/.test(addr.country)) {
          const upper = addr.country.toUpperCase();
          if (addr.country !== upper && ISO_3166_1_ALPHA_2.has(upper)) {
            addr.country = upper;
            warnings.push({
              code: 'normalized-country',
              path: '/location/physical/address/country',
              message: `Normalized country code to uppercase ${upper}`
            });
          }
        }
      }
    }
    if (isPlainObject(loc.virtual)) {
      stripEmpty(loc.virtual, '/location/virtual', VIRTUAL_OPTIONAL_FIELDS);
    }
  }

  // Registration.
  if (isPlainObject(normalized.registration)) {
    stripEmpty(normalized.registration, '/registration', REGISTRATION_OPTIONAL_FIELDS);
  }

  // Tickets.
  if (Array.isArray(normalized.tickets)) {
    normalized.tickets.forEach((ticket, i) => {
      if (!isPlainObject(ticket)) return;
      const base = `/tickets/${i}`;
      stripEmpty(ticket, base, TICKET_OPTIONAL_FIELDS);
      if (isPlainObject(ticket.seller)) {
        stripEmpty(ticket.seller, `${base}/seller`, PARTY_OPTIONAL_FIELDS);
      }
      if (isPlainObject(ticket.price)) {
        const currency = ticket.price.currency;
        if (typeof currency === 'string' && /^[a-zA-Z]{3}$/.test(currency)) {
          const upper = currency.toUpperCase();
          if (currency !== upper && ISO_4217_ALPHA_3.has(upper)) {
            ticket.price.currency = upper;
            warnings.push({
              code: 'normalized-currency',
              path: `${base}/price/currency`,
              message: `Normalized currency code to uppercase ${upper}`
            });
          }
        }
      }
    });
  }

  // Image and series.
  if (isPlainObject(normalized.image)) {
    stripEmpty(normalized.image, '/image', IMAGE_OPTIONAL_FIELDS);
  }
  if (isPlainObject(normalized.series)) {
    stripEmpty(normalized.series, '/series', SERIES_OPTIONAL_FIELDS);
  }

  const result = validateSafe(normalized);
  if (result.valid && result.event) {
    const venue = result.event.location?.physical?.name;
    if (typeof venue === 'string' && PLACEHOLDER_VENUES.has(caseFold(venue.trim()))) {
      warnings.push({
        code: 'placeholder-venue',
        path: '/location/physical/name',
        message: 'Use physical.status, not a placeholder venue'
      });
    }
    if (isFullDate(result.event.starts_at) && !result.event.time_zone) {
      warnings.push({
        code: 'missing-time-zone',
        path: '/time_zone',
        message: 'Date-only event omits time_zone; consumers must apply conservative date bounds'
      });
    }
    if (result.event.time_zone) {
      checkTimezoneOffset(warnings, result.event.starts_at, '/starts_at', result.event.time_zone);
      checkTimezoneOffset(warnings, result.event.ends_at, '/ends_at', result.event.time_zone);
    }
  }

  return {
    valid: result.valid,
    ...(result.event ? { event: result.event } : {}),
    errors: result.errors,
    warnings
  };
}
