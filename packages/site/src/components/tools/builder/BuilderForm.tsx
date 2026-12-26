import { useEffect, useMemo, useState } from 'react';
import {
  type BuilderState,
  type BuilderView,
  type DatePrefix,
  type LocationKind,
  type PublishingMode,
} from '../../../lib/builder-session';
import {
  fieldId,
  getTicketField,
  hasAnyValue,
  resolveErrorTarget,
} from './field-utils';
import { PlusIcon } from './icons';
import { TemporalPair } from './TemporalPair';

interface BuilderFormProps {
  state: BuilderState;
  view: BuilderView;
  detectedZone: string;
  touchedFields: Set<string>;
  showAllErrors: boolean;
  onFieldChange: (name: string, value: string) => void;
  onDateChange: (
    prefix: DatePrefix,
    patch: Partial<{ date: string; time: string; offset: string }>,
  ) => void;
  onPublishingModeChange: (mode: PublishingMode) => void;
  onPublisherBaseChange: (base: string) => void;
  onUseSuggestedUrl: () => void;
  onCustomFilenameChange: (value: string) => void;
  onCustomFilenameBlur: () => void;
  onResolvePendingFilename: (choice: 'keep' | 'normalize') => void;
  onIncludeSchemaChange: (include: boolean) => void;
  onClearLocation: (kind: LocationKind) => void;
  onAddCoOrganizer: () => void;
  onUpdateCoOrganizer: (index: number, path: string, value: string) => void;
  onRemoveCoOrganizer: (index: number) => void;
  onAddTicket: () => void;
  onUpdateTicket: (index: number, path: string, value: string) => void;
  onRemoveTicket: (index: number) => void;
  onAddHistory: (initialValue?: string) => void;
  onUpdateHistory: (
    index: number,
    patch: Partial<{ date: string; time: string; offset: string }>,
  ) => void;
  onRemoveHistory: (index: number) => void;
  onBlurField: (key: string) => void;
}

function DetailIndicator({ active }: { active: boolean }) {
  return <span className="eb-indicator">{active ? 'Added' : 'Optional'}</span>;
}

