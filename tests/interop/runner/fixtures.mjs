/**
 * OpenAjang 0.1 interoperability test fixtures parameterized by local server origins.
 *
 * All generated event documents conform to OpenAjang 0.1 strict validation rules:
 * - `openajang: "0.1"` and `$schema` reference
 * - RFC 3339 timestamps with uppercase `T` and explicit offset/`Z`
 * - Valid ISO 3166-1 alpha-2 country codes, ISO 4217 currency codes, IANA zones, BCP 47 tags
 * - No `null` values, empty strings, or empty arrays
 */

export const SCHEMA_URL = 'https://openajang.nedpals.xyz/schema/0.1/event.json';
export const FIXED_NOW = '2026-12-26T12:00:00Z';
export const CONVERTED_AUTUMN_ID = 'urn:uuid:7c9e6679-7425-40de-944b-e07fc1f90ae7';

/**
 * Builds the canonical primary scheduled event (v1: Hall A, open registration).
 */
export function buildSummitV1({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/summit`,
    url: `${originA}/events/summit`,
    title: 'OpenAjang Interop Summit 2027',
    summary: 'Community conference covering interoperable event publishing and discovery.',
    description: 'Two tracks of practical talks and workshops on open event metadata.\n\nBring a laptop for the hands-on validation session.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-05-15T09:00:00+08:00',
    ends_at: '2027-05-15T17:00:00+08:00',
    time_zone: 'Asia/Kuala_Lumpur',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Hall A',
        address: {
          street: '100 Commons Way',
          locality: 'Kuala Lumpur',
          country: 'MY'
        },
        coordinates: {
          latitude: 3.139,
          longitude: 101.6869
        }
      }
    },
    organizer: {
      name: 'OpenAjang Working Group',
      url: `${originA}/organizer`
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/summit`
    },
    tickets: [
      {
        id: 'community-pass',
        name: 'Community Pass',
        availability: 'available',
        price: {
          amount: '0',
          currency: 'MYR'
        }
      }
    ],
    tags: ['conference', 'interoperability'],
    updated_at: '2026-12-20T10:00:00Z'
  };
}

/**
 * Same-ID venue update (v2: Grand Hall B, advanced updated_at).
 */
export function buildSummitV2({ originA }) {
  const v1 = buildSummitV1({ originA });
  return {
    ...v1,
    location: {
      ...v1.location,
      physical: {
        ...v1.location.physical,
        name: 'Grand Hall B'
      }
    },
    updated_at: '2026-12-22T10:00:00Z'
  };
}

/**
 * Unchanged rebuild: identical meaningful fields to v1, newer updated_at,
 * and deliberately reordered object keys to verify canonical comparison.
 */
export function buildSummitUnchangedRebuild({ originA }) {
  const v1 = buildSummitV1({ originA });
  return {
    updated_at: '2026-12-23T10:00:00Z',
    tags: [...v1.tags],
    tickets: v1.tickets.map((t) => ({
      price: { currency: t.price.currency, amount: t.price.amount },
      availability: t.availability,
      name: t.name,
      id: t.id
    })),
    registration: {
      url: v1.registration.url,
      status: v1.registration.status,
      required: v1.registration.required
    },
    organizer: {
      url: v1.organizer.url,
      name: v1.organizer.name
    },
    location: {
      physical: {
        coordinates: {
          longitude: v1.location.physical.coordinates.longitude,
          latitude: v1.location.physical.coordinates.latitude
        },
        address: {
          country: v1.location.physical.address.country,
          locality: v1.location.physical.address.locality,
          street: v1.location.physical.address.street
        },
        name: v1.location.physical.name,
        status: v1.location.physical.status
      },
      type: v1.location.type
    },
    time_zone: v1.time_zone,
    ends_at: v1.ends_at,
    starts_at: v1.starts_at,
    status: v1.status,
    language: v1.language,
    description: v1.description,
    summary: v1.summary,
    title: v1.title,
    url: v1.url,
    id: v1.id,
    type: v1.type,
    openajang: v1.openajang,
    $schema: v1.$schema
  };
}

