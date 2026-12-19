import type { ActionDescriptor, OpenAjangEvent, RegistrationStatus } from './types.js';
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

export interface EventActionPolicy {
  action: ActionDescriptor | null;
  displayState: RegistrationDisplayState;
  allowActivePrompts: boolean;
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

type Timing = 'upcoming' | 'ongoing' | 'ended' | 'started' | 'date-only' | 'unknown';

function classifyDateOnly(starts: string, ends: unknown, now: Date, zone: unknown): Timing {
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

function classifyTimed(starts: string, ends: unknown, now: Date): Timing {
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
 * Evaluates live registration and purchase prompts from the document, current
 * instant, and caller-supplied freshness. Historical fields stay unchanged.
 */
export function eventActionPolicy(
  d: OpenAjangEvent | Record<string, any>,
  context: EventActionContext
): EventActionPolicy {
  const event = d !== null && typeof d === 'object' ? (d as Record<string, any>) : {};
  const now = validNow(context?.now);
  const freshness = context?.freshness;
  const starts = event.starts_at;
  const timing: Timing =
    !now || typeof starts !== 'string'
      ? 'unknown'
      : DATE_RE.test(starts)
        ? classifyDateOnly(starts, event.ends_at, now, event.time_zone)
        : classifyTimed(starts, event.ends_at, now);
  const lifecycleActive = event.status === 'scheduled' || event.status === 'rescheduled';
  const allowActivePrompts =
    lifecycleActive &&
    freshness === 'fresh' &&
    (timing === 'upcoming' || timing === 'ongoing' || timing === 'date-only');

  const reg = event.registration;
  if (reg === undefined || reg === null) {
    return { action: null, displayState: 'none', allowActivePrompts };
  }
  const suppressed: EventActionPolicy = {
    action: null,
    displayState: 'suppressed',
    allowActivePrompts
  };
  if (!allowActivePrompts || typeof reg !== 'object' || Array.isArray(reg)) {
    return suppressed;
  }

  let published: RegistrationStatus = 'unknown';
  if (reg.status !== undefined && reg.status !== null) {
    if (typeof reg.status !== 'string' || !REGISTERED_STATES.has(reg.status as RegistrationStatus)) {
      return suppressed;
    }
    published = reg.status as RegistrationStatus;
  }
  if (published === 'closed') {
    return { action: null, displayState: 'closed', allowActivePrompts };
  }

  const opens = reg.opens_at === undefined || reg.opens_at === null ? null : compareStampToNow(reg.opens_at, now!);
  const closes = reg.closes_at === undefined || reg.closes_at === null ? null : compareStampToNow(reg.closes_at, now!);
  if (
    (opens === null && reg.opens_at !== undefined && reg.opens_at !== null) ||
    (closes === null && reg.closes_at !== undefined && reg.closes_at !== null)
  ) {
    return suppressed;
  }
  if (opens !== null && closes !== null) {
    try {
      if (compareStamps(reg.closes_at, reg.opens_at) <= 0) return suppressed;
    } catch {
      return suppressed;
    }
  }
  if (closes !== null && closes <= 0) return suppressed;
  if (published === 'not_yet_open') {
    return opens !== null && opens <= 0
      ? suppressed
      : { action: null, displayState: 'not_yet_open', allowActivePrompts };
  }
  if (opens !== null && opens > 0) {
    return suppressed;
  }

  const url = typeof reg.url === 'string' && reg.url.trim().length > 0 ? reg.url : null;
  const label =
    published === 'open' ? 'Register' : published === 'waitlist' ? 'Join waitlist' : 'View registration';
  return {
    action: url ? { label, url } : null,
    displayState: published === 'open' || published === 'waitlist' ? published : 'view',
    allowActivePrompts
  };
}
