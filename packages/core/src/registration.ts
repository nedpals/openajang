import type { ActionDescriptor, OpenAjangEvent, PricingClassification, RegistrationStatus } from './types.js';
import { compareStamps, isFullDate, parseStamp } from './parser.js';

export type Freshness = 'fresh' | 'stale' | 'unknown';

export type RegistrationDisplayState =
  | 'open'
  | 'waitlist'
  | 'view'
  | 'not_yet_open'
  | 'closed'
  | 'suppressed'
  | 'none';

export interface EventActionContext {
  /** Current instant supplied by the caller so display decisions are reproducible. */
  now: Date | number;
  /** Freshness derived by the caller from retrieval time and failed refreshes. */
  freshness: Freshness;
}

export type EventTiming = 'upcoming' | 'ongoing' | 'started' | 'ended' | 'date-only' | 'unknown';

export interface EventActionPolicy {
  action: ActionDescriptor | null;
  displayState: RegistrationDisplayState;
  allowActivePrompts: boolean;
  cautious: boolean;
  timing: EventTiming;
}

const ZERO_AMOUNT_RE = /^0(\.0+)?$/;
const POSITIVE_AMOUNT_RE = /^(0\.[0-9]*[1-9][0-9]*|[1-9][0-9]*(\.[0-9]+)?)$/;

/**
 * Classifies an event's published ticket pricing into free, paid, mixed, or
 * unpublished without inferring unstated prices.
 */
export function classifyPricing(d: OpenAjangEvent | Record<string, any>): PricingClassification {
  if (d === null || typeof d !== 'object') return 'unpublished';
  const tickets = (d as Record<string, any>).tickets;
  if (!Array.isArray(tickets) || tickets.length === 0) return 'unpublished';

  let allValidPrice = true;
  let hasZero = false;
  let hasPositive = false;

  for (const ticket of tickets) {
    const amount = ticket && typeof ticket === 'object' ? ticket.price?.amount : undefined;
    if (typeof amount === 'string' && ZERO_AMOUNT_RE.test(amount)) {
      hasZero = true;
    } else if (typeof amount === 'string' && POSITIVE_AMOUNT_RE.test(amount)) {
      hasPositive = true;
    } else {
      allValidPrice = false;
    }
  }

  if (allValidPrice && hasZero && !hasPositive) return 'free';
  if (hasZero && hasPositive) return 'mixed';
  if (hasPositive && !hasZero) return 'paid';
  return 'unpublished';
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REGISTERED_STATES = new Set<RegistrationStatus>([
  'not_yet_open',
  'open',
  'closed',
  'waitlist',
  'unknown'
]);

/**
 * Low-level lifecycle and registration-status helper for deterministic
 * conversions. It ignores clock time, deadlines, and source freshness; use
 * eventActionPolicy for live display decisions.
 */
export function registrationAction(d: OpenAjangEvent | Record<string, any>): ActionDescriptor | null {
  if (d.status === 'cancelled' || d.status === 'postponed' || d.status === 'completed') {
    return null;
  }
  const reg = d.registration;
  if (!reg || !reg.url) {
    return null;
  }
  const st = reg.status || 'unknown';
  if (st === 'closed' || st === 'not_yet_open') {
    return null;
  }
  const label = st === 'open' ? 'Register' : st === 'waitlist' ? 'Join waitlist' : 'View registration';
  return {
    label,
    url: reg.url
  };
}

function validNow(value: EventActionContext['now']): Date | null {
  const date =
    value instanceof Date
      ? new Date(value.getTime())
      : typeof value === 'number' && Number.isFinite(value)
        ? new Date(value)
        : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function compareStampToNow(stamp: unknown, now: Date): number | null {
  if (typeof stamp !== 'string') return null;
  try {
    return compareStamps(stamp, now.toISOString());
  } catch {
    return null;
  }
}

function localDateInZone(date: Date, timeZone: unknown): string | null {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      numberingSystem: 'latn'
    }).formatToParts(date);
    const values: Record<string, string> = {};
    for (const part of parts) values[part.type] = part.value;
    if (!values.year || !values.month || !values.day) return null;
    return `${values.year.padStart(4, '0')}-${values.month}-${values.day}`;
  } catch {
    return null;
  }
}