/**
 * Material content change with NON-advancing updated_at (triggers publisher warning).
 */
export function buildSummitNonAdvancing({ originA }) {
  const v2 = buildSummitV2({ originA });
  return {
    ...v2,
    location: {
      ...v2.location,
      physical: {
        ...v2.location.physical,
        name: 'Annex Room C'
      }
    },
    updated_at: '2026-12-20T10:00:00Z'
  };
}

/**
 * Date-only unknown-hours announcement with open registration.
 */
export function buildDateOnlyEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/summer-fair`,
    url: `${originA}/events/summer-fair`,
    title: 'Summer Makers Fair',
    summary: 'Date announced; exact opening hours will be published closer to the event.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-07-10',
    time_zone: 'Asia/Kuala_Lumpur',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Civic Courtyard',
        address: {
          locality: 'Kuala Lumpur',
          country: 'MY'
        }
      }
    },
    organizer: {
      name: 'Civic Makers Collective'
    },
    registration: {
      required: false,
      status: 'open',
      url: `${originA}/register/summer-fair`
    },
    updated_at: '2026-12-18T08:00:00Z'
  };
}

/**
 * Postponed event retaining old starts_at and stale registration URL (must be suppressed).
 */
export function buildPostponedEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/winter-meetup`,
    url: `${originA}/events/winter-meetup`,
    title: 'Winter Builders Meetup',
    summary: 'Postponed pending new venue confirmation.',
    language: 'en',
    status: 'postponed',
    status_note: 'Postponed due to building maintenance; replacement date will be announced.',
    starts_at: '2027-02-14T18:30:00+08:00',
    ends_at: '2027-02-14T21:00:00+08:00',
    time_zone: 'Asia/Kuala_Lumpur',
    location: {
      type: 'physical',
      physical: {
        status: 'tentative',
        name: 'Main Auditorium'
      }
    },
    organizer: {
      name: 'Builders Guild'
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/winter-meetup`
    },
    updated_at: '2026-12-21T09:00:00Z'
  };
}

/**
 * Rescheduled event with previous_starts_at history and open registration.
 */
export function buildRescheduledEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/spring-workshop`,
    url: `${originA}/events/spring-workshop`,
    title: 'Spring Schema Workshop',
    summary: 'Moved to a new confirmed date in June 2027.',
    language: 'en',
    status: 'rescheduled',
    status_note: 'Moved forward by one month to accommodate speaker travel.',
    starts_at: '2027-06-20T09:00:00+08:00',
    ends_at: '2027-06-20T16:00:00+08:00',
    previous_starts_at: ['2027-05-20T09:00:00+08:00'],
    time_zone: 'Asia/Kuala_Lumpur',
    location: {
      type: 'virtual',
      virtual: {
        status: 'confirmed',
        url: `${originA}/join-info/spring-workshop`,
        platform: 'Jitsi',
        instructions: 'Public join guidance is published 24 hours before the session.'
      }
    },
    organizer: {
      name: 'Open Standards Group'
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/spring-workshop`
    },
    updated_at: '2026-12-22T11:00:00Z'
  };
}

/**
 * Cancelled event retaining stale registration URL (must be suppressed).
 */
export function buildCancelledEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/cancelled-talk`,
    url: `${originA}/events/cancelled-talk`,
    title: 'Cancelled Evening Talk',
    summary: 'This event has been cancelled.',
    language: 'en',
    status: 'cancelled',
    status_note: 'Cancelled by the organizer; no replacement session is planned.',
    starts_at: '2027-03-12T19:00:00Z',
    ends_at: '2027-03-12T21:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Room 204'
      }
    },
    organizer: {
      name: 'Local Tech Circle'
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/cancelled-talk`
    },
    updated_at: '2026-12-23T12:00:00Z'
  };
}

/**
 * Past timed event relative to FIXED_NOW (2026-12-26T12:00:00Z) with stale open registration.
 */
export function buildPastTimedEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/past-timed`,
    url: `${originA}/events/past-timed`,
    title: 'November Code Sprint',
    summary: 'Past timed event whose status remains scheduled.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2026-11-10T09:00:00Z',
    ends_at: '2026-11-10T17:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Lab 1'
      }
    },
    organizer: {
      name: 'Sprint Hosts'
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/past-timed`
    },
    updated_at: '2026-11-01T08:00:00Z'
  };
}

/**
 * Past date-only event relative to FIXED_NOW (2026-12-26T12:00:00Z) with stale open registration.
 */
export function buildPastDateOnlyEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/past-date-only`,
    url: `${originA}/events/past-date-only`,
    title: 'Autumn Open House',
    summary: 'Past date-only event whose status remains scheduled.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2026-11-01',
    time_zone: 'UTC',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Atrium'
      }
    },
    organizer: {
      name: 'Community Hub'
    },
    registration: {
      required: false,
      status: 'open',
      url: `${originA}/register/past-date-only`
    },
    updated_at: '2026-10-15T08:00:00Z'
  };
}

