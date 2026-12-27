import { eventId } from './identity.js';
import { compareStamps } from './parser.js';
import type { OpenAjangEvent } from './types.js';

export type ChangeImpact = 'none' | 'minor' | 'important' | 'high-impact';

export interface EventRevisionComparison {
  sameId: boolean;
  changed: boolean;
  impact: ChangeImpact;
  changedFields: string[];
  staleUpdatedAt: boolean;
}

const IGNORED_FIELDS = new Set(['updated_at', '$schema']);

const HIGH_IMPACT_FIELDS = new Set([
  'status',
  'starts_at',
  'ends_at',
  'time_zone',
  'previous_starts_at',
  'location',
  'url',
  'id'
]);

const IMPORTANT_FIELDS = new Set([
  'registration',
  'tickets',
  'status_note',
  'organizer',
  'co_organizers',
  'publisher',
  'extensions'
]);

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!hasOwn(objB, key)) return false;
    if (!deepEqual(objA[key], objB[key])) return false;
  }
  return true;
}

function classifyImpact(changedFields: string[]): ChangeImpact {
  if (changedFields.length === 0) return 'none';
  if (changedFields.some((field) => HIGH_IMPACT_FIELDS.has(field))) return 'high-impact';
  if (changedFields.some((field) => IMPORTANT_FIELDS.has(field))) return 'important';
  return 'minor';
}

function isStaleUpdatedAt(previous: Record<string, unknown>, next: Record<string, unknown>): boolean {
  if (typeof previous.updated_at !== 'string' || typeof next.updated_at !== 'string') {
    return false;
  }
  try {
    return compareStamps(next.updated_at, previous.updated_at) <= 0;
  } catch {
    return false;
  }
}

/**
 * Compares two OpenAjang event revisions by meaningful top-level fields,
 * ignoring updated_at and $schema, and classifies the change impact.
 */
export function compareEventRevisions(
  previous: OpenAjangEvent | Record<string, any>,
  next: OpenAjangEvent | Record<string, any>
): EventRevisionComparison {
  const prevObj = previous as Record<string, unknown>;
  const nextObj = next as Record<string, unknown>;
  const sameId = eventId(previous as OpenAjangEvent) === eventId(next as OpenAjangEvent);

  const keys = new Set<string>([...Object.keys(prevObj), ...Object.keys(nextObj)]);
  const changedFields: string[] = [];
  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue;
    const inPrev = hasOwn(prevObj, key);
    const inNext = hasOwn(nextObj, key);
    if (inPrev !== inNext || !deepEqual(prevObj[key], nextObj[key])) {
      changedFields.push(key);
    }
  }
  changedFields.sort();

  const changed = changedFields.length > 0;
  return {
    sameId,
    changed,
    impact: classifyImpact(changedFields),
    changedFields,
    staleUpdatedAt: changed ? isStaleUpdatedAt(prevObj, nextObj) : false
  };
}
