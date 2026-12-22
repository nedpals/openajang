import { classifyPricing, eventActionPolicy, type EventActionContext, type EventActionPolicy, type PricingClassification } from '@openajang/core/adapters';

type RecordObject = Record<string, any>;
export function escape(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
function renderParagraphs(value: unknown): string {
  const text = String(value ?? '');
  return text
    .split(/\r?\n\r?\n/)
    .map((part) => `<p style="white-space:pre-wrap">${escape(part)}</p>`)
    .join('');
}
function renderInlineBreaks(value: unknown): string {
  return String(value ?? '')
    .split(/\r?\n\r?\n/)
    .map((part) => escape(part))
    .join('<br><br>');
}
const PRICING_LABELS: Record<PricingClassification, string> = {
  free: 'Free',
  paid: 'Paid',
  mixed: 'Free and paid options',
  unpublished: 'Price not published',
};
function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
function link(value: unknown, label: string): string {
  const url = safeUrl(value);
  return url ? `<a href="${escape(url)}" rel="noopener noreferrer">${escape(label)}</a>` : '';
}
function lifecycleSuppressed(status: unknown): boolean {
  return status === 'cancelled' || status === 'postponed' || status === 'completed';
}
function hiddenCause(event: RecordObject, context?: EventActionContext, policy?: EventActionPolicy | null): string {
  if (lifecycleSuppressed(event.status)) return `the event is ${event.status}`;
  if (context && context.freshness !== 'fresh')
    return context.freshness === 'stale'
      ? 'the event data is stale'
      : 'the freshness of the event data is unknown';
  if (policy?.cautious) return 'the published registration status conflicts with its deadlines';
  return 'current event timing or registration state does not support it';
}
function registrationText(
  registration: RecordObject | undefined,
  event: RecordObject,
  context?: EventActionContext,
): string {
  if (!registration || typeof registration !== 'object') return 'Registration details not specified';
  const required =
    registration.required === true
      ? 'Registration required'
      : registration.required === false
        ? 'Registration not required'
        : 'Registration details';
  const publishedStatus =
    typeof registration.status === 'string'
      ? ` · ${escape(registration.status.replaceAll('_', ' '))}`
      : '';
  const instructions = registration.instructions
    ? `<br>${renderInlineBreaks(registration.instructions)}`
    : '';

  if (!context) {
    if (lifecycleSuppressed(event.status)) {
      return escape(`Registration actions are hidden because the event is ${event.status}.`);
    }
    if (event.status !== 'scheduled' && event.status !== 'rescheduled') {
      return 'Registration actions are hidden because the event status does not confirm an active event.';
    }
    const neutral = link(registration.url, 'Registration details');
    return `${escape(required)} (as published)${publishedStatus}${instructions}${neutral ? `<br>${neutral}` : ''}`;
  }

  const policy = eventActionPolicy(event, context);
  if (policy.displayState === 'suppressed') {
    return escape(`Registration actions are hidden because ${hiddenCause(event, context, policy)}.`);
  }
  if (policy.cautious) {
    const cautiousLink = policy.action ? link(policy.action.url, policy.action.label) : '';
    const cause = hiddenCause(event, context, policy);
    return `${escape(required)} (${escape(cause)}; live availability not confirmed)${instructions}${cautiousLink ? `<br>${cautiousLink}` : ''}`;
  }
  if (!policy.allowActivePrompts) {
    return escape(`Registration actions are hidden because ${hiddenCause(event, context, policy)}.`);
  }
  const stateText =
    policy.displayState === 'closed' || policy.displayState === 'not_yet_open'
      ? ` · ${escape(policy.displayState.replaceAll('_', ' '))}`
      : publishedStatus;
  const action = policy.action;
  const neutral =
    action || policy.displayState === 'open' || policy.displayState === 'waitlist' || policy.displayState === 'view'
      ? ''
      : link(registration.url, 'Registration details');
  const chosen = action ? link(action.url, action.label) : neutral;
  return `${escape(required)}${stateText}${instructions}${chosen ? `<br>${chosen}` : ''}`;
}
function virtualLocationText(virtual: RecordObject): string {
  const statusSuffix =
    virtual.status === 'tentative'
      ? ' (tentative)'
      : virtual.status === 'to_be_announced'
        ? ' (to be announced)'
        : '';
  const platformLabel = virtual.platform ? String(virtual.platform) : 'Online event';
  const linked = link(virtual.url, platformLabel);
  if (linked) {
    return `${linked}${statusSuffix}`;
  }
  if (virtual.status === 'to_be_announced') {
    return virtual.platform
      ? `${escape(virtual.platform)} (to be announced)`
      : 'Online details to be announced';
  }
  if (virtual.instructions) {
    return `${escape(platformLabel)}${statusSuffix}`;
  }
  return 'Online details to be announced';
}
export function render(
  event: RecordObject,
  showImage = true,
  context?: EventActionContext,
): string {
  const policy = context ? eventActionPolicy(event, context) : null;
  const allowTicketAvailability = context
    ? policy!.allowActivePrompts
    : event.status === 'scheduled' || event.status === 'rescheduled';
  const imageUrl = showImage ? safeUrl(event.image?.url) : null;
  const image = imageUrl
    ? `<img class="event-image" src="${escape(imageUrl)}" alt="${escape(event.image?.alt || '')}" referrerpolicy="no-referrer" loading="lazy">`
    : '';
  const pricing = classifyPricing(event);
  const ticketText =
    Array.isArray(event.tickets) && event.tickets.length
      ? `<h2>Tickets</h2><p><strong>Pricing:</strong> ${escape(PRICING_LABELS[pricing])}</p><ul>${event.tickets
          .map((ticket: RecordObject) => {
            const price = ticket.price
              ? `: ${escape(ticket.price.amount)} ${escape(ticket.price.currency)}`
              : '';
            const availability =
              allowTicketAvailability && ticket.availability
                ? context
                  ? ` · ${escape(String(ticket.availability).replaceAll('_', ' '))}`
                  : ` · availability as published: ${escape(String(ticket.availability).replaceAll('_', ' '))}`
                : '';
            const details = link(ticket.url, 'Ticket details');
            const linkText = details ? ` · ${details}` : '';
            const description = ticket.description
              ? renderParagraphs(ticket.description)
              : '';
            return `<li>${escape(ticket.name || 'Ticket')}${price}${availability}${linkText}${description}</li>`;
          })
          .join('')}</ul>${
          allowTicketAvailability
            ? ''
            : `<p>Ticket availability labels are hidden because ${escape(hiddenCause(event, context, policy))}.</p>`
        }`
      : '';
  const location = event.location || {};
  const physical = location.physical || {};
  const virtual = location.virtual || {};
  const venue = [
    physical.name,
    physical.address?.street,
    physical.address?.locality,
    physical.address?.region,
    physical.address?.postal_code,
    physical.address?.country,
  ]
    .filter(Boolean)
    .map(escape)
    .join(', ');
  const venueStatus =
    physical.status === 'tentative'
      ? ' (tentative)'
      : physical.status === 'to_be_announced' && venue
        ? ' (to be announced)'
        : '';
  const where = [
    location.type !== 'virtual' ? `${venue || 'Venue to be announced'}${venueStatus}` : '',
    location.type !== 'physical' ? virtualLocationText(virtual) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const coOrganizers = Array.isArray(event.co_organizers)
    ? event.co_organizers
        .map((party: RecordObject) => (party && typeof party.name === 'string' ? party.name.trim() : ''))
        .filter(Boolean)
        .map(escape)
    : [];
  const date = event.starts_at
    ? escape(event.starts_at) +
      (event.ends_at ? ` to ${escape(event.ends_at)}` : '') +
      (/^\d{4}-\d\d-\d\d$/.test(event.starts_at) ? ' (time not specified)' : '')
    : 'Date to be announced';
  const whenLabel = event.status === 'postponed' ? 'Was planned for (unconfirmed)' : 'When';
  const reg = registrationText(event.registration, event, context);
  return `${image}<h1>${escape(event.title || 'Untitled event')}</h1>${event.summary ? `<p>${escape(event.summary)}</p>` : ''}${event.description ? renderParagraphs(event.description) : ''}<p><strong>Status:</strong> ${escape(event.status || 'Not specified')}${event.status_note ? `: ${renderInlineBreaks(event.status_note)}` : ''}</p><p><strong>${whenLabel}:</strong> ${date}${event.time_zone ? ` · ${escape(event.time_zone)}` : ''}</p><p><strong>Where:</strong> ${where || 'Location to be announced'}</p><p><strong>Organizer:</strong> ${escape(event.organizer?.name || 'Not specified')}</p>${coOrganizers.length ? `<p><strong>Co-organizers:</strong> ${coOrganizers.join(', ')}</p>` : ''}<p><strong>Registration:</strong> ${reg}</p>${physical.instructions && location.type !== 'virtual' ? renderParagraphs(physical.instructions) : ''}${virtual.instructions && location.type !== 'physical' ? renderParagraphs(virtual.instructions) : ''}${ticketText}${link(event.url, 'Event website') ? `<p>${link(event.url, 'Event website')}</p>` : ''}`;
}