/**
 * Same URL serves a completely different effective Event ID.
 */
export function buildDifferentIdEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/different-event-999`,
    url: `${originA}/events/summit`,
    title: 'Unrelated Replacement Event',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-09-01T10:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Other Building'
      }
    },
    organizer: {
      name: 'Different Organizer'
    },
    updated_at: '2026-12-25T10:00:00Z'
  };
}

/**
 * Competing same-ID document served from Origin C with altered registration URL.
 * Consumers MUST quarantine this and MUST NOT overwrite Origin A's stored event.
 */
export function buildCompetingOriginCEvent({ originA, originC }) {
  const v1 = buildSummitV1({ originA });
  return {
    ...v1,
    registration: {
      required: true,
      status: 'open',
      url: 'https://hijack.example/pay'
    },
    publisher: {
      name: 'Untrusted Mirror',
      url: originC
    },
    updated_at: '2026-12-25T12:00:00Z'
  };
}

/**
 * Cross-origin event document hosted on Origin B, explicitly linked from Origin A HTML.
 */
export function buildCrossOriginEvent({ originA, originB }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/cross-origin`,
    url: `${originA}/events/cross-origin`,
    title: 'Cross-Origin Hosted Seminar',
    summary: 'HTML page on Origin A links to JSON document hosted on Origin B.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-08-05T14:00:00Z',
    ends_at: '2027-08-05T16:00:00Z',
    location: {
      type: 'hybrid',
      physical: {
        status: 'confirmed',
        name: 'Seminar Room 3',
        address: {
          locality: 'Singapore',
          country: 'SG'
        }
      },
      virtual: {
        status: 'confirmed',
        url: `${originA}/events/cross-origin`,
        platform: 'BigBlueButton'
      }
    },
    organizer: {
      name: 'Cross-Origin Organizers'
    },
    publisher: {
      name: 'Origin B Static Host',
      url: originB
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/cross-origin`
    },
    updated_at: '2026-12-19T12:00:00Z'
  };
}

/**
 * Mismatched event.url relative to HTML page URL (triggers relationship-mismatch + warning).
 */
export function buildMismatchedUrlEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/mismatch-id`,
    url: 'https://canonical-elsewhere.example/events/mismatch',
    title: 'Mismatched Event URL Listing',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-08-20T10:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Hall M'
      }
    },
    organizer: {
      name: 'Mismatch Group'
    },
    registration: {
      required: false,
      status: 'open',
      url: `${originA}/register/mismatch`
    },
    updated_at: '2026-12-20T12:00:00Z'
  };
}

/**
 * Event for implicit <head> + inert <template> HTML discovery.
 */
