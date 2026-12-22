import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { render } from '../src/scripts/event-html.ts';

function fixture() {
  const event = JSON.parse(
    readFileSync('examples/publisher/build-night-2026-11.openajang.json', 'utf8'),
  );
  event.ends_at = '2026-11-14T21:00:00+08:00';
  event.registration.closes_at = '2026-11-10T23:59:00+08:00';
  event.tickets = [
    {
      id: 'standard',
      name: 'Standard',
      description: 'General admission',
      price: { amount: '750.00', currency: 'PHP' },
      availability: 'available',
      url: 'https://community.example.org/events/build-night-2026-11/tickets',
    },
  ];
  return event;
}

test('ticket qualifications survive rendering and markup is escaped', () => {
  const event = JSON.parse(readFileSync('examples/pycon-davao-2026.openajang.json', 'utf8'));
  const ticket = event.tickets.find((t: any) => t.description);
  assert.ok(ticket);
  const description = ticket.description;
  ticket.description += '\n<script>alert(1)</script>';
  const html = render(event);
  assert.ok(html.includes(description));
  assert.ok(html.includes('\n&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<h1>') && html.includes('<h2>Tickets</h2>'));
});

test('static export is deterministic and labels registration as published', () => {
  const event = fixture();
  const html = render(event);
  assert.equal(render(event), html);
  assert.match(html, /Registration required \(as published\) · open/);
  assert.match(html, /Registration details/);
  assert.doesNotMatch(html, />Register</);
  assert.match(html, /Ticket details/);
  assert.match(html, / · availability as published: available/);
  assert.doesNotMatch(html, / · available/);
});

test('cancelled, postponed and completed static pages hide unqualified registration and purchase prompts', () => {
  for (const status of ['cancelled', 'postponed', 'completed']) {
    const event = fixture();
    event.status = status;
    const html = render(event);
    assert.match(html, new RegExp(`<strong>Status:</strong> ${status}`));
    assert.doesNotMatch(html, /Registration required/);
    assert.doesNotMatch(html, /· open/);
    assert.doesNotMatch(
      html,
      /href="https:\/\/community\.example\.org\/events\/build-night-2026-11\/register"/,
    );
    assert.doesNotMatch(html, /· available/);
    assert.doesNotMatch(html, /availability as published/);
    assert.match(html, /Ticket availability labels are hidden/);
    assert.match(html, /Ticket details/);
    assert.match(html, /Standard/);
    assert.match(html, /General admission/);
    assert.match(
      html,
      /href="https:\/\/community\.example\.org\/events\/build-night-2026-11"[^>]*>Event website<\/a>/,
    );
    if (status === 'postponed') {
      assert.match(html, /Was planned for \(unconfirmed\):/);
      assert.match(html, /2026-11-14T18:00:00\+08:00 to 2026-11-14T21:00:00\+08:00/);
      assert.doesNotMatch(html, /When:/);
    } else {
      assert.match(html, /When:/);
    }
  }
});

