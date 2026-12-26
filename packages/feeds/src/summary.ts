import type { OpenAjangEvent } from '@openajang/core';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function oneLine(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function whenSummary(event: OpenAjangEvent): string {
  const starts = typeof event.starts_at === 'string' ? event.starts_at : '';
  const ends = typeof event.ends_at === 'string' ? event.ends_at : '';
  let result = ends && ends !== starts ? `${starts} to ${ends}` : starts;
  if (isNonEmptyString(event.time_zone)) result += ` (${oneLine(event.time_zone)})`;
  if (DATE_ONLY_RE.test(starts)) result += ' (date only; time not published)';
  return result;
}

function whereSummary(event: OpenAjangEvent): string {
  const location = event.location;
  if (!location) return 'not published';

  const physical = location.physical;
  const virtual = location.virtual;

  const online = (() => {
    const platform =
      virtual && isNonEmptyString(virtual.platform) ? oneLine(virtual.platform) : null;
    const status = virtual && typeof virtual.status === 'string' ? virtual.status : null;
    const details = [
      platform,
      status === 'to_be_announced'
        ? 'link to be announced'
        : status === 'tentative'
          ? 'tentative'
          : null
    ].filter((part): part is string => Boolean(part));
    return details.length > 0 ? `Online (${details.join(', ')})` : 'Online';
  })();

  if (location.type === 'virtual') return online;

  const name = physical && isNonEmptyString(physical.name) ? oneLine(physical.name) : null;
  const status = physical && typeof physical.status === 'string' ? physical.status : null;
  const named =
    status === 'to_be_announced'
      ? 'venue to be announced'
      : name
        ? status === 'tentative'
          ? `${name} (tentative)`
          : name
        : null;
  const locality =
    physical?.address && isNonEmptyString(physical.address.locality)
      ? oneLine(physical.address.locality)
      : null;
  const place = [named, locality].filter((part): part is string => Boolean(part)).join(', ');

  if (location.type === 'hybrid') {
    return `Hybrid: ${place || 'in person'} and ${online}`;
  }

  return place || 'In person';
}

/**
 * Plain-text summary for Atom consumers without OpenAjang support.
 * Includes the event date/timezone, place or attendance mode, registration
 * situation (for live events), and any cancellation/postponement state.
 */
export function formatEventSummary(event: OpenAjangEvent): string {
  const status = event.status;
  const parts: string[] = [];
  const live = status === 'scheduled' || status === 'rescheduled';

  if (status === 'cancelled') {
    parts.push('CANCELLED.');
  } else if (status === 'postponed') {
    parts.push('POSTPONED, replacement date not confirmed.');
  } else if (status === 'rescheduled') {
    const previous = Array.isArray(event.previous_starts_at)
      ? event.previous_starts_at.filter(isNonEmptyString).at(-1)
      : undefined;
    parts.push(previous ? `RESCHEDULED from ${previous}.` : 'RESCHEDULED.');
  } else if (status === 'completed') {
    parts.push('COMPLETED.');
  }

  if (isNonEmptyString(event.status_note)) {
    parts.push(oneLine(event.status_note));
  }

  parts.push(`${status === 'postponed' ? 'Last scheduled' : 'When'}: ${whenSummary(event)}.`);
  parts.push(`Where: ${whereSummary(event)}.`);

  if (live) {
    const registration = event.registration;
    if (!registration) {
      parts.push('Registration information not published.');
    } else if (registration.required === false) {
      parts.push('No registration required.');
    } else if (registration.required === true) {
      const registrationStatus = isNonEmptyString(registration.status)
        ? oneLine(registration.status).replaceAll('_', ' ')
        : null;
      parts.push(
        registrationStatus ? `Registration ${registrationStatus}.` : 'Registration required.'
      );
    } else {
      parts.push('Registration information not published.');
    }
  }

  if (isNonEmptyString(event.summary)) {
    parts.push(oneLine(event.summary));
  }

  return parts.join(' ');
}
