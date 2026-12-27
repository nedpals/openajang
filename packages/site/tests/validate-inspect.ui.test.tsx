import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ValidateAndInspect from '../src/components/tools/validator/ValidateAndInspect.tsx';
import type { DocumentLoader } from '../src/lib/document-loader.ts';

const BUILD_NIGHT_PATH = resolve(
  process.cwd(),
  '../../examples/publisher/build-night-2026-11.openajang.json',
);

const loadBuildNight = () => JSON.parse(readFileSync(BUILD_NIGHT_PATH, 'utf8')) as Record<string, any>;

function makeUpcomingEvent() {
  const event = loadBuildNight();
  event.starts_at = '2099-11-14T18:00:00+08:00';
  event.ends_at = '2099-11-14T21:00:00+08:00';
  event.registration = {
    required: true,
    status: 'open',
    url: 'https://community.example.org/events/build-night/register',
    opens_at: '2026-01-01T00:00:00+08:00',
    closes_at: '2099-11-10T23:59:00+08:00',
  };
  event.tickets = [
    {
      id: 'standard',
      name: 'Standard',
      price: { amount: '500.00', currency: 'USD' },
      availability: 'available',
      url: 'https://community.example.org/events/build-night/tickets',
    },
  ];
  return event;
}

const EXAMPLES = [
  { file: 'pycon-davao-2026.openajang.json', title: 'PyCon Davao 2026' },
];

