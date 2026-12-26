import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBuilder } from '../src/components/tools/builder/EventBuilder';
import { HANDOFF_STORAGE_KEY } from '../src/components/tools/builder/field-utils';
import { AUTOSAVE_STORAGE_KEY } from '../src/lib/draft-store';

const SAMPLE_EVENT = {
  openajang: '0.1',
  type: 'event',
  id: 'urn:uuid:7c9e6679-7425-40de-944b-e07fc1f90ae7',
  url: 'https://community.example.org/events/autumn-meetup/',
  title: 'Autumn Meetup',
  summary: 'Monthly community meetup for local builders.',
  status: 'scheduled',
  time_zone: 'Asia/Manila',
  starts_at: '2026-11-14T18:00:00+08:00',
  ends_at: '2026-11-14T20:00:00+08:00',
  location: {
    type: 'physical',
    physical: {
      status: 'confirmed',
      name: 'Civic Hall',
    },
  },
  organizer: {
    name: 'Local Builders Group',
  },
  updated_at: '2026-10-01T12:00:00.000Z',
};

const EXAMPLES = [
  { file: 'pycon-davao-2026.openajang.json', title: 'PyCon Davao 2026' },
];

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/builder/');
});

function stubWindowConfirm() {
  const previous = Object.getOwnPropertyDescriptor(window, 'confirm');
  const spy = vi.fn(() => {
    throw new Error('window.confirm must not be called');
  });
  Object.defineProperty(window, 'confirm', {
    value: spy,
    configurable: true,
    writable: true,
  });
  return {
    spy,
    restore() {
      if (previous) {
        Object.defineProperty(window, 'confirm', previous);
      } else {
        delete (window as unknown as Record<string, unknown>).confirm;
      }
    },
  };
}