function shiftedUtcDate(date: Date, hours: number): string | null {
  try {
    return new Date(date.getTime() + hours * 3600000).toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

function classifyDateOnly(starts: string, ends: unknown, now: Date, zone: unknown): EventTiming {
  if (!isFullDate(starts)) return 'unknown';
  let lastDate = starts;
  if (ends !== undefined && ends !== null) {
    if (typeof ends !== 'string' || !DATE_RE.test(ends) || !isFullDate(ends) || ends < starts) {
      return 'unknown';
    }
    lastDate = ends;
  }
  let current = localDateInZone(now, zone);
  if (!current) {
    const earliestLocalDate = shiftedUtcDate(now, -12);
    const latestLocalDate = shiftedUtcDate(now, 14);
    if (!earliestLocalDate || !latestLocalDate) return 'unknown';
    if (earliestLocalDate > lastDate) return 'ended';
    if (latestLocalDate < starts) return 'upcoming';
    return 'date-only';
  }
  if (current > lastDate) return 'ended';
  if (current < starts) return 'upcoming';
  return 'date-only';
}

function classifyTimed(starts: string, ends: unknown, now: Date): EventTiming {
  try {
    parseStamp(starts);
  } catch {
    return 'unknown';
  }
  let hasEnd = false;
  if (ends !== undefined && ends !== null) {
    if (typeof ends !== 'string' || DATE_RE.test(ends)) return 'unknown';
    try {
      if (compareStamps(ends, starts) <= 0) return 'unknown';
      hasEnd = true;
    } catch {
      return 'unknown';
    }
  }
  const startCmp = compareStampToNow(starts, now);
  if (startCmp === null) return 'unknown';
  if (startCmp > 0) return 'upcoming';
  if (!hasEnd) return 'started';
  const endCmp = compareStampToNow(ends, now);
  if (endCmp === null) return 'unknown';
  return endCmp > 0 ? 'ongoing' : 'ended';
}

/**
 * Classifies an event's timing relative to the caller-supplied instant without
 * inventing clock times for date-only events.
 */
export function classifyEventTiming(
  d: OpenAjangEvent | Record<string, any>,
  now: Date | number
): EventTiming {
  const event = d !== null && typeof d === 'object' ? (d as Record<string, any>) : {};
  const valid = validNow(now);
  const starts = event.starts_at;
  if (!valid || typeof starts !== 'string') return 'unknown';
  return DATE_RE.test(starts)
    ? classifyDateOnly(starts, event.ends_at, valid, event.time_zone)
    : classifyTimed(starts, event.ends_at, valid);
}

/**
 * Evaluates live registration and purchase prompts from the document, current
 * instant, and caller-supplied freshness using the consolidated display
 * precedence. Historical fields stay unchanged.
 */
export function eventActionPolicy(
  d: OpenAjangEvent | Record<string, any>,
  context: EventActionContext
): EventActionPolicy {
  const event = d !== null && typeof d === 'object' ? (d as Record<string, any>) : {};
  const now = validNow(context?.now);
  const freshness = context?.freshness;
  const timing = classifyEventTiming(event, context?.now);
  const suppressed: EventActionPolicy = {
    action: null,
    displayState: 'suppressed',
    allowActivePrompts: false,
    cautious: false,
    timing
  };

  // 1. Lifecycle gate.
  if (event.status !== 'scheduled' && event.status !== 'rescheduled') {
    return suppressed;
  }

  // 2. Clock timing gate.
  if (timing === 'ended' || timing === 'started' || timing === 'unknown') {
    return suppressed;
  }

  // 3. Registration presence and shape.
  const reg = event.registration;
  if (reg === undefined || reg === null) {
    return { action: null, displayState: 'none', allowActivePrompts: freshness === 'fresh', cautious: false, timing };
  }
  if (typeof reg !== 'object' || Array.isArray(reg)) {
    return suppressed;
  }

  let published: RegistrationStatus = 'unknown';
  if (reg.status !== undefined && reg.status !== null) {
    if (typeof reg.status !== 'string' || !REGISTERED_STATES.has(reg.status as RegistrationStatus)) {
      return suppressed;
    }
    published = reg.status as RegistrationStatus;
  }

  // 4. Explicit closed / valid not_yet_open states.
  if (published === 'closed') {
    return { action: null, displayState: 'closed', allowActivePrompts: freshness === 'fresh', cautious: false, timing };
  }

  const opens = reg.opens_at === undefined || reg.opens_at === null ? null : compareStampToNow(reg.opens_at, now!);
  const closes = reg.closes_at === undefined || reg.closes_at === null ? null : compareStampToNow(reg.closes_at, now!);
  let deadlinesInvalid =
    (opens === null && reg.opens_at !== undefined && reg.opens_at !== null) ||
    (closes === null && reg.closes_at !== undefined && reg.closes_at !== null);

  if (!deadlinesInvalid && opens !== null && closes !== null) {
    try {
      if (compareStamps(reg.closes_at, reg.opens_at) <= 0) deadlinesInvalid = true;
    } catch {
      deadlinesInvalid = true;
    }
  }
  if (!deadlinesInvalid && closes !== null && closes <= 0) {
    deadlinesInvalid = true;
  }

  if (published === 'not_yet_open') {
    if (!deadlinesInvalid && !(opens !== null && opens <= 0)) {
      return { action: null, displayState: 'not_yet_open', allowActivePrompts: freshness === 'fresh', cautious: false, timing };
    }
    deadlinesInvalid = true;
  } else if (opens !== null && opens > 0) {
    deadlinesInvalid = true;
  }

  const url = typeof reg.url === 'string' && reg.url.trim().length > 0 ? reg.url : null;

  // 5. Contradictory/invalid deadlines or non-fresh source downgrade to cautious view.
  if (deadlinesInvalid || freshness !== 'fresh') {
    return {
      action: url ? { label: 'View registration', url } : null,
      displayState: 'view',
      allowActivePrompts: false,
      cautious: true,
      timing
    };
  }

  // 6. Fresh and consistent.
  const label =
    published === 'open' ? 'Register' : published === 'waitlist' ? 'Join waitlist' : 'View registration';
  return {
    action: url ? { label, url } : null,
    displayState: published === 'open' || published === 'waitlist' ? published : 'view',
    allowActivePrompts: true,
    cautious: false,
    timing
  };
}
