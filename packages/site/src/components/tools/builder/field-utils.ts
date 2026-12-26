import type { TemporalControl } from '../../../scripts/temporal';
import type { BuilderState, DatePrefix } from '../../../lib/builder-session';

export const HANDOFF_STORAGE_KEY = 'openajang:handoff:builder-json';

export interface BuilderExample {
  file: string;
  title: string;
}

export interface UndoAction {
  label: string;
  snapshot: BuilderState;
}

export type ConfirmKind =
  | { type: 'start-fresh' }
  | { type: 'new-event' }
  | { type: 'load-example'; file: string; title: string }
  | { type: 'import-file'; fileName: string; text: string };

export const FIELD_LABELS: Record<string, string> = {
  title: 'Event title',
  summary: 'Short summary',
  description: 'Full description',
  language: 'Event language',
  tags: 'Tags',
  url: 'Event page URL',
  'organizer.name': 'Organizer name',
  'organizer.url': 'Organizer URL',
  'organizer.email': 'Organizer email',
  'organizer.phone': 'Organizer phone',
  time_zone: 'Time zone',
  starts_at: 'Start date',
  ends_at: 'End date',
  'location.type': 'How people attend',
  'location.physical.status': 'Venue status',
  'location.physical.name': 'Venue name',
  'location.physical.address.street': 'Street address',
  'location.physical.address.locality': 'City or locality',
  'location.physical.address.region': 'Region',
  'location.physical.address.postal_code': 'Postal code',
  'location.physical.address.country': 'Country code',
  'location.physical.instructions': 'Venue instructions',
  'location.virtual.status': 'Online event status',
  'location.virtual.url': 'Online event link',
  'location.virtual.platform': 'Online platform',
  'location.virtual.instructions': 'Joining instructions',
  status: 'Status',
  status_note: 'Note for attendees',
  previous_starts_at: 'Earlier start dates',
  'image.url': 'Image URL',
  'image.alt': 'Image description',
  'registration.required': 'Do attendees need to register?',
  'registration.status': 'Registration status',
  'registration.url': 'Registration link',
  'registration.opens_at': 'Registration opens',
  'registration.closes_at': 'Registration closes',
  'registration.instructions': 'Registration instructions',
};

export function fieldId(name: string): string {
  return `field-${name.replaceAll('.', '-')}`;
}

export function dateControlId(prefix: string, suffix: TemporalControl | 'date' | 'time' | 'offset'): string {
  if (suffix === 'zone') return fieldId('time_zone');
  return `${prefix}-${suffix}`;
}

export function resolveErrorTarget(
  rawPath: string,
  code: string | undefined,
  message: string,
  dateErrors: Record<string, { message: string; control: TemporalControl }>,
): { path: string; targetId: string; label: string } {
  let path = rawPath.replace(/^\//, '').replaceAll('/', '.');
  const missing = message.match(/required property '([^']+)'/);
  if (missing) path = [path, missing[1]].filter(Boolean).join('.');

  const historyMatch = /^previous_starts_at\.(\d+)/.exec(path);
  const coOrgMatch = /^co_organizers\.(\d+)\.(.+)$/.exec(path);
  const ticketMatch = /^tickets\.(\d+)\.(.+)$/.exec(path);

  const prefix: DatePrefix | `history-${string}` | null =
    path === 'starts_at'
      ? 'start'
      : path === 'ends_at'
        ? 'end'
        : path === 'registration.opens_at'
          ? 'registration-opens'
          : path === 'registration.closes_at'
            ? 'registration-closes'
            : historyMatch
              ? `history-${historyMatch[1]}`
              : null;

  if (prefix) {
    const control = dateErrors[path]?.control ?? 'date';
    const label = historyMatch
      ? `Earlier start ${Number(historyMatch[1]) + 1}`
      : FIELD_LABELS[path] ?? path;
    return {
      path,
      targetId: dateControlId(prefix, control),
      label,
    };
  }

  if (code === 'remove-location' && path === 'location.physical') {
    return { path, targetId: 'clear-physical', label: 'Venue details' };
  }
  if (code === 'remove-location' && path === 'location.virtual') {
    return { path, targetId: 'clear-virtual', label: 'Online details' };
  }
  if (path === 'previous_starts_at') {
    return {
      path,
      targetId: document.getElementById('history-0-date') ? 'history-0-date' : 'add-history',
      label: 'Earlier start dates',
    };
  }
  if (coOrgMatch) {
    const sub = coOrgMatch[2].replaceAll('.', '-');
    return {
      path,
      targetId: `co-organizer-${coOrgMatch[1]}-${sub}`,
      label: `Co-organizer ${Number(coOrgMatch[1]) + 1} ${sub}`,
    };
  }
  if (ticketMatch) {
    const sub = ticketMatch[2].replaceAll('.', '-');
    return {
      path,
      targetId: `ticket-${ticketMatch[1]}-${sub}`,
      label: `Ticket ${Number(ticketMatch[1]) + 1} ${sub.replaceAll('-', ' ')}`,
    };
  }

  return {
    path,
    targetId: path ? fieldId(path) : 'builder-form',
    label: FIELD_LABELS[path] ?? (path || 'Document'),
  };
}

export function resolveMissingTargetId(path: string): string {
  if (path === 'starts_at') return 'start-date';
  if (path === 'previous_starts_at') {
    return document.getElementById('history-0-date') ? 'history-0-date' : 'add-history';
  }
  return fieldId(path);
}

/** Expand any collapsed ancestor <details> elements and focus the target control. */
export function focusTargetElement(targetId: string): void {
  const el = document.getElementById(targetId);
  if (!el) return;
  let parent: HTMLElement | null = el.parentElement;
  while (parent) {
    if (parent instanceof HTMLDetailsElement) {
      parent.open = true;
    }
    parent = parent.parentElement;
  }
  el.focus();
}

export function hasAnyValue(event: Record<string, unknown>, paths: string[]): boolean {
  return paths.some((path) => {
    const value = path.split('.').reduce<unknown>((cur, key) => {
      if (cur && typeof cur === 'object' && Object.hasOwn(cur, key)) {
        return (cur as Record<string, unknown>)[key];
      }
      return undefined;
    }, event);
    if (value == null || value === '') return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
  });
}

export function getTicketField(ticket: Record<string, unknown>, path: string): string {
  const value = path.split('.').reduce<unknown>((cur, key) => {
    if (cur && typeof cur === 'object' && Object.hasOwn(cur, key)) {
      return (cur as Record<string, unknown>)[key];
    }
    return undefined;
  }, ticket);
  return value == null ? '' : String(value);
}

export function formatByteSize(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