export function BuilderForm({
  state,
  view,
  detectedZone,
  touchedFields,
  showAllErrors,
  onFieldChange,
  onDateChange,
  onPublishingModeChange,
  onPublisherBaseChange,
  onUseSuggestedUrl,
  onCustomFilenameChange,
  onCustomFilenameBlur,
  onResolvePendingFilename,
  onIncludeSchemaChange,
  onClearLocation,
  onAddCoOrganizer,
  onUpdateCoOrganizer,
  onRemoveCoOrganizer,
  onAddTicket,
  onUpdateTicket,
  onRemoveTicket,
  onAddHistory,
  onUpdateHistory,
  onRemoveHistory,
  onBlurField,
}: BuilderFormProps) {
  const [timeZones, setTimeZones] = useState<string[]>([]);

  useEffect(() => {
    try {
      const intlAny = Intl as typeof Intl & {
        supportedValuesOf?: (key: string) => string[];
      };
      setTimeZones(intlAny.supportedValuesOf?.('timeZone') ?? []);
    } catch {
      setTimeZones([]);
    }
  }, []);

  const errorsByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const err of view.validation.errors) {
      const target = resolveErrorTarget(
        err.path,
        err.code,
        err.message,
        view.validation.dateErrors,
      );
      if (target.path && !map.has(target.path)) {
        map.set(target.path, err.message);
      }
    }
    return map;
  }, [view.validation.errors, view.validation.dateErrors]);

  const errorFor = (path: string): string | undefined => {
    if (!showAllErrors && !touchedFields.has(path)) return undefined;
    return errorsByPath.get(path);
  };

  const fieldDescribedBy = (path: string, hintId?: string): string | undefined => {
    const err = errorFor(path);
    const ids = [hintId, err ? `${fieldId(path)}-error` : undefined].filter(Boolean);
    return ids.length ? ids.join(' ') : undefined;
  };

  const locationType = state.values['location.type'] || 'physical';
  const showPhysical = locationType !== 'virtual';
  const showVirtual = locationType !== 'physical';

  const statusValue = state.values.status || 'scheduled';
  const statusHelp =
    statusValue === 'postponed'
      ? 'Keep the last scheduled start date until the new date is confirmed.'
      : statusValue === 'rescheduled'
        ? 'Enter the new start date above, then list the earlier start dates below.'
        : 'Pick the status that describes the event today.';

  const physicalStatus = state.values['location.physical.status'] || 'confirmed';
  const virtualStatus = state.values['location.virtual.status'] || 'confirmed';

  const hasMoreDetails = hasAnyValue(view.event, ['description', 'language', 'tags']);
  const hasOrganizerContact = hasAnyValue(view.event, [
    'organizer.url',
    'organizer.email',
    'organizer.phone',
  ]);
  const hasCoOrganizers = state.coOrganizers.length > 0;
  const hasPhysicalExtra = hasAnyValue(view.event, [
    'location.physical.address',
    'location.physical.instructions',
  ]);
  const hasVirtualExtra = hasAnyValue(view.event, [
    'location.virtual.platform',
    'location.virtual.instructions',
  ]);
  const hasRegExtra = hasAnyValue(view.event, [
    'registration.opens_at',
    'registration.closes_at',
    'registration.instructions',
  ]);
  const hasImage = hasAnyValue(view.event, ['image']);
  const hasTickets = state.tickets.length > 0;

  const urlErr = errorFor('url');
  const titleErr = errorFor('title');
  const organizerErr = errorFor('organizer.name');
  const zoneErr = errorFor('time_zone');
  const venueErr = errorFor('location.physical.name');
  const virtualUrlErr = errorFor('location.virtual.url');
  const regUrlErr = errorFor('registration.url');
  const imageUrlErr = errorFor('image.url');
  const imageAltErr = errorFor('image.alt');

  const baseTrimmed = state.publisherBase.trim();
  const baseFeedback =
    !baseTrimmed
      ? 'Optional. Leave blank if you only want the JSON file or will set the page URL yourself.'
      : !view.publisherBaseValid
        ? 'Enter an HTTPS URL ending in /, without credentials, query string, or fragment.'
        : view.derivedPageUrl
          ? 'Your event page URL updates automatically from the file name.'
          : 'Use a standard file name to generate a suggested page URL.';

  const urlInputBlock = (
    <div className="eb-field">
      <label className="eb-label" htmlFor={fieldId('url')}>
        Event page URL <span className="eb-req">(required)</span>
      </label>
      <input
        id={fieldId('url')}
        className="eb-input"
        name="url"
        type="url"
        required
        placeholder="https://example.org/events/build-night/"
        value={state.values.url ?? ''}
        aria-invalid={urlErr ? 'true' : undefined}
        aria-describedby={fieldDescribedBy('url', 'eb-url-help')}
        onChange={(e) => onFieldChange('url', e.target.value)}
        onBlur={() => onBlurField('url')}
      />
      {urlErr ? (
        <span id={`${fieldId('url')}-error`} className="eb-field-error">
          {urlErr}
        </span>
      ) : (
        <p id="eb-url-help" className="eb-hint">
          {state.publishingMode === 'zip-kit' && view.derivedPageUrl && state.autoPublisherUrl
            ? 'Filled automatically from your site base URL and file name. Edit it to override.'
            : 'Where people read about the event.'}
        </p>
      )}
      {state.publishingMode === 'zip-kit' && view.derivedPageUrl && !state.autoPublisherUrl ? (
        <div className="eb-zone-row">
          <button
            type="button"
            className="eb-btn eb-btn-secondary eb-btn-sm"
            onClick={onUseSuggestedUrl}
          >
            Use suggested page URL
          </button>
        </div>
      ) : null}
    </div>
  );

  const zoneDateNote = (prefix: DatePrefix): string | undefined => {
    const raw = view.validation.dateHelp[
      prefix === 'start'
        ? 'starts_at'
        : prefix === 'end'
          ? 'ends_at'
          : prefix === 'registration-opens'
            ? 'registration.opens_at'
            : 'registration.closes_at'
    ];
    return raw || undefined;
  };

  return (
    <form
      id="builder-form"
      className="eb-form"
      noValidate
      onSubmit={(e) => e.preventDefault()}
    >
      {/* 1. Publishing mode chooser */}
      <fieldset className="eb-fieldset">
        <legend>How will you publish this event?</legend>
        <div className="eb-mode-group" role="radiogroup" aria-label="Publishing mode">
          <label
            className="eb-mode-option"
            data-selected={state.publishingMode === 'existing-page'}
          >
            <input
              type="radio"
              name="publishing_mode_choice"
              checked={state.publishingMode === 'existing-page'}
              onChange={() => onPublishingModeChange('existing-page')}
            />
            <span>
              <span className="eb-mode-title">I already have an event webpage</span>
              <span className="eb-mode-desc">
                Download the JSON file and link it from your page.
              </span>
            </span>
          </label>
          <label
            className="eb-mode-option"
            data-selected={state.publishingMode === 'zip-kit'}
          >
            <input
              type="radio"
              name="publishing_mode_choice"
              checked={state.publishingMode === 'zip-kit'}
              onChange={() => onPublishingModeChange('zip-kit')}
            />
            <span>
              <span className="eb-mode-title">I need a ready-made event webpage (ZIP)</span>
              <span className="eb-mode-desc">
                Download an HTML page, JSON file, and setup notes together.
              </span>
            </span>
          </label>
        </div>

        {state.publishingMode === 'zip-kit' ? (
          <>
            <div className="eb-field">
              <label className="eb-label" htmlFor="publisher-base">
                Site base URL (HTTPS, ending in /)
              </label>
              <input
                id="publisher-base"
                className="eb-input"
                type="url"
                placeholder="https://yourgroup.github.io/events/"
                value={state.publisherBase}
                aria-invalid={baseTrimmed && !view.publisherBaseValid ? 'true' : undefined}
                aria-describedby="publisher-base-help"
                onChange={(e) => onPublisherBaseChange(e.target.value)}
              />
              <p id="publisher-base-help" className="eb-hint">
                {baseFeedback}
              </p>
            </div>
            {view.derivedPageUrl ? (
              <dl className="eb-derived-preview" aria-label="Derived publishing paths">
                <div>
                  <dt>Suggested page URL</dt>
                  <dd>{view.derivedPageUrl}</dd>
                </div>
                <div>
                  <dt>JSON file name</dt>
                  <dd>{view.filename}</dd>
                </div>
              </dl>
            ) : null}
          </>
        ) : null}

        {urlInputBlock}
      </fieldset>

      {/* 2. Event details */}
      <fieldset className="eb-fieldset">
        <legend>Event details</legend>
        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('title')}>
            Event title <span className="eb-req">(required)</span>
          </label>
          <input
            id={fieldId('title')}
            className="eb-input"
            name="title"
            required
            value={state.values.title ?? ''}
            aria-invalid={titleErr ? 'true' : undefined}
            aria-describedby={fieldDescribedBy('title', 'eb-title-help')}
            onChange={(e) => onFieldChange('title', e.target.value)}
            onBlur={() => onBlurField('title')}
          />
          {titleErr ? (
            <span id={`${fieldId('title')}-error`} className="eb-field-error">
              {titleErr}
            </span>
          ) : (
            <p id="eb-title-help" className="eb-hint">
              Aim for around 100 characters so it reads well on phones and cards.
            </p>
          )}
        </div>

        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('summary')}>
            Short summary <span className="eb-req">(optional)</span>
          </label>
          <textarea
            id={fieldId('summary')}
            className="eb-textarea"
            name="summary"
            rows={2}
            value={state.values.summary ?? ''}
            aria-describedby="eb-summary-help"
            onChange={(e) => onFieldChange('summary', e.target.value)}
            onBlur={() => onBlurField('summary')}
          />
          <p id="eb-summary-help" className="eb-hint">
            One or two sentences describing the event. Aim for around 240 characters.
          </p>
        </div>

        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('organizer.name')}>
            Organizer name <span className="eb-req">(required)</span>
          </label>
          <input
            id={fieldId('organizer.name')}
            className="eb-input"
            name="organizer.name"
            required
            value={state.values['organizer.name'] ?? ''}
            aria-invalid={organizerErr ? 'true' : undefined}
            aria-describedby={fieldDescribedBy('organizer.name')}
            onChange={(e) => onFieldChange('organizer.name', e.target.value)}
            onBlur={() => onBlurField('organizer.name')}
          />
          {organizerErr ? (
            <span id={`${fieldId('organizer.name')}-error`} className="eb-field-error">
              {organizerErr}
            </span>
          ) : null}
        </div>

        <details className="eb-group">
          <summary>
            More event details <DetailIndicator active={hasMoreDetails} />
          </summary>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('description')}>
              Full description
            </label>
            <textarea
              id={fieldId('description')}
              className="eb-textarea"
              name="description"
              rows={4}
              value={state.values.description ?? ''}
              aria-describedby="eb-description-help"
              onChange={(e) => onFieldChange('description', e.target.value)}
              onBlur={() => onBlurField('description')}
            />
            <p id="eb-description-help" className="eb-hint">
              Plain text only. Separate paragraphs with a blank line.
            </p>
          </div>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('language')}>
              Event language
            </label>
            <input
              id={fieldId('language')}
              className="eb-input"
              name="language"
              placeholder="e.g. en or fil"
              value={state.values.language ?? ''}
              onChange={(e) => onFieldChange('language', e.target.value)}
              onBlur={() => onBlurField('language')}
            />
          </div>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('tags')}>
              Tags (one per line)
            </label>
            <textarea
              id={fieldId('tags')}
              className="eb-textarea"
              name="tags"
              rows={2}
              value={state.values.tags ?? ''}
              onChange={(e) => onFieldChange('tags', e.target.value)}
              onBlur={() => onBlurField('tags')}
            />
          </div>
        </details>

        <details className="eb-group">
          <summary>
            Organizer contact details <DetailIndicator active={hasOrganizerContact} />
          </summary>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('organizer.url')}>
              Organizer URL
            </label>
            <input
              id={fieldId('organizer.url')}
              className="eb-input"
              name="organizer.url"
              type="url"
              value={state.values['organizer.url'] ?? ''}
              aria-invalid={errorFor('organizer.url') ? 'true' : undefined}
              aria-describedby={fieldDescribedBy('organizer.url')}
              onChange={(e) => onFieldChange('organizer.url', e.target.value)}
              onBlur={() => onBlurField('organizer.url')}
            />
            {errorFor('organizer.url') ? (
              <span id={`${fieldId('organizer.url')}-error`} className="eb-field-error">
                {errorFor('organizer.url')}
              </span>
            ) : null}
          </div>
          <div className="eb-row">
            <div className="eb-field">
              <label className="eb-label" htmlFor={fieldId('organizer.email')}>
                Organizer email
              </label>
              <input
                id={fieldId('organizer.email')}
                className="eb-input"
                name="organizer.email"
                type="email"
                value={state.values['organizer.email'] ?? ''}
                onChange={(e) => onFieldChange('organizer.email', e.target.value)}
                onBlur={() => onBlurField('organizer.email')}
              />
            </div>
            <div className="eb-field">
              <label className="eb-label" htmlFor={fieldId('organizer.phone')}>
                Organizer phone
              </label>
              <input
                id={fieldId('organizer.phone')}
                className="eb-input"
                name="organizer.phone"
                type="tel"
                value={state.values['organizer.phone'] ?? ''}
                onChange={(e) => onFieldChange('organizer.phone', e.target.value)}
                onBlur={() => onBlurField('organizer.phone')}
              />
            </div>
          </div>
        </details>

        <details className="eb-group">
          <summary>
            Co-organizers <DetailIndicator active={hasCoOrganizers} />
          </summary>
          <p className="eb-hint">
            Keep the primary host above and add any co-hosts here.
          </p>
          {state.coOrganizers.map((party, index) => {
            const nameErr = errorFor(`co_organizers.${index}.name`);
            return (
              <fieldset className="eb-item-card" key={`co-org-${index}`}>
                <legend>Co-organizer {index + 1}</legend>
                <div className="eb-field">
                  <label className="eb-label" htmlFor={`co-organizer-${index}-name`}>
                    Name <span className="eb-req">(required)</span>
                  </label>
                  <input
                    id={`co-organizer-${index}-name`}
                    className="eb-input"
                    type="text"
                    required
                    value={String(party.name ?? '')}
                    aria-invalid={nameErr ? 'true' : undefined}
                    aria-describedby={nameErr ? `co-organizer-${index}-name-error` : undefined}
                    onChange={(e) => onUpdateCoOrganizer(index, 'name', e.target.value)}
                    onBlur={() => onBlurField(`co_organizers.${index}.name`)}
                  />
                  {nameErr ? (
                    <span id={`co-organizer-${index}-name-error`} className="eb-field-error">
                      {nameErr}
                    </span>
                  ) : null}
                </div>
                <div className="eb-field">
                  <label className="eb-label" htmlFor={`co-organizer-${index}-url`}>
                    URL
                  </label>
                  <input
                    id={`co-organizer-${index}-url`}
                    className="eb-input"
                    type="url"
                    value={String(party.url ?? '')}
                    onChange={(e) => onUpdateCoOrganizer(index, 'url', e.target.value)}
                    onBlur={() => onBlurField(`co_organizers.${index}.url`)}
                  />
                </div>
                <div className="eb-row">
                  <div className="eb-field">
                    <label className="eb-label" htmlFor={`co-organizer-${index}-email`}>
                      Email
                    </label>
                    <input
                      id={`co-organizer-${index}-email`}
                      className="eb-input"
                      type="email"
                      value={String(party.email ?? '')}
                      onChange={(e) => onUpdateCoOrganizer(index, 'email', e.target.value)}
                      onBlur={() => onBlurField(`co_organizers.${index}.email`)}
                    />
                  </div>
                  <div className="eb-field">
                    <label className="eb-label" htmlFor={`co-organizer-${index}-phone`}>
                      Phone
                    </label>
                    <input
                      id={`co-organizer-${index}-phone`}
                      className="eb-input"
                      type="tel"
                      value={String(party.phone ?? '')}
                      onChange={(e) => onUpdateCoOrganizer(index, 'phone', e.target.value)}
                      onBlur={() => onBlurField(`co_organizers.${index}.phone`)}
                    />
                  </div>
                </div>
                <div className="eb-item-actions">
                  <button
                    type="button"
                    className="eb-btn eb-btn-secondary eb-btn-sm"
                    onClick={() => onRemoveCoOrganizer(index)}
                  >
                    Remove co-organizer
                  </button>
                </div>
              </fieldset>
            );
          })}
          <div className="eb-item-actions">
            <button
              type="button"
              id="add-co-organizer"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={onAddCoOrganizer}
            >
              <PlusIcon size={15} />
              Add co-organizer
            </button>
          </div>
        </details>
      </fieldset>

      {/* 3. Dates and time (with integrated Time zone) */}
      <fieldset className="eb-fieldset">
        <legend>Dates and time</legend>
        <p className="eb-hint eb-hint-top">
          Leave the time blank if it is not known yet. Give both start and end a time, or neither.
        </p>

        <TemporalPair
          idPrefix="start"
          hiddenName="starts_at"
          hiddenValue={state.values.starts_at ?? ''}
          dateLabel="Start date"
          timeLabel="Start time"
          requiredDate
          value={state.dates.start}
          helpText={zoneDateNote('start')}
          error={view.validation.dateErrors.starts_at}
          showError={showAllErrors || touchedFields.has('starts_at') || touchedFields.has('start-date') || touchedFields.has('start-time')}
          offsetChoices={view.validation.offsetChoices.starts_at ?? []}
          onChange={(patch) => onDateChange('start', patch)}
          onBlur={(controlId) => {
            onBlurField('starts_at');
            onBlurField(controlId);
          }}
        />

        <TemporalPair
          idPrefix="end"
          hiddenName="ends_at"
          hiddenValue={state.values.ends_at ?? ''}
          dateLabel="End date"
          timeLabel="End time"
          value={state.dates.end}
          helpText={zoneDateNote('end')}
          error={view.validation.dateErrors.ends_at}
          showError={showAllErrors || touchedFields.has('ends_at') || touchedFields.has('end-date') || touchedFields.has('end-time')}
          offsetChoices={view.validation.offsetChoices.ends_at ?? []}
          onChange={(patch) => onDateChange('end', patch)}
          onBlur={(controlId) => {
            onBlurField('ends_at');
            onBlurField(controlId);
          }}
        />

        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('time_zone')}>
            Time zone
          </label>
          <input
            id={fieldId('time_zone')}
            className="eb-input"
            name="time_zone"
            list="eb-time-zones"
            autoComplete="off"
            placeholder="e.g. Asia/Manila"
            value={state.values.time_zone ?? ''}
            aria-invalid={zoneErr ? 'true' : undefined}
            aria-describedby={fieldDescribedBy('time_zone', 'eb-zone-help')}
            onChange={(e) => onFieldChange('time_zone', e.target.value)}
            onBlur={() => onBlurField('time_zone')}
          />
          <datalist id="eb-time-zones">
            {timeZones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
          {zoneErr ? (
            <span id={`${fieldId('time_zone')}-error`} className="eb-field-error">
              {zoneErr}
            </span>
          ) : (
            <p id="eb-zone-help" className="eb-hint">
              Applies to event times, registration times, and earlier starts.
            </p>
          )}
          {detectedZone && state.values.time_zone !== detectedZone ? (
            <div className="eb-zone-row">
              <button
                type="button"
                className="eb-btn eb-btn-secondary eb-btn-sm"
                onClick={() => onFieldChange('time_zone', detectedZone)}
              >
                Use {detectedZone}
              </button>
              <span className="eb-hint">Detected from your browser.</span>
            </div>
          ) : null}
        </div>
      </fieldset>

      {/* 4. Location */}
      <fieldset className="eb-fieldset">
        <legend>Location</legend>
        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('location.type')}>
            How people attend
          </label>
          <select
            id={fieldId('location.type')}
            className="eb-select"
            name="location.type"
            value={locationType}
            onChange={(e) => onFieldChange('location.type', e.target.value)}
            onBlur={() => onBlurField('location.type')}
          >
            <option value="physical">In person</option>
            <option value="virtual">Online</option>
            <option value="hybrid">Hybrid</option>
          </select>
        </div>

        {showPhysical ? (
          <div id="physical-fields">
            <div className="eb-row" style={{ marginTop: '0.85rem' }}>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.physical.status')}>
                  Venue status
                </label>
                <select
                  id={fieldId('location.physical.status')}
                  className="eb-select"
                  name="location.physical.status"
                  value={physicalStatus}
                  onChange={(e) => onFieldChange('location.physical.status', e.target.value)}
                  onBlur={() => onBlurField('location.physical.status')}
                >
                  <option value="confirmed">Confirmed</option>
                  <option value="tentative">Tentative</option>
                  <option value="to_be_announced">To be announced</option>
                </select>
              </div>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.physical.name')}>
                  Venue name
                  {physicalStatus !== 'to_be_announced' ? (
                    <span className="eb-req"> (required)</span>
                  ) : null}
                </label>
                <input
                  id={fieldId('location.physical.name')}
                  className="eb-input"
                  name="location.physical.name"
                  value={state.values['location.physical.name'] ?? ''}
                  aria-invalid={venueErr ? 'true' : undefined}
                  aria-describedby={fieldDescribedBy('location.physical.name')}
                  onChange={(e) => onFieldChange('location.physical.name', e.target.value)}
                  onBlur={() => onBlurField('location.physical.name')}
                />
                {venueErr ? (
                  <span id={`${fieldId('location.physical.name')}-error`} className="eb-field-error">
                    {venueErr}
                  </span>
                ) : null}
              </div>
            </div>

            <details className="eb-group">
              <summary>
                Venue address and instructions <DetailIndicator active={hasPhysicalExtra} />
              </summary>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.physical.address.street')}>
                  Street address
                </label>
                <input
                  id={fieldId('location.physical.address.street')}
                  className="eb-input"
                  name="location.physical.address.street"
                  value={state.values['location.physical.address.street'] ?? ''}
                  onChange={(e) => onFieldChange('location.physical.address.street', e.target.value)}
                />
              </div>
              <div className="eb-row">
                <div className="eb-field">
                  <label className="eb-label" htmlFor={fieldId('location.physical.address.locality')}>
                    City or locality
                  </label>
                  <input
                    id={fieldId('location.physical.address.locality')}
                    className="eb-input"
                    name="location.physical.address.locality"
                    value={state.values['location.physical.address.locality'] ?? ''}
                    onChange={(e) =>
                      onFieldChange('location.physical.address.locality', e.target.value)
                    }
                  />
                </div>
                <div className="eb-field">
                  <label className="eb-label" htmlFor={fieldId('location.physical.address.region')}>
                    Region or state
                  </label>
                  <input
                    id={fieldId('location.physical.address.region')}
                    className="eb-input"
                    name="location.physical.address.region"
                    value={state.values['location.physical.address.region'] ?? ''}
                    onChange={(e) =>
                      onFieldChange('location.physical.address.region', e.target.value)
                    }
                  />
                </div>
              </div>
              <div className="eb-row">
                <div className="eb-field">
                  <label
                    className="eb-label"
                    htmlFor={fieldId('location.physical.address.postal_code')}
                  >
                    Postal code
                  </label>
                  <input
                    id={fieldId('location.physical.address.postal_code')}
                    className="eb-input"
                    name="location.physical.address.postal_code"
                    value={state.values['location.physical.address.postal_code'] ?? ''}
                    onChange={(e) =>
                      onFieldChange('location.physical.address.postal_code', e.target.value)
                    }
                  />
                </div>
                <div className="eb-field">
                  <label className="eb-label" htmlFor={fieldId('location.physical.address.country')}>
                    Country code (2 letters)
                  </label>
                  <input
                    id={fieldId('location.physical.address.country')}
                    className="eb-input"
                    name="location.physical.address.country"
                    placeholder="e.g. PH"
                    maxLength={2}
                    value={state.values['location.physical.address.country'] ?? ''}
                    onChange={(e) =>
                      onFieldChange('location.physical.address.country', e.target.value)
                    }
                  />
                </div>
              </div>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.physical.instructions')}>
                  Venue instructions
                </label>
                <textarea
                  id={fieldId('location.physical.instructions')}
                  className="eb-textarea"
                  name="location.physical.instructions"
                  rows={2}
                  value={state.values['location.physical.instructions'] ?? ''}
                  onChange={(e) =>
                    onFieldChange('location.physical.instructions', e.target.value)
                  }
                />
              </div>
            </details>
          </div>
        ) : null}

        {showVirtual ? (
          <div id="virtual-fields">
            <div className="eb-row" style={{ marginTop: '0.85rem' }}>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.virtual.status')}>
                  Online event status
                </label>
                <select
                  id={fieldId('location.virtual.status')}
                  className="eb-select"
                  name="location.virtual.status"
                  value={virtualStatus}
                  onChange={(e) => onFieldChange('location.virtual.status', e.target.value)}
                  onBlur={() => onBlurField('location.virtual.status')}
                >
                  <option value="confirmed">Confirmed</option>
                  <option value="tentative">Tentative</option>
                  <option value="to_be_announced">To be announced</option>
                </select>
              </div>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.virtual.url')}>
                  Online event link
                </label>
                <input
                  id={fieldId('location.virtual.url')}
                  className="eb-input"
                  name="location.virtual.url"
                  type="url"
                  placeholder="https://meet.example.org/room"
                  value={state.values['location.virtual.url'] ?? ''}
                  aria-invalid={virtualUrlErr ? 'true' : undefined}
                  aria-describedby={fieldDescribedBy('location.virtual.url')}
                  onChange={(e) => onFieldChange('location.virtual.url', e.target.value)}
                  onBlur={() => onBlurField('location.virtual.url')}
                />
                {virtualUrlErr ? (
                  <span id={`${fieldId('location.virtual.url')}-error`} className="eb-field-error">
                    {virtualUrlErr}
                  </span>
                ) : null}
              </div>
            </div>

            <details className="eb-group">
              <summary>
                Online platform and joining instructions{' '}
                <DetailIndicator active={hasVirtualExtra} />
              </summary>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.virtual.platform')}>
                  Platform (e.g. Zoom, Google Meet)
                </label>
                <input
                  id={fieldId('location.virtual.platform')}
                  className="eb-input"
                  name="location.virtual.platform"
                  value={state.values['location.virtual.platform'] ?? ''}
                  onChange={(e) => onFieldChange('location.virtual.platform', e.target.value)}
                />
              </div>
              <div className="eb-field">
                <label className="eb-label" htmlFor={fieldId('location.virtual.instructions')}>
                  Joining instructions
                </label>
                <textarea
                  id={fieldId('location.virtual.instructions')}
                  className="eb-textarea"
                  name="location.virtual.instructions"
                  rows={2}
                  value={state.values['location.virtual.instructions'] ?? ''}
                  onChange={(e) => onFieldChange('location.virtual.instructions', e.target.value)}
                />
              </div>
            </details>
          </div>
        ) : null}

        <div className="eb-item-actions">
          <button
            type="button"
            id="clear-physical"
            className="eb-btn eb-btn-secondary eb-btn-sm"
            onClick={() => onClearLocation('physical')}
          >
            Remove venue details
          </button>
          <button
            type="button"
            id="clear-virtual"
            className="eb-btn eb-btn-secondary eb-btn-sm"
            onClick={() => onClearLocation('virtual')}
          >
            Remove online details
          </button>
        </div>
      </fieldset>

      {/* 5. Registration (OPEN / VISIBLE BY DEFAULT) */}
      <fieldset className="eb-fieldset">
        <legend>Registration</legend>
        <p className="eb-hint eb-hint-top">
          Keep sign-ups on Google Forms, Luma, Eventbrite, or your own page. Leave blank if you do
          not need to share registration details.
        </p>

        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('registration.url')}>
            Registration link
          </label>
          <input
            id={fieldId('registration.url')}
            className="eb-input"
            name="registration.url"
            type="url"
            placeholder="https://forms.gle/..."
            value={state.values['registration.url'] ?? ''}
            aria-invalid={regUrlErr ? 'true' : undefined}
            aria-describedby={fieldDescribedBy('registration.url')}
            onChange={(e) => onFieldChange('registration.url', e.target.value)}
            onBlur={() => onBlurField('registration.url')}
          />
          {regUrlErr ? (
            <span id={`${fieldId('registration.url')}-error`} className="eb-field-error">
              {regUrlErr}
            </span>
          ) : null}
        </div>

        <div className="eb-row" style={{ marginTop: '0.85rem' }}>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('registration.required')}>
              Do attendees need to register?
            </label>
            <select
              id={fieldId('registration.required')}
              className="eb-select"
              name="registration.required"
              value={state.values['registration.required'] ?? ''}
              onChange={(e) => onFieldChange('registration.required', e.target.value)}
              onBlur={() => onBlurField('registration.required')}
            >
              <option value="">Not specified</option>
              <option value="true">Required</option>
              <option value="false">Not required</option>
            </select>
          </div>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('registration.status')}>
              Registration status
            </label>
            <select
              id={fieldId('registration.status')}
              className="eb-select"
              name="registration.status"
              value={state.values['registration.status'] ?? ''}
              onChange={(e) => onFieldChange('registration.status', e.target.value)}
              onBlur={() => onBlurField('registration.status')}
            >
              <option value="">Not specified</option>
              <option value="not_yet_open">Not yet open</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
              <option value="waitlist">Waitlist</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>
        </div>

        <details className="eb-group">
          <summary>
            Registration opening/closing times &amp; instructions{' '}
            <DetailIndicator active={hasRegExtra} />
          </summary>
          <p className="eb-hint">
            Opening and closing times are optional. Each needs both a date and a time, in the event
            time zone.
          </p>
          <TemporalPair
            idPrefix="registration-opens"
            hiddenName="registration.opens_at"
            hiddenValue={state.values['registration.opens_at'] ?? ''}
            dateLabel="Registration opens date"
            timeLabel="Registration opens time"
            requiredTime={Boolean(state.dates['registration-opens'].date)}
            value={state.dates['registration-opens']}
            helpText={zoneDateNote('registration-opens')}
            error={view.validation.dateErrors['registration.opens_at']}
            showError={
              showAllErrors ||
              touchedFields.has('registration.opens_at') ||
              touchedFields.has('registration-opens-date') ||
              touchedFields.has('registration-opens-time')
            }
            offsetChoices={view.validation.offsetChoices['registration.opens_at'] ?? []}
            onChange={(patch) => onDateChange('registration-opens', patch)}
            onBlur={(controlId) => {
              onBlurField('registration.opens_at');
              onBlurField(controlId);
            }}
          />
          <TemporalPair
            idPrefix="registration-closes"
            hiddenName="registration.closes_at"
            hiddenValue={state.values['registration.closes_at'] ?? ''}
            dateLabel="Registration closes date"
            timeLabel="Registration closes time"
            requiredTime={Boolean(state.dates['registration-closes'].date)}
            value={state.dates['registration-closes']}
            helpText={zoneDateNote('registration-closes')}
            error={view.validation.dateErrors['registration.closes_at']}
            showError={
              showAllErrors ||
              touchedFields.has('registration.closes_at') ||
              touchedFields.has('registration-closes-date') ||
              touchedFields.has('registration-closes-time')
            }
            offsetChoices={view.validation.offsetChoices['registration.closes_at'] ?? []}
            onChange={(patch) => onDateChange('registration-closes', patch)}
            onBlur={(controlId) => {
              onBlurField('registration.closes_at');
              onBlurField(controlId);
            }}
          />
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('registration.instructions')}>
              Registration instructions
            </label>
            <textarea
              id={fieldId('registration.instructions')}
              className="eb-textarea"
              name="registration.instructions"
              rows={2}
              value={state.values['registration.instructions'] ?? ''}
              onChange={(e) => onFieldChange('registration.instructions', e.target.value)}
            />
          </div>
        </details>
      </fieldset>

      {/* 6. Event status */}
      <fieldset className="eb-fieldset">
        <legend>Event status</legend>
        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('status')}>
            Status
          </label>
          <select
            id={fieldId('status')}
            className="eb-select"
            name="status"
            value={statusValue}
            aria-describedby="eb-status-help"
            onChange={(e) => onFieldChange('status', e.target.value)}
            onBlur={() => onBlurField('status')}
          >
            <option value="scheduled">Scheduled</option>
            <option value="postponed">Postponed</option>
            <option value="rescheduled">Rescheduled</option>
            <option value="cancelled">Cancelled</option>
            <option value="completed">Completed</option>
          </select>
          <p id="eb-status-help" className="eb-hint">
            {statusHelp}
          </p>
        </div>

        <div className="eb-field">
          <label className="eb-label" htmlFor={fieldId('status_note')}>
            Note for attendees <span className="eb-req">(optional)</span>
          </label>
          <input
            id={fieldId('status_note')}
            className="eb-input"
            name="status_note"
            value={state.values.status_note ?? ''}
            onChange={(e) => onFieldChange('status_note', e.target.value)}
            onBlur={() => onBlurField('status_note')}
          />
        </div>

        <textarea
          name="previous_starts_at"
          hidden
          readOnly
          value={state.values.previous_starts_at ?? ''}
        />

        {statusValue === 'rescheduled' || state.history.length > 0 ? (
          <div className="eb-field">
            <p className="eb-label">
              Earlier start dates{' '}
              {statusValue === 'rescheduled' ? (
                <span className="eb-req">(required for rescheduled events)</span>
              ) : null}
            </p>
            <p className="eb-hint">
              List earlier start dates from oldest to newest. A date alone is enough if the time was
              unknown.
            </p>
            {state.history.map((item, index) => {
              const path = `previous_starts_at.${index}`;
              return (
                <fieldset className="eb-item-card" key={`history-${index}`}>
                  <legend>Earlier start {index + 1}</legend>
                  <TemporalPair
                    idPrefix={`history-${index}`}
                    dateLabel="Date"
                    timeLabel="Time"
                    value={item}
                    helpText={view.validation.dateHelp[path] || undefined}
                    error={view.validation.dateErrors[path]}
                    showError={
                      showAllErrors ||
                      touchedFields.has(path) ||
                      touchedFields.has(`history-${index}-date`) ||
                      touchedFields.has(`history-${index}-time`)
                    }
                    offsetChoices={view.validation.offsetChoices[path] ?? []}
                    onChange={(patch) => onUpdateHistory(index, patch)}
                    onBlur={(controlId) => {
                      onBlurField(path);
                      onBlurField(controlId);
                    }}
                  />
                  <div className="eb-item-actions">
                    <button
                      type="button"
                      className="eb-btn eb-btn-secondary eb-btn-sm"
                      onClick={() => onRemoveHistory(index)}
                    >
                      Remove earlier start
                    </button>
                  </div>
                </fieldset>
              );
            })}
            <div className="eb-item-actions">
              <button
                type="button"
                id="add-history"
                className="eb-btn eb-btn-secondary eb-btn-sm"
                onClick={() => onAddHistory('')}
              >
                <PlusIcon size={15} />
                Add earlier start
              </button>
              {view.canAddImportedStartToHistory ? (
                <button
                  type="button"
                  id="add-previous"
                  className="eb-btn eb-btn-secondary eb-btn-sm"
                  onClick={() => onAddHistory(String(state.original.starts_at ?? ''))}
                >
                  Add imported start date
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </fieldset>

      {/* 7. Collapsible optional panels */}
      <details className="eb-panel">
        <summary>
          <span className="eb-panel-summary-title">
            Event image <DetailIndicator active={hasImage} />
          </span>
        </summary>
        <div className="eb-panel-body">
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('image.url')}>
              Image URL
            </label>
            <input
              id={fieldId('image.url')}
              className="eb-input"
              name="image.url"
              type="url"
              placeholder="https://example.org/poster.jpg"
              value={state.values['image.url'] ?? ''}
              aria-invalid={imageUrlErr ? 'true' : undefined}
              aria-describedby={fieldDescribedBy('image.url')}
              onChange={(e) => onFieldChange('image.url', e.target.value)}
              onBlur={() => onBlurField('image.url')}
            />
            {imageUrlErr ? (
              <span id={`${fieldId('image.url')}-error`} className="eb-field-error">
                {imageUrlErr}
              </span>
            ) : null}
          </div>
          <div className="eb-field">
            <label className="eb-label" htmlFor={fieldId('image.alt')}>
              Image description (alt text)
            </label>
            <input
              id={fieldId('image.alt')}
              className="eb-input"
              name="image.alt"
              value={state.values['image.alt'] ?? ''}
              aria-invalid={imageAltErr ? 'true' : undefined}
              aria-describedby={fieldDescribedBy('image.alt', 'eb-alt-help')}
              onChange={(e) => onFieldChange('image.alt', e.target.value)}
              onBlur={() => onBlurField('image.alt')}
            />
            {imageAltErr ? (
              <span id={`${fieldId('image.alt')}-error`} className="eb-field-error">
                {imageAltErr}
              </span>
            ) : (
              <p id="eb-alt-help" className="eb-hint">
                Describe the image for someone who cannot see it.
              </p>
            )}
          </div>
        </div>
      </details>

      <details className="eb-panel">
        <summary>
          <span className="eb-panel-summary-title">
            Tickets <DetailIndicator active={hasTickets} />
          </span>
        </summary>
        <div className="eb-panel-body">
          <p className="eb-hint eb-hint-top">
            Price and availability are optional. A price needs both an amount and a 3-letter
            currency code.
          </p>
          {state.tickets.map((ticket, index) => {
            const nameErr = errorFor(`tickets.${index}.name`);
            const priceErr = errorFor(`tickets.${index}.price.amount`);
            const currencyErr = errorFor(`tickets.${index}.price.currency`);
            return (
              <fieldset className="eb-item-card" key={`ticket-${String(ticket.id ?? index)}`}>
                <legend>Ticket {index + 1}</legend>
                <div className="eb-field">
                  <label className="eb-label" htmlFor={`ticket-${index}-name`}>
                    Ticket name <span className="eb-req">(required)</span>
                  </label>
                  <input
                    id={`ticket-${index}-name`}
                    className="eb-input"
                    type="text"
                    required
                    value={getTicketField(ticket, 'name')}
                    aria-invalid={nameErr ? 'true' : undefined}
                    aria-describedby={nameErr ? `ticket-${index}-name-error` : undefined}
                    onChange={(e) => onUpdateTicket(index, 'name', e.target.value)}
                    onBlur={() => onBlurField(`tickets.${index}.name`)}
                  />
                  {nameErr ? (
                    <span id={`ticket-${index}-name-error`} className="eb-field-error">
                      {nameErr}
                    </span>
                  ) : null}
                </div>
                <div className="eb-row" style={{ marginTop: '0.85rem' }}>
                  <div className="eb-field">
                    <label className="eb-label" htmlFor={`ticket-${index}-price-amount`}>
                      Price amount
                    </label>
                    <input
                      id={`ticket-${index}-price-amount`}
                      className="eb-input"
                      type="text"
                      inputMode="decimal"
                      placeholder="e.g. 25.00"
                      value={getTicketField(ticket, 'price.amount')}
                      aria-invalid={priceErr ? 'true' : undefined}
                      aria-describedby={priceErr ? `ticket-${index}-price-amount-error` : undefined}
                      onChange={(e) => onUpdateTicket(index, 'price.amount', e.target.value)}
                      onBlur={() => onBlurField(`tickets.${index}.price.amount`)}
                    />
                    {priceErr ? (
                      <span id={`ticket-${index}-price-amount-error`} className="eb-field-error">
                        {priceErr}
                      </span>
                    ) : null}
                  </div>
                  <div className="eb-field">
                    <label className="eb-label" htmlFor={`ticket-${index}-price-currency`}>
                      Currency
                    </label>
                    <input
                      id={`ticket-${index}-price-currency`}
                      className="eb-input"
                      type="text"
                      maxLength={3}
                      placeholder="e.g. USD"
                      value={getTicketField(ticket, 'price.currency')}
                      aria-invalid={currencyErr ? 'true' : undefined}
                      aria-describedby={currencyErr ? `ticket-${index}-price-currency-error` : undefined}
                      onChange={(e) => onUpdateTicket(index, 'price.currency', e.target.value)}
                      onBlur={() => onBlurField(`tickets.${index}.price.currency`)}
                    />
                    {currencyErr ? (
                      <span id={`ticket-${index}-price-currency-error`} className="eb-field-error">
                        {currencyErr}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="eb-row" style={{ marginTop: '0.85rem' }}>
                  <div className="eb-field">
                    <label className="eb-label" htmlFor={`ticket-${index}-availability`}>
                      Availability
                    </label>
                    <select
                      id={`ticket-${index}-availability`}
                      className="eb-select"
                      value={getTicketField(ticket, 'availability')}
                      onChange={(e) => onUpdateTicket(index, 'availability', e.target.value)}
                    >
                      <option value="">Not specified</option>
                      <option value="available">Available</option>
                      <option value="limited">Limited</option>
                      <option value="sold_out">Sold out</option>
                      <option value="unavailable">Unavailable</option>
                      <option value="unknown">Unknown</option>
                    </select>
                  </div>
                  <div className="eb-field">
                    <label className="eb-label" htmlFor={`ticket-${index}-url`}>
                      Ticket URL
                    </label>
                    <input
                      id={`ticket-${index}-url`}
                      className="eb-input"
                      type="url"
                      value={getTicketField(ticket, 'url')}
                      onChange={(e) => onUpdateTicket(index, 'url', e.target.value)}
                    />
                  </div>
                </div>
                <div className="eb-field">
                  <label className="eb-label" htmlFor={`ticket-${index}-description`}>
                    Description
                  </label>
                  <textarea
                    id={`ticket-${index}-description`}
                    className="eb-textarea"
                    rows={2}
                    value={getTicketField(ticket, 'description')}
                    onChange={(e) => onUpdateTicket(index, 'description', e.target.value)}
                  />
                </div>
                <div className="eb-item-actions">
                  <button
                    type="button"
                    className="eb-btn eb-btn-secondary eb-btn-sm"
                    onClick={() => onRemoveTicket(index)}
                  >
                    Remove ticket
                  </button>
                </div>
              </fieldset>
            );
          })}
          <div className="eb-item-actions">
            <button
              type="button"
              id="add-ticket"
              className="eb-btn eb-btn-secondary eb-btn-sm"
              onClick={onAddTicket}
            >
              <PlusIcon size={15} />
              Add ticket
            </button>
          </div>
        </div>
      </details>

      <details
        className="eb-panel"
        id="advanced-publishing-options"
        open={Boolean(view.pendingFilenameProposal) || undefined}
      >
        <summary>
          <span className="eb-panel-summary-title">
            Advanced publishing options <DetailIndicator active={state.customFilename !== null} />
          </span>
        </summary>
        <div className="eb-panel-body">
          <div className="eb-field">
            <label className="eb-label" htmlFor="eb-filename">
              File name
            </label>
            <input
              id="eb-filename"
              className="eb-input eb-mono"
              autoComplete="off"
              spellCheck={false}
              value={state.customFilename !== null ? state.customFilename : view.filename}
              aria-describedby="eb-filename-hint"
              onChange={(e) => onCustomFilenameChange(e.target.value)}
              onBlur={onCustomFilenameBlur}
            />
            <p id="eb-filename-hint" className="eb-hint">
              Starts with the event date and ends with an ID token so similar events do not collide.
              Clear this field to restore the suggestion. Keep the same file name when publishing
              updates.
            </p>
          </div>

          {view.filenameMigrationNotice ? (
            <p className="eb-hint" role="status">
              {view.filenameMigrationNotice}
            </p>
          ) : null}

          {view.pendingFilenameProposal ? (
            <div className="eb-filename-prompt" role="alert">
              <p>
                You opened “{view.pendingFilenameProposal.original}”. The suggested file name is “
                {view.pendingFilenameProposal.proposed}”. Renaming a published file can break shared
                links unless you keep redirects.
              </p>
              <div className="eb-item-actions">
                {view.pendingFilenameProposal.canKeepOriginal ? (
                  <button
                    type="button"
                    className="eb-btn eb-btn-secondary eb-btn-sm"
                    onClick={() => onResolvePendingFilename('keep')}
                  >
                    Keep original file name
                  </button>
                ) : null}
                <button
                  type="button"
                  className="eb-btn eb-btn-sm"
                  onClick={() => onResolvePendingFilename('normalize')}
                >
                  Use suggested file name
                </button>
              </div>
            </div>
          ) : null}

          <label className="eb-checkbox">
            <input
              id="eb-include-schema"
              type="checkbox"
              checked={state.includeSchema}
              onChange={(e) => onIncludeSchemaChange(e.target.checked)}
            />
            <span>
              Include optional <code>$schema</code> editor metadata
            </span>
          </label>
        </div>
      </details>
    </form>
  );
}