test('contextual rendering respects lifecycle, elapsed events and stale sources', () => {
  const event = fixture();
  const live = render(event, true, {
    now: new Date('2026-10-30T09:00:00Z'),
    freshness: 'fresh',
  });
  assert.match(live, /Registration required · open/);
  assert.match(live, />Register<\/a>/);
  assert.match(live, /· available/);
  assert.doesNotMatch(live, /availability as published/);
  assert.match(live, /Ticket details/);

  const expired = render(event, true, {
    now: new Date('2026-12-18T12:00:00Z'),
    freshness: 'fresh',
  });
  assert.doesNotMatch(expired, /Registration required/);
  assert.doesNotMatch(expired, /· open/);
  assert.doesNotMatch(expired, />Register</);
  assert.doesNotMatch(expired, /· available/);
  assert.match(expired, /Ticket availability labels are hidden/);
  assert.match(expired, /Ticket details/);
  assert.match(expired, /Event website/);
  assert.match(expired, /General admission/);

  const stale = render(event, true, {
    now: new Date('2026-10-30T09:00:00Z'),
    freshness: 'stale',
  });
  assert.doesNotMatch(stale, /· open/);
  assert.doesNotMatch(stale, />Register</);
  assert.match(stale, />View registration<\/a>/);
  assert.doesNotMatch(stale, /· available/);
  assert.match(stale, /Ticket availability labels are hidden/);
  assert.match(stale, /Ticket details/);
  assert.match(stale, /the event data is stale/);
  assert.match(stale, /live availability not confirmed/);
  assert.match(stale, /Event website/);

  const closePassed = render(event, true, {
    now: new Date('2026-11-11T00:00:00Z'),
    freshness: 'fresh',
  });
  assert.doesNotMatch(closePassed, /· open/);
  assert.doesNotMatch(closePassed, />Register</);
  assert.match(closePassed, />View registration<\/a>/);
  assert.match(closePassed, /conflicts with its deadlines/);
  assert.match(closePassed, /Event website/);

  for (const status of ['cancelled', 'postponed', 'completed']) {
    const hidden = fixture();
    hidden.status = status;
    const html = render(hidden, true, {
      now: new Date('2026-10-30T09:00:00Z'),
      freshness: 'fresh',
    });
    assert.match(html, new RegExp(`<strong>Status:</strong> ${status}`));
    assert.doesNotMatch(html, /· open/);
    assert.doesNotMatch(html, />Register</);
    assert.doesNotMatch(html, /· available/);
    assert.match(html, /Ticket availability labels are hidden/);
    assert.match(html, /Ticket details/);
    assert.match(html, /Event website/);
    if (status === 'postponed') {
      assert.match(html, /Was planned for \(unconfirmed\):/);
      assert.doesNotMatch(html, /When:/);
    }
  }
});

test('contextual rendering respects date-only event zones', () => {
  const event = fixture();
  delete event.ends_at;
  delete event.registration.closes_at;
  event.starts_at = '2026-11-14';
  event.time_zone = 'Asia/Manila';
  const onLastDay = render(event, true, {
    now: new Date('2026-11-14T15:59:59Z'),
    freshness: 'fresh',
  });
  assert.match(onLastDay, /Registration required · open/);
  assert.match(onLastDay, /\(time not specified\)/);
  const nextDay = render(event, true, {
    now: new Date('2026-11-14T16:00:00Z'),
    freshness: 'fresh',
  });
  assert.doesNotMatch(nextDay, /Registration required/);
  assert.doesNotMatch(nextDay, /· open/);
  assert.doesNotMatch(nextDay, />Register</);
});

test('co_organizers, virtual status/instructions-only, paragraph breaks, and pricing render cleanly', () => {
  const event = fixture();
  event.description = 'First paragraph.\n\nSecond <b>paragraph</b>.';
  event.co_organizers = [{ name: 'Partner Group' }, { name: 'Local Lab' }];
  event.location = {
    type: 'virtual',
    virtual: {
      platform: 'Zoom',
      instructions: 'Join link is emailed after sign-up.\n\nCheck spam if missing.',
    },
  };
  event.tickets = [
    { id: 'free', name: 'Community', price: { amount: '0', currency: 'PHP' } },
    { id: 'paid', name: 'Supporter', price: { amount: '500.00', currency: 'PHP' } },
  ];
  const html = render(event);
  assert.match(html, /<strong>Co-organizers:<\/strong> Partner Group, Local Lab/);
  assert.match(html, /<p style="white-space:pre-wrap">First paragraph\.<\/p><p style="white-space:pre-wrap">Second &lt;b&gt;paragraph&lt;\/b&gt;\.<\/p>/);
  assert.match(html, /<strong>Where:<\/strong> Zoom/);
  assert.doesNotMatch(html, /Online details to be announced/);
  assert.match(html, /Join link is emailed after sign-up\.<\/p><p style="white-space:pre-wrap">Check spam if missing\./);
  assert.match(html, /<strong>Pricing:<\/strong> Free and paid options/);

  event.location.virtual = { status: 'tentative', platform: 'Livestream', instructions: 'Stream link pending.' };
  assert.match(render(event), /<strong>Where:<\/strong> Livestream \(tentative\)/);

  event.location.virtual = { status: 'to_be_announced' };
  assert.match(render(event), /<strong>Where:<\/strong> Online details to be announced/);

  event.tickets = [{ id: 'free', name: 'Free', price: { amount: '0', currency: 'PHP' } }];
  assert.match(render(event), /<strong>Pricing:<\/strong> Free<\/p>/);

  event.tickets = [{ id: 'unknown', name: 'RSVP' }];
  assert.match(render(event), /<strong>Pricing:<\/strong> Price not published/);
});