export function buildImplicitHeadEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/implicit-head`,
    url: `${originA}/events/implicit-head`,
    title: 'Implicit Head Discovery Event',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-08-25T10:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Gallery 1'
      }
    },
    organizer: {
      name: 'HTML5 Test Group'
    },
    registration: {
      required: false,
      status: 'open',
      url: `${originA}/register/implicit-head`
    },
    updated_at: '2026-12-20T12:00:00Z'
  };
}

/**
 * Event for redirect target verification (conditional header stripping + cookie non-echo).
 */
export function buildRedirectTargetEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/redirect-event`,
    url: `${originA}/events/redirect-event`,
    title: 'Redirect Verified Event',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-09-10T10:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Room R1'
      }
    },
    organizer: {
      name: 'Redirect Testers'
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/redirect-event`
    },
    updated_at: '2026-12-20T12:00:00Z'
  };
}

/**
 * Event for 410 Gone removal check (independent of summit state).
 */
export function buildRemovableEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/removable`,
    url: `${originA}/events/removable`,
    title: 'Removable Event Listing',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-09-15T10:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Room Z'
      }
    },
    organizer: {
      name: 'Lifecycle Hosts'
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/removable`
    },
    updated_at: '2026-12-20T12:00:00Z'
  };
}

/**
 * Atom feed Event F1 (v1 and v2 for verifying direct refresh after feed disappearance).
 */
export function buildFeedEventF1V1({ originB }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originB}/events/f1`,
    url: `${originB}/events/f1`,
    title: 'Feed Event One',
    summary: 'Listed in Atom snapshot 1, removed in snapshot 2.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-10-01T10:00:00Z',
    ends_at: '2027-10-01T12:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Studio B1',
        address: {
          locality: 'Tokyo',
          country: 'JP'
        }
      }
    },
    organizer: {
      name: 'Origin B Feed Publisher',
      url: originB
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originB}/register/f1`
    },
    updated_at: '2026-12-15T09:00:00Z'
  };
}

export function buildFeedEventF1V2({ originB }) {
  const v1 = buildFeedEventF1V1({ originB });
  return {
    ...v1,
    location: {
      ...v1.location,
      physical: {
        ...v1.location.physical,
        name: 'Studio B2'
      }
    },
    updated_at: '2026-12-24T09:00:00Z'
  };
}

/**
 * Atom feed Event F2 (remains in both snapshot 1 and snapshot 2).
 */
export function buildFeedEventF2({ originB }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originB}/events/f2`,
    url: `${originB}/events/f2`,
    title: 'Feed Event Two',
    summary: 'Listed in both Atom snapshot 1 and snapshot 2.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-10-12T14:00:00Z',
    ends_at: '2027-10-12T16:00:00Z',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Auditorium B',
        address: {
          locality: 'Tokyo',
          country: 'JP'
        }
      }
    },
    organizer: {
      name: 'Origin B Feed Publisher',
      url: originB
    },
    registration: {
      required: false,
      status: 'waitlist',
      url: `${originB}/register/f2`
    },
    updated_at: '2026-12-16T09:00:00Z'
  };
}

/**
 * Raw invalid JSON strings served with HTTP 200 for strict rejection tests.
 */
export function buildInvalidPayloads({ originA }) {
  const v1 = buildSummitV1({ originA });
  return {
    missingRequired: JSON.stringify({
      openajang: '0.1',
      type: 'event'
    }),
    brokenSchema: JSON.stringify({
      ...v1,
      status: 'tentative'
    }),
    duplicateKeys: JSON.stringify(v1).replace(
      `"title":${JSON.stringify(v1.title)}`,
      `"title":"First Title","title":${JSON.stringify(v1.title)}`
    )
  };
}

/**
 * Escapes text for safe inclusion in Atom XML elements/attributes.
 */