describe('ValidateAndInspect', () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState({}, '', '/validator/');
    vi.restoreAllMocks();
  });

  it('validates pasted JSON and shows summary, consumer preview, and conversions', async () => {
    const user = userEvent.setup();
    const raw = JSON.stringify(makeUpcomingEvent(), null, 2);

    render(<ValidateAndInspect examples={EXAMPLES} />);

    const textarea = screen.getByLabelText('Event JSON');
    fireEvent.change(textarea, { target: { value: raw } });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    expect(screen.getByRole('status')).toHaveTextContent(/Valid against the bundled OpenAjang 0.1 checks/i);
    const stages = screen.getByLabelText('Validation stages');
    expect(stages.querySelectorAll('dd[data-state="passed"]')).toHaveLength(2);

    const summary = screen.getByRole('region', { name: 'Document summary' });
    expect(within(summary).getByText('Event')).toBeInTheDocument();
    expect(within(summary).getByText('Organizer')).toBeInTheDocument();
    expect(within(summary).getByText('Attendance mode')).toBeInTheDocument();

    const previewTab = screen.getByRole('tab', { name: 'Consumer preview' });
    const conversionsTab = screen.getByRole('tab', { name: 'Conversions' });
    expect(previewTab).toBeEnabled();
    expect(conversionsTab).toBeEnabled();

    await user.click(previewTab);
    expect(screen.getByRole('heading', { name: 'Display policy readout' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rendered event preview' })).toBeInTheDocument();

    await user.click(conversionsTab);
    expect(screen.getByRole('heading', { name: 'Schema.org JSON-LD' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'JSCalendar' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'iCalendar (.ics)' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(3);
  });

  it('flags optional slips in Strict mode and passes with warnings and normalized JSON in Consumer mode', async () => {
    const user = userEvent.setup();
    const doc = makeUpcomingEvent();
    doc.summary = '';
    doc.tickets[0].price.currency = 'usd';
    const raw = JSON.stringify(doc, null, 2);

    render(<ValidateAndInspect examples={EXAMPLES} />);

    fireEvent.change(screen.getByLabelText('Event JSON'), { target: { value: raw } });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    expect(screen.getByRole('status')).toHaveTextContent(/problems? reported/i);
    expect(screen.getByRole('tab', { name: 'Consumer preview' })).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: 'Resilient (Consumer)' }));

    expect(screen.getByRole('status')).toHaveTextContent(/Valid in consumer mode with \d+ warnings?/i);
    expect(screen.getByRole('heading', { name: /Consumer warnings/i })).toBeInTheDocument();
    expect(screen.getByText('Normalized JSON')).toBeInTheDocument();
    expect(screen.getByText(/"currency": "USD"/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Consumer preview' })).toBeEnabled();
  });

  it('jumps to and selects the corresponding range in the textarea when clicking a diagnostic location', async () => {
    const user = userEvent.setup();
    const doc = makeUpcomingEvent();
    doc.tickets[0].price.currency = 'usd';
    const raw = JSON.stringify(doc, null, 2);

    render(<ValidateAndInspect examples={EXAMPLES} />);

    const textarea = screen.getByLabelText('Event JSON') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: raw } });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    const locateBtn = screen.getByRole('button', { name: /\/tickets\/0\/price\/currency/ });
    await user.click(locateBtn);

    expect(document.activeElement).toBe(textarea);
    expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe('"usd"');
  });

  it('updates Consumer preview policy readout when switching freshness from fresh to stale', async () => {
    const user = userEvent.setup();
    const raw = JSON.stringify(makeUpcomingEvent(), null, 2);

    render(<ValidateAndInspect examples={EXAMPLES} />);

    fireEvent.change(screen.getByLabelText('Event JSON'), { target: { value: raw } });
    await user.click(screen.getByRole('button', { name: 'Validate' }));
    await user.click(screen.getByRole('tab', { name: 'Consumer preview' }));

    const policySection = screen.getByRole('region', { name: 'Display policy readout' });
    expect(within(policySection).getByText('open')).toBeInTheDocument();
    expect(within(policySection).getByText('Register')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Stale' }));

    expect(within(policySection).getByText('view')).toBeInTheDocument();
    expect(within(policySection).getByText('View registration')).toBeInTheDocument();
    expect(within(policySection).getByText(/Data freshness is stale/i)).toBeInTheDocument();
  });

  it('shows JSCalendar and iCalendar decline diagnostics for date-only and postponed events', async () => {
    const user = userEvent.setup();
    const dateOnly = loadBuildNight();
    dateOnly.starts_at = '2099-11-14';
    delete dateOnly.ends_at;

    render(<ValidateAndInspect examples={EXAMPLES} />);

    fireEvent.change(screen.getByLabelText('Event JSON'), {
      target: { value: JSON.stringify(dateOnly, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Validate' }));
    await user.click(screen.getByRole('tab', { name: 'Conversions' }));

    expect(screen.getAllByText('Declined')).toHaveLength(2);
    expect(screen.getAllByText(/Declined:/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(1);

    const postponed = makeUpcomingEvent();
    postponed.status = 'postponed';
    fireEvent.change(screen.getByLabelText('Event JSON'), {
      target: { value: JSON.stringify(postponed, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Validate' }));
    await user.click(screen.getByRole('tab', { name: 'Conversions' }));

    expect(screen.getAllByText('Declined')).toHaveLength(2);
    expect(screen.getAllByText(/postponed/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(1);
  });

  it('loads from URL via injected DocumentLoader and explains cors-blocked errors', async () => {
    const user = userEvent.setup();
    const validRaw = JSON.stringify(makeUpcomingEvent(), null, 2);
    const loadUrl = vi
      .fn<DocumentLoader['loadUrl']>()
      .mockResolvedValueOnce({
        ok: true,
        text: validRaw,
        finalUrl: 'https://events.example.org/build-night.openajang.json',
        contentType: 'application/vnd.openajang+json',
        sourceMode: 'client-cors',
      })
      .mockResolvedValueOnce({
        ok: false,
        kind: 'cors-blocked',
        message: 'Could not fetch this URL.',
      });

    const mockLoader: DocumentLoader = {
      mode: 'client-cors',
      loadUrl,
    };

    render(<ValidateAndInspect examples={EXAMPLES} loader={mockLoader} />);

    await user.click(screen.getByRole('tab', { name: 'Load from URL' }));
    const urlInput = screen.getByLabelText('Public JSON URL');
    await user.type(urlInput, 'https://events.example.org/build-night.openajang.json');
    await user.click(screen.getByRole('button', { name: 'Load URL' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Valid against the bundled OpenAjang 0.1 checks/i);
    });
    expect(screen.getByText('application/vnd.openajang+json')).toBeInTheDocument();
    expect(loadUrl).toHaveBeenCalledTimes(1);

    fireEvent.change(urlInput, { target: { value: 'https://blocked.example.org/event.json' } });
    await user.click(screen.getByRole('button', { name: 'Load URL' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Access-Control-Allow-Origin/i);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/@openajang\/resolver/i);
  });

  it('writes valid JSON to sessionStorage when clicking Open in Builder', async () => {
    const user = userEvent.setup();
    const raw = JSON.stringify(makeUpcomingEvent(), null, 2);

    render(<ValidateAndInspect examples={EXAMPLES} />);

    const openBtn = screen.getByRole('button', { name: 'Open in Builder' });
    expect(openBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Event JSON'), { target: { value: raw } });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    expect(openBtn).toBeEnabled();
    await user.click(openBtn);

    expect(sessionStorage.getItem('openajang:handoff:builder-json')).toBe(raw);
  });

  it('deep-links ?example= on mount and validates immediately', async () => {
    const raw = JSON.stringify(makeUpcomingEvent(), null, 2);
    const fetchMock = vi.fn().mockResolvedValue(new Response(raw, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState({}, '', '/validator/?example=pycon-davao-2026.openajang.json');

    render(<ValidateAndInspect examples={EXAMPLES} />);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Valid against the bundled OpenAjang 0.1 checks/i);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/examples/pycon-davao-2026.openajang.json',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    vi.unstubAllGlobals();
  });

  it('deep-links ?url= on mount via injected DocumentLoader', async () => {
    const raw = JSON.stringify(makeUpcomingEvent(), null, 2);
    const loadUrl = vi.fn<DocumentLoader['loadUrl']>().mockResolvedValue({
      ok: true,
      text: raw,
      finalUrl: 'https://events.example.org/linked.openajang.json',
      contentType: 'application/json',
      sourceMode: 'client-cors',
    });
    window.history.replaceState({}, '', '/validator/?url=https%3A%2F%2Fevents.example.org%2Flinked.openajang.json');

    render(<ValidateAndInspect examples={EXAMPLES} loader={{ mode: 'client-cors', loadUrl }} />);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Valid against the bundled OpenAjang 0.1 checks/i);
    });
    expect(screen.getByRole('tab', { name: 'Load from URL' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('application/json')).toBeInTheDocument();
    expect(loadUrl).toHaveBeenCalledWith(
      'https://events.example.org/linked.openajang.json',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('shows identity source, publisher, updated_at, same_as, and self-declared provenance in Diagnostics', async () => {
    const user = userEvent.setup();
    const doc = makeUpcomingEvent();
    doc.id = 'https://community.example.org/events/build-night-explicit';
    doc.publisher = {
      name: 'Regional Event Directory',
      url: 'https://directory.example.net',
    };
    doc.same_as = ['https://alt.example.org/build-night'];
    doc.extensions = {
      'openajang:provenance-unstable': {
        method: 'converted',
        sources: [
          {
            url: 'https://community.example.org/build-night',
            role: 'primary',
            format: 'html',
            upstream_modified_at: '2026-09-12T04:30:00Z',
          },
        ],
        converted_by: 'example-converter/0.1',
        note: 'Converted from the public event page.',
      },
    };

    render(<ValidateAndInspect examples={EXAMPLES} />);

    fireEvent.change(screen.getByLabelText('Event JSON'), {
      target: { value: JSON.stringify(doc, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    const summary = screen.getByRole('region', { name: 'Document summary' });
    expect(within(summary).getByText('explicit id')).toBeInTheDocument();
    expect(within(summary).getByText('Regional Event Directory')).toBeInTheDocument();
    expect(within(summary).getByText('Differs from organizer name.')).toBeInTheDocument();
    expect(within(summary).getByText('Updated at')).toBeInTheDocument();
    expect(within(summary).getByRole('link', { name: 'https://alt.example.org/build-night' })).toBeInTheDocument();
    expect(within(summary).getByText(/do not transfer identity or authority/i)).toBeInTheDocument();

    const provenance = screen.getByRole('region', { name: 'Self-declared provenance' });
    expect(within(provenance).getByText(/self-asserted by the serving publisher/i)).toBeInTheDocument();
    expect(within(provenance).getByText('converted')).toBeInTheDocument();
    expect(within(provenance).getByText('example-converter/0.1')).toBeInTheDocument();
    expect(within(provenance).getByRole('link', { name: 'https://community.example.org/build-night' })).toHaveAttribute('rel', 'noopener noreferrer');

    // Malformed provenance extension is flagged as ignored while document stays valid.
    doc.extensions = {
      'openajang:provenance-unstable': { method: 'native' },
    };
    fireEvent.change(screen.getByLabelText('Event JSON'), {
      target: { value: JSON.stringify(doc, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    const malformedSection = screen.getByRole('region', { name: 'Self-declared provenance' });
    expect(within(malformedSection).getByText(/malformed and ignored/i)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Valid against the bundled OpenAjang 0.1 checks/i);
  });

  it('supports keyboard navigation to Compare tab and compares different-ID and stale-timestamp revisions', async () => {
    const user = userEvent.setup();
    const base = makeUpcomingEvent();
    base.id = 'https://directory.example.net/events/build-night';
    base.publisher = { name: 'Directory Host' };
    base.updated_at = '2026-10-15T10:00:00Z';

    render(<ValidateAndInspect examples={EXAMPLES} />);

    expect(screen.getByRole('tab', { name: 'Compare' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Event JSON'), {
      target: { value: JSON.stringify(base, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Validate' }));

    const diagnosticsTab = screen.getByRole('tab', { name: 'Diagnostics' });
    diagnosticsTab.focus();
    await user.keyboard('{End}');

    const compareTab = screen.getByRole('tab', { name: 'Compare' });
    expect(compareTab).toHaveAttribute('aria-selected', 'true');
    expect(compareTab).toHaveFocus();

    // Different-ID candidate
    const nativeCandidate = {
      ...base,
      id: 'https://organizer.example.org/events/build-night',
      publisher: { name: 'Organizer Host' },
      updated_at: '2026-10-18T10:00:00Z',
    };
    const compareInput = screen.getByLabelText('Candidate or next revision JSON');
    fireEvent.change(compareInput, {
      target: { value: JSON.stringify(nativeCandidate, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Compare revisions' }));

    expect(screen.getByText('Effective event ID differs. Treat these as two separate events.')).toBeInTheDocument();
    expect(screen.getByText('different identity')).toBeInTheDocument();
    expect(screen.getByText('Export identity')).toBeInTheDocument();
    expect(screen.getByText('Organizer Host')).toBeInTheDocument();

    // Same-ID revision with non-advancing updated_at
    const rollbackCandidate = {
      ...base,
      title: 'Build Night Revised',
      updated_at: '2026-10-14T10:00:00Z',
    };
    fireEvent.change(compareInput, {
      target: { value: JSON.stringify(rollbackCandidate, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Compare revisions' }));

    expect(screen.getByText('Content changed without advancing updated_at.')).toBeInTheDocument();
    expect(screen.getByText('did not advance')).toBeInTheDocument();
    expect(screen.getByText('title')).toBeInTheDocument();

    // Clearing the primary document resets Compare panel state.
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('tab', { name: 'Compare' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Event JSON'), {
      target: { value: JSON.stringify(base, null, 2) },
    });
    await user.click(screen.getByRole('button', { name: 'Validate' }));
    await user.click(screen.getByRole('tab', { name: 'Compare' }));
    expect(screen.getByLabelText('Candidate or next revision JSON')).toHaveValue('');
    expect(screen.queryByText('Content changed without advancing updated_at.')).not.toBeInTheDocument();
  });
});