describe('EventBuilder UI', () => {
  it('shows a calm required-details checklist on a fresh form and disables downloads', () => {
    render(<EventBuilder examples={EXAMPLES} />);

    const status = screen.getByText(/Fill in \d+ required details to download:/i);
    expect(status).toBeInTheDocument();
    expect(status.closest('[data-state]')).toHaveAttribute('data-state', 'checklist');

    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Download website files (ZIP)' })).toBeDisabled();

    // Registration section is open and visible by default (not hidden inside a closed <details>)
    expect(screen.getByLabelText(/Registration link/i)).toBeVisible();
  });

  it('enables downloads and updates Event Preview and JSON tabs once required fields are filled', async () => {
    const user = userEvent.setup();
    render(<EventBuilder examples={EXAMPLES} />);

    await user.type(screen.getByLabelText(/Event page URL/i), 'https://example.org/events/build-night/');
    await user.type(screen.getByLabelText(/Event title/i), 'Build Night');
    await user.type(screen.getByLabelText(/Organizer name/i), 'OpenAjang Community');
    await user.type(screen.getByLabelText(/^Start date/i), '2026-11-14');
    await user.type(screen.getByLabelText(/^Venue name/i), 'Community Hall');

    await waitFor(() => {
      expect(screen.getByText('Ready to download.')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Download website files (ZIP)' })).toBeEnabled();

    // Event preview tab (default) shows the event details
    const previewPanel = screen.getByRole('tabpanel', { name: 'Event preview' });
    expect(within(previewPanel).getByText('Build Night')).toBeInTheDocument();
    expect(within(previewPanel).getByText(/Community Hall/)).toBeInTheDocument();

    // Switch to JSON tab
    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    const jsonTextarea = screen.getByLabelText('Generated event JSON') as HTMLTextAreaElement;
    const parsed = JSON.parse(jsonTextarea.value);
    expect(parsed.title).toBe('Build Night');
    expect(parsed.organizer.name).toBe('OpenAjang Community');
    expect(parsed.location.physical.name).toBe('Community Hall');
  });

  it('switches publishing mode to zip-kit and derives page URL from site base URL', async () => {
    const user = userEvent.setup();
    render(<EventBuilder examples={EXAMPLES} />);

    const zipRadio = screen.getByRole('radio', { name: /I need a ready-made event webpage \(ZIP\)/i });
    await user.click(zipRadio);

    const baseInput = screen.getByLabelText(/Site base URL/i);
    await user.type(baseInput, 'https://group.github.io/site/');
    await user.type(screen.getByLabelText(/Event title/i), 'Spring Workshop');

    await waitFor(() => {
      const urlInput = screen.getByLabelText(/Event page URL/i) as HTMLInputElement;
      expect(urlInput.value).toMatch(/^https:\/\/group\.github\.io\/site\/events\/spring-workshop-/);
    });

    // Primary export button reflects zip-kit mode
    const zipBtn = screen.getByRole('button', { name: 'Download website files (ZIP)' });
    const jsonBtn = screen.getByRole('button', { name: 'Download JSON' });
    expect(zipBtn).not.toHaveClass('eb-btn-secondary');
    expect(jsonBtn).toHaveClass('eb-btn-secondary');
  });

  it('autosaves to localStorage, restores on remount, and confirms Start fresh inline without window.confirm', async () => {
    const confirmStub = stubWindowConfirm();
    const user = userEvent.setup();

    try {
      const first = render(<EventBuilder examples={EXAMPLES} />);
      await user.type(screen.getByLabelText(/Event title/i), 'Saved Meetup');
      first.unmount(); // flushes pending autosave immediately

      expect(window.localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBeTruthy();

      render(<EventBuilder examples={EXAMPLES} />);
      expect(screen.getByText('Restored your unsaved draft from this browser.')).toBeInTheDocument();
      expect(screen.getByLabelText(/Event title/i)).toHaveValue('Saved Meetup');

      // Click Start fresh -> inline confirmation appears (no window.confirm)
      await user.click(screen.getByRole('button', { name: 'Start fresh' }));
      expect(confirmStub.spy).not.toHaveBeenCalled();

      const dialog = screen.getByRole('alertdialog', { name: /Confirm starting fresh/i });
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.getByLabelText(/Event title/i)).toHaveValue('Saved Meetup');

      // Confirm Start fresh clears draft and resets fields
      await user.click(screen.getByRole('button', { name: 'Start fresh' }));
      const dialog2 = screen.getByRole('alertdialog', { name: /Confirm starting fresh/i });
      await user.click(within(dialog2).getByRole('button', { name: 'Confirm' }));

      expect(screen.getByLabelText(/Event title/i)).toHaveValue('');
      expect(window.localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
    } finally {
      confirmStub.restore();
    }
  });

  it('supports adding and removing tickets and co-organizers with an Undo banner', async () => {
    const confirmStub = stubWindowConfirm();
    const user = userEvent.setup();

    try {
      render(<EventBuilder examples={EXAMPLES} />);

      // Open Tickets panel and add a ticket
      await user.click(screen.getByText('Tickets', { selector: 'summary *' }));
      await user.click(screen.getByRole('button', { name: 'Add ticket' }));
      const ticketName = screen.getByLabelText(/Ticket name/i);
      await user.type(ticketName, 'General Admission');

      await user.click(screen.getByRole('button', { name: 'Remove ticket' }));
      expect(confirmStub.spy).not.toHaveBeenCalled();
      expect(screen.getByText('Removed ticket "General Admission".')).toBeInTheDocument();
      expect(screen.queryByLabelText(/Ticket name/i)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expect(screen.getByLabelText(/Ticket name/i)).toHaveValue('General Admission');

      // Open Co-organizers and test add/remove/undo
      await user.click(screen.getByText('Co-organizers', { selector: 'summary' }));
      await user.click(screen.getByRole('button', { name: 'Add co-organizer' }));
      const coOrgName = screen.getByLabelText(/^Name/i);
      await user.type(coOrgName, 'Partner Group');

      await user.click(screen.getByRole('button', { name: 'Remove co-organizer' }));
      expect(confirmStub.spy).not.toHaveBeenCalled();
      expect(screen.getByText('Removed co-organizer "Partner Group".')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expect(screen.getByLabelText(/^Name/i)).toHaveValue('Partner Group');
    } finally {
      confirmStub.restore();
    }
  });

  it('expands collapsed panels and focuses target input when clicking a validation error', async () => {
    const user = userEvent.setup();
    render(<EventBuilder examples={EXAMPLES} />);

    // Open Event image panel, enter invalid image URL to trigger error inside collapsed panel
    const imageSummary = screen.getByText('Event image', { selector: 'summary *' });
    const imageDetails = imageSummary.closest('details')!;
    await user.click(imageSummary);
    await user.type(screen.getByLabelText(/Image URL/i), 'not-a-url');
    // Collapse the panel again
    await user.click(imageSummary);
    expect(imageDetails.open).toBe(false);

    // Click the error link in the Output pane
    const errorLink = await screen.findByRole('link', { name: /Image URL:/i });
    await user.click(errorLink);

    expect(imageDetails.open).toBe(true);
    expect(screen.getByLabelText(/Image URL/i)).toHaveFocus();
  });

  it('imports event from sessionStorage handoff and clears the handoff key', async () => {
    window.sessionStorage.setItem(HANDOFF_STORAGE_KEY, JSON.stringify(SAMPLE_EVENT));

    render(<EventBuilder examples={EXAMPLES} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Event title/i)).toHaveValue('Autumn Meetup');
    });
    expect(window.sessionStorage.getItem(HANDOFF_STORAGE_KEY)).toBeNull();
    expect(screen.getByText('Loaded event from the validator. Review and edit it below.')).toBeInTheDocument();
    expect(screen.getByText('Ready to download.')).toBeInTheDocument();
  });
});