function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * Builds an Atom 1.0 feed document conforming to FEEDS.md.
 * Snapshot 1 includes F1 and F2; Snapshot 2 omits F1.
 */
export function buildAtomFeedXml({ originB, snapshot = 1 }) {
  const f1 = buildFeedEventF1V1({ originB });
  const f2 = buildFeedEventF2({ originB });
  const entries = snapshot === 1
    ? [
        { event: f1, jsonUrl: `${originB}/events/f1.openajang.json`, entryUpdated: '2026-12-15T10:00:00Z' },
        { event: f2, jsonUrl: `${originB}/events/f2.openajang.json`, entryUpdated: '2026-12-16T10:00:00Z' }
      ]
    : [
        { event: f2, jsonUrl: `${originB}/events/f2.openajang.json`, entryUpdated: '2026-12-16T10:00:00Z' }
      ];

  const feedUpdated = snapshot === 1 ? '2026-12-16T10:00:00Z' : '2026-12-23T10:00:00Z';

  const entryXml = entries
    .map(
      ({ event, jsonUrl, entryUpdated }) => `  <entry>
    <id>${xmlEscape(event.id)}</id>
    <title>${xmlEscape(event.title)}</title>
    <updated>${xmlEscape(entryUpdated)}</updated>
    <summary>${xmlEscape(event.summary)}</summary>
    <link rel="alternate" type="text/html" href="${xmlEscape(event.url)}" />
    <link rel="alternate" type="application/vnd.openajang+json" href="${xmlEscape(jsonUrl)}" />
  </entry>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${xmlEscape(`${originB}/events.atom`)}</id>
  <title>Origin B Events Feed</title>
  <updated>${xmlEscape(feedUpdated)}</updated>
  <author>
    <name>Origin B Feed Service</name>
  </author>
  <link rel="self" type="application/atom+xml" href="${xmlEscape(`${originB}/events.atom`)}" />
  <link rel="alternate" type="text/html" href="${xmlEscape(`${originB}/`)}" />
${entryXml}
</feed>
`;
}

/**
 * Converted directory event (initial UUID-identified record pointing to organizer URL).
 */
export function buildConvertedAutumnInitial({ originA, originB }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: CONVERTED_AUTUMN_ID,
    url: `${originA}/events/autumn-meetup`,
    title: 'Autumn Civic Meetup 2027',
    summary: 'Evening gathering for local organizers and open-standards maintainers.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-10-18T18:00:00+08:00',
    ends_at: '2027-10-18T21:00:00+08:00',
    time_zone: 'Asia/Kuala_Lumpur',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Community Hub',
        address: {
          street: '42 Station Road',
          locality: 'Kuala Lumpur',
          country: 'MY'
        }
      }
    },
    organizer: {
      name: 'Civic Meetup Hosts',
      url: `${originA}/organizer`
    },
    publisher: {
      name: 'Regional Events Directory',
      url: originB
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/autumn-meetup`
    },
    updated_at: '2026-12-20T12:00:00Z'
  };
}

/**
 * Directory-owned survivor revision under the same UUID with advancing updated_at.
 */
export function buildConvertedAutumnSurvivor({ originA, originB }) {
  const initial = buildConvertedAutumnInitial({ originA, originB });
  return {
    ...initial,
    location: {
      ...initial.location,
      physical: {
        ...initial.location.physical,
        name: 'Community Hub Hall B'
      }
    },
    updated_at: '2026-12-22T10:00:00Z'
  };
}

/**
 * Directory survivor revision that updates venue while copying an earlier native updated_at.
 */
export function buildConvertedAutumnSurvivorRollback({ originA, originB }) {
  const initial = buildConvertedAutumnInitial({ originA, originB });
  return {
    ...initial,
    location: {
      ...initial.location,
      physical: {
        ...initial.location.physical,
        name: 'Community Hub Hall C'
      }
    },
    updated_at: '2026-12-18T09:00:00Z'
  };
}

/**
 * Directory survivor revision marking the converted UUID event cancelled.
 */
export function buildConvertedAutumnSurvivorCancelled({ originA, originB }) {
  const initial = buildConvertedAutumnInitial({ originA, originB });
  return {
    ...initial,
    status: 'cancelled',
    status_note: 'Cancelled by the organizer; mirrored from the organizer listing.',
    updated_at: '2026-12-23T12:00:00Z'
  };
}

/**
 * Organizer-published native event with URL-based effective Event ID.
 */
export function buildNativeAutumnEvent({ originA }) {
  return {
    $schema: SCHEMA_URL,
    openajang: '0.1',
    type: 'event',
    id: `${originA}/events/autumn-meetup`,
    url: `${originA}/events/autumn-meetup`,
    title: 'Autumn Civic Meetup 2027',
    summary: 'Evening gathering for local organizers and open-standards maintainers.',
    language: 'en',
    status: 'scheduled',
    starts_at: '2027-10-18T18:00:00+08:00',
    ends_at: '2027-10-18T21:00:00+08:00',
    time_zone: 'Asia/Kuala_Lumpur',
    location: {
      type: 'physical',
      physical: {
        status: 'confirmed',
        name: 'Community Hub Hall B',
        address: {
          street: '42 Station Road',
          locality: 'Kuala Lumpur',
          country: 'MY'
        }
      }
    },
    organizer: {
      name: 'Civic Meetup Hosts',
      url: `${originA}/organizer`
    },
    registration: {
      required: true,
      status: 'open',
      url: `${originA}/register/autumn-meetup`
    },
    updated_at: '2026-12-18T09:00:00Z'
  };
}

/**
 * Organizer-published cancellation for the native URL-based event.
 */
export function buildNativeAutumnCancelled({ originA }) {
  const native = buildNativeAutumnEvent({ originA });
  return {
    ...native,
    status: 'cancelled',
    status_note: 'Cancelled by the organizer; no replacement date is planned.',
    updated_at: '2026-12-24T09:00:00Z'
  };
}

/**
 * Returns all valid event fixtures keyed by name for schema/conformance verification.
 */
export function buildAllValidFixtures(origins) {
  return {
    summitV1: buildSummitV1(origins),
    summitV2: buildSummitV2(origins),
    summitUnchangedRebuild: buildSummitUnchangedRebuild(origins),
    summitNonAdvancing: buildSummitNonAdvancing(origins),
    dateOnly: buildDateOnlyEvent(origins),
    postponed: buildPostponedEvent(origins),
    rescheduled: buildRescheduledEvent(origins),
    cancelled: buildCancelledEvent(origins),
    pastTimed: buildPastTimedEvent(origins),
    pastDateOnly: buildPastDateOnlyEvent(origins),
    differentId: buildDifferentIdEvent(origins),
    competingOriginC: buildCompetingOriginCEvent(origins),
    crossOrigin: buildCrossOriginEvent(origins),
    mismatchedUrl: buildMismatchedUrlEvent(origins),
    implicitHead: buildImplicitHeadEvent(origins),
    redirectTarget: buildRedirectTargetEvent(origins),
    removable: buildRemovableEvent(origins),
    feedF1V1: buildFeedEventF1V1(origins),
    feedF1V2: buildFeedEventF1V2(origins),
    feedF2: buildFeedEventF2(origins),
    convertedAutumnInitial: buildConvertedAutumnInitial(origins),
    convertedAutumnSurvivor: buildConvertedAutumnSurvivor(origins),
    convertedAutumnSurvivorRollback: buildConvertedAutumnSurvivorRollback(origins),
    convertedAutumnSurvivorCancelled: buildConvertedAutumnSurvivorCancelled(origins),
    nativeAutumnEvent: buildNativeAutumnEvent(origins),
    nativeAutumnCancelled: buildNativeAutumnCancelled(origins)
  };
}
