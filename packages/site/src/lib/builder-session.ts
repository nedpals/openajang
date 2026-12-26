import {
  eventId,
  OPENAJANG_VERSION,
  parseJsonStrict,
  SCHEMA_ID,
  validateSafe,
  type OpenAjangEvent,
} from '@openajang/core';
import { strToU8, zipSync } from 'fflate';
import { normalizeDiagnostics, type Diagnostic } from '../scripts/diagnostics.ts';
import { decodeDraft, DRAFT_LIMIT, encodeDraft } from '../scripts/draft.ts';
import { escape, render, renderOpenGraphMeta } from '../scripts/event-html.ts';
import { eventFilename, normalizeFilename } from '../scripts/filename.ts';
import {
  chosenPublisherFilename,
  publisherBase,
  publisherEventUrl,
  publisherPathMigrationNotice,
} from '../scripts/publisher-path.ts';
import { schemaOrgForPage } from '../scripts/schema-org.ts';
import { resolveTemporal, type TemporalControl } from '../scripts/temporal.ts';
import type { DraftStore } from './draft-store.ts';

export { DRAFT_LIMIT };
export const EVENT_FILE_LIMIT = 1024 * 1024;
export const ZIP_FILENAME = 'openajang-publishing-kit.zip' as const;

type RecordObject = Record<string, any>;

export const BUILDER_FIELD_NAMES = [
  'title',
  'summary',
  'description',
  'language',
  'tags',
  'url',
  'organizer.name',
  'organizer.url',
  'organizer.email',
  'organizer.phone',
  'time_zone',
  'starts_at',
  'ends_at',
  'location.type',
  'location.physical.status',
  'location.physical.name',
  'location.physical.address.street',
  'location.physical.address.locality',
  'location.physical.address.region',
  'location.physical.address.postal_code',
  'location.physical.address.country',
  'location.physical.instructions',
  'location.virtual.status',
  'location.virtual.url',
  'location.virtual.platform',
  'location.virtual.instructions',
  'status',
  'status_note',
  'previous_starts_at',
  'image.url',
  'image.alt',
  'registration.required',
  'registration.status',
  'registration.url',
  'registration.opens_at',
  'registration.closes_at',
  'registration.instructions',
] as const;

export type BuilderFieldName = (typeof BUILDER_FIELD_NAMES)[number];

export const DATE_PREFIXES = [
  'start',
  'end',
  'registration-opens',
  'registration-closes',
] as const;

export type DatePrefix = (typeof DATE_PREFIXES)[number];
export type LocationKind = 'physical' | 'virtual';
export type PublishingMode = 'existing-page' | 'zip-kit';

export interface TemporalFieldState {
  date: string;
  time: string;
  offset: string;
  dirty: boolean;
}

export interface HistoryItemState extends TemporalFieldState {
  value: string;
}

export interface BuilderState {
  original: RecordObject;
  identity: string;
  edited: string[];
  removedLocations: LocationKind[];
  tickets: RecordObject[];
  ticketsEdited: boolean;
  coOrganizers: RecordObject[];
  coOrganizersEdited: boolean;
  includeSchema: boolean;
  publishingMode: PublishingMode;
  publisherBase: string;
  customFilename: string | null;
  committedFilename: string | null;
  preserveFilename: boolean;
  pendingFilename: string | null;
  autoPublisherUrl: boolean;
  lastPublisherUrl: string;
  values: Record<string, string>;
  dates: Record<DatePrefix, TemporalFieldState>;
  history: HistoryItemState[];
  savedSnapshot: string;
}

export interface InitialStateOptions {
  site?: string;
  organizer?: string;
  detectedZone?: string;
  id?: string;
  now?: string;
}

export interface NormalizedBuilderError extends Diagnostic {}

export interface MissingRequiredItem {
  path: string;
  label: string;
}

export interface BuilderValidationView {
  valid: boolean;
  errors: NormalizedBuilderError[];
  missingRequired: MissingRequiredItem[];
  dateErrors: Record<string, { message: string; control: TemporalControl }>;
  dateHelp: Record<string, string>;
  offsetChoices: Record<string, { value: string; offset: string }[]>;
}

export interface PendingFilenameProposal {
  original: string;
  proposed: string;
  canKeepOriginal: boolean;
}

export interface BuilderView {
  event: RecordObject;
  json: string;
  filename: string;
  suggestedFilename: string;
  derivedPageUrl: string | null;
  publisherBaseValid: boolean;
  filenameMigrationNotice: string;
  pendingFilenameProposal: PendingFilenameProposal | null;
  validation: BuilderValidationView;
  previewHtml: string;
  discoveryLinkSnippet: string;
  canExport: boolean;
  isDirty: boolean;
  canAddImportedStartToHistory: boolean;
}

export type ImportResult =
  | { ok: true; state: BuilderState; kind: 'event' | 'draft'; notice: string }
  | { ok: false; error: string };

export type ExportJsonResult =
  | {
      ok: true;
      event: RecordObject;
      json: string;
      filename: string;
      nextState: BuilderState;
    }
  | { ok: false; error: string };

export type ExportZipResult =
  | {
      ok: true;
      event: RecordObject;
      zipBytes: Uint8Array;
      zipFilename: typeof ZIP_FILENAME;
      eventFilename: string;
      nextState: BuilderState;
    }
  | { ok: false; error: string };

const FIELD_NAME_LIST: string[] = [...BUILDER_FIELD_NAMES];
const TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}(?::\d{2})?))?/;

function makeUuid(): string {
  return globalThis.crypto.randomUUID();
}

function getPath(obj: RecordObject, path: string): any {
  return path
    .split('.')
    .reduce<any>((value, key) => (value != null && Object.hasOwn(value, key) ? value[key] : undefined), obj);
}

function setPath(obj: RecordObject, path: string, value: string): void {
  const parts = path.split('.');
  const last = parts.pop()!;
  let target = obj;
  for (const part of parts) {
    if (!target[part] || typeof target[part] !== 'object' || Array.isArray(target[part])) {
      target[part] = {};
    }
    target = target[part];
  }
  if (value === '' || ((path === 'tags' || path === 'previous_starts_at') && !value.trim())) {
    delete target[last];
  } else {
    target[last] =
      path === 'registration.required'
        ? value === 'true'
        : path === 'previous_starts_at' || path === 'tags'
          ? value
              .split('\n')
              .map((entry) => entry.trim())
              .filter(Boolean)
          : value;
  }

  function prune(node: RecordObject, keys: string[]): void {
    const key = keys.shift();
    if (!key || !node[key] || typeof node[key] !== 'object') return;
    prune(node[key], keys);
    if (!Object.keys(node[key]).length) delete node[key];
  }
  prune(obj, parts.slice());
}

function canonical(value: any): any {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  }
  return value;
}

function sameRecord(a: RecordObject, b: RecordObject): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function datePath(prefix: DatePrefix): string {
  switch (prefix) {
    case 'start':
      return 'starts_at';
    case 'end':
      return 'ends_at';
    case 'registration-opens':
      return 'registration.opens_at';
    case 'registration-closes':
      return 'registration.closes_at';
  }
}

function isRegistrationPrefix(prefix: DatePrefix): boolean {
  return prefix === 'registration-opens' || prefix === 'registration-closes';
}

function parseHistoryItem(value: string): HistoryItemState {
  const match = TIMESTAMP_RE.exec(value);
  return {
    value,
    date: match?.[1] || '',
    time: match?.[2] || '',
    offset: '',
    dirty: false,
  };
}

function parseTemporalField(value: unknown): TemporalFieldState {
  const stamp = typeof value === 'string' ? value : '';
  const match = TIMESTAMP_RE.exec(stamp);
  return {
    date: match?.[1] || '',
    time: match?.[2] || '',
    offset: '',
    dirty: false,
  };
}

function safeOriginalFilename(name: string): boolean {
  return !/[\\/\u0000-\u001f\u007f]/.test(name) && name !== '.' && name !== '..';
}

function addUnique(list: string[], item: string): string[] {
  return list.includes(item) ? list : [...list, item];
}

function reconstructEvent(state: BuilderState): RecordObject {
  const result = structuredClone(state.original);
  if (result.openajang === undefined) result.openajang = OPENAJANG_VERSION;
  if (state.includeSchema) {
    if (!result.$schema) result.$schema = SCHEMA_ID;
  } else {
    delete result.$schema;
  }
  if (state.coOrganizersEdited) {
    if (state.coOrganizers.length) result.co_organizers = structuredClone(state.coOrganizers);
    else delete result.co_organizers;
  }
  if (state.ticketsEdited) {
    if (state.tickets.length) result.tickets = structuredClone(state.tickets);
    else delete result.tickets;
  }
  for (const kind of state.removedLocations) {
    if (result.location) delete result.location[kind];
  }
  for (const name of BUILDER_FIELD_NAMES) {
    if (state.edited.includes(name)) {
      setPath(result, name, state.values[name] ?? '');
    }
  }
  if (
    result.location?.type === 'virtual' &&
    result.location.physical &&
    !Object.keys(result.location.physical).length
  ) {
    delete result.location.physical;
  }
  // Preserve the identity of an imported document that lacks an explicit id when its URL changes.
  if (!state.original.id && result.url !== state.original.url && state.identity) {
    result.id = state.identity;
  }
  return result;
}

function computeSuggestedFilename(state: BuilderState, event?: RecordObject): string {
  const current = event ?? reconstructEvent(state);
  return eventFilename(current.title, current.starts_at, eventId(current as OpenAjangEvent));
}

function computeChosenFilename(state: BuilderState, suggested?: string): string {
  const fallback = suggested ?? computeSuggestedFilename(state);
  const inputFilename = state.customFilename !== null ? state.customFilename : fallback;
  return chosenPublisherFilename({
    inputFilename,
    suggestedFilename: fallback,
    customFilename: state.customFilename,
    preserveFilename: state.preserveFilename,
  });
}

function computeDerivedPageUrl(state: BuilderState, suggested?: string, filename?: string): string | null {
  const base = state.publisherBase.trim();
  if (!base) return null;
  const suggestion = suggested ?? computeSuggestedFilename(state);
  const chosen = filename ?? computeChosenFilename(state, suggestion);
  const compatible = chosen === normalizeFilename(chosen, suggestion);
  return compatible ? publisherEventUrl(base, chosen) : null;
}

function syncDerivedPublisherUrl(state: BuilderState): BuilderState {
  if (state.publishingMode !== 'zip-kit' || !state.autoPublisherUrl) {
    return state;
  }
  const derived = computeDerivedPageUrl(state);
  if (derived) {
    if (state.values.url === derived && state.lastPublisherUrl === derived && state.edited.includes('url')) {
      return state;
    }
    return {
      ...state,
      lastPublisherUrl: derived,
      edited: addUnique(state.edited, 'url'),
      values: { ...state.values, url: derived },
    };
  }
  if (state.lastPublisherUrl && state.values.url === state.lastPublisherUrl) {
    return {
      ...state,
      lastPublisherUrl: '',
      edited: addUnique(state.edited, 'url'),
      values: { ...state.values, url: '' },
    };
  }
  return state;
}

function draftPayload(state: BuilderState) {
  const filename = computeChosenFilename(state);
  return {
    original: structuredClone(state.original),
    identity: state.identity,
    edited: [...state.edited],
    removedLocations: [...state.removedLocations],
    tickets: structuredClone(state.tickets),
    ticketsEdited: state.ticketsEdited,
    coOrganizers: structuredClone(state.coOrganizers),
    coOrganizersEdited: state.coOrganizersEdited,
    includeSchema: state.includeSchema,
    publishingMode: state.publishingMode,
    publishing: {
      base: state.publisherBase,
      filename,
      customFilename: state.customFilename,
      committedFilename: state.committedFilename,
      auto: state.autoPublisherUrl,
      lastUrl: state.lastPublisherUrl,
      preserveFilename: state.preserveFilename,
      pendingFilename: state.pendingFilename,
    },
    values: Object.fromEntries(BUILDER_FIELD_NAMES.map((name) => [name, state.values[name] ?? ''])),
    history: structuredClone(state.history),
    dates: Object.fromEntries(
      DATE_PREFIXES.map((prefix) => [prefix, { ...state.dates[prefix] }]),
    ) as Record<DatePrefix, TemporalFieldState>,
  };
}

function computeSnapshot(state: Omit<BuilderState, 'savedSnapshot'> | BuilderState): string {
  const normalized: BuilderState = {
    ...(state as BuilderState),
    savedSnapshot: '',
  };
  return JSON.stringify(draftPayload(normalized));
}

function withSavedBaseline(state: Omit<BuilderState, 'savedSnapshot'>): BuilderState {
  const base: BuilderState = { ...state, savedSnapshot: '' };
  return { ...base, savedSnapshot: computeSnapshot(base) };
}

function buildValuesFromEvent(event: RecordObject): Record<string, string> {
  const values: Record<string, string> = {};
  for (const name of BUILDER_FIELD_NAMES) {
    const raw = getPath(event, name);
    values[name] = raw == null ? '' : Array.isArray(raw) ? raw.join('\n') : String(raw);
  }
  return values;
}

function buildDatesFromEvent(event: RecordObject): Record<DatePrefix, TemporalFieldState> {
  return {
    start: parseTemporalField(getPath(event, 'starts_at')),
    end: parseTemporalField(getPath(event, 'ends_at')),
    'registration-opens': parseTemporalField(getPath(event, 'registration.opens_at')),
    'registration-closes': parseTemporalField(getPath(event, 'registration.closes_at')),
  };
}

function loadEventIntoState(
  event: RecordObject,
  overrides: Partial<
    Pick<
      BuilderState,
      | 'publishingMode'
      | 'publisherBase'
      | 'autoPublisherUrl'
      | 'customFilename'
      | 'committedFilename'
      | 'preserveFilename'
      | 'pendingFilename'
      | 'lastPublisherUrl'
    >
  > = {},
): BuilderState {
  const original = structuredClone(event);
  const values = buildValuesFromEvent(original);
  const historySource = Array.isArray(original.previous_starts_at) ? original.previous_starts_at : [];
  const state: Omit<BuilderState, 'savedSnapshot'> = {
    original,
    identity: typeof original.url === 'string' ? eventId(original as OpenAjangEvent) : '',
    edited: [],
    removedLocations: [],
    tickets: structuredClone(Array.isArray(original.tickets) ? original.tickets : []),
    ticketsEdited: false,
    coOrganizers: structuredClone(Array.isArray(original.co_organizers) ? original.co_organizers : []),
    coOrganizersEdited: false,
    includeSchema: typeof original.$schema === 'string' && original.$schema.length > 0,
    publishingMode: overrides.publishingMode ?? 'existing-page',
    publisherBase: overrides.publisherBase ?? '',
    customFilename: overrides.customFilename ?? null,
    committedFilename: overrides.committedFilename ?? null,
    preserveFilename: overrides.preserveFilename ?? false,
    pendingFilename: overrides.pendingFilename ?? null,
    autoPublisherUrl: overrides.autoPublisherUrl ?? false,
    lastPublisherUrl: overrides.lastPublisherUrl ?? '',
    values,
    dates: buildDatesFromEvent(original),
    history: historySource.map((entry) => parseHistoryItem(String(entry))),
  };
  return withSavedBaseline(state);
}

function friendlyErrorMessage(error: Diagnostic): string {
  if (error.code === 'required') return 'This field is required.';
  if (error.code === 'pattern') return 'Enter a value that is not blank.';
  if (error.code === 'format') return 'Enter a valid value in the requested format.';
  if (error.code === 'oneOf') return 'Enter a valid date or date and time.';
  return error.message;
}

function computeMissingRequired(event: RecordObject): MissingRequiredItem[] {
  const missing: MissingRequiredItem[] = [];
  const blank = (value: unknown) => typeof value !== 'string' || !value.trim();

  if (blank(event.title)) {
    missing.push({ path: 'title', label: 'Event title' });
  }
  if (blank(event.starts_at)) {
    missing.push({ path: 'starts_at', label: 'Start date' });
  }
  if (blank(event.organizer?.name)) {
    missing.push({ path: 'organizer.name', label: 'Organizer name' });
  }
  if (blank(event.url)) {
    missing.push({ path: 'url', label: 'Event page URL' });
  }

  const locationType = event.location?.type;
  if (locationType !== 'virtual') {
    const physical = event.location?.physical;
    if (physical?.status !== 'to_be_announced' && blank(physical?.name)) {
      missing.push({ path: 'location.physical.name', label: 'Venue name' });
    }
  }
  if (locationType !== 'physical') {
    const virtual = event.location?.virtual;
    if (
      virtual?.status !== 'to_be_announced' &&
      blank(virtual?.url) &&
      blank(virtual?.instructions)
    ) {
      missing.push({ path: 'location.virtual.url', label: 'Online event URL or instructions' });
    }
  }
  if (
    event.status === 'rescheduled' &&
    (!Array.isArray(event.previous_starts_at) || event.previous_starts_at.length === 0)
  ) {
    missing.push({ path: 'previous_starts_at', label: 'Earlier start date' });
  }

  return missing;
}

function computeValidation(state: BuilderState, event: RecordObject): BuilderValidationView {
  const zone = state.values.time_zone ?? '';
  const dateErrors: Record<string, { message: string; control: TemporalControl }> = {};
  const dateHelp: Record<string, string> = {};
  const offsetChoices: Record<string, { value: string; offset: string }[]> = {};

  for (const prefix of DATE_PREFIXES) {
    const path = datePath(prefix);
    const field = state.dates[prefix];
    if (field.dirty) {
      const resolved = resolveTemporal(
        { date: field.date, time: field.time, offset: field.offset },
        zone,
        isRegistrationPrefix(prefix),
        false,
      );
      offsetChoices[path] = resolved.choices;
      if (resolved.message) {
        dateErrors[path] = { message: resolved.message, control: resolved.control };
        dateHelp[path] = resolved.message;
      } else if (field.date && field.time) {
        dateHelp[path] = `Local time: ${field.date} ${field.time} (${resolved.value.slice(-6)}).`;
      } else {
        dateHelp[path] = '';
      }
    } else {
      offsetChoices[path] = [];
      const stamp = getPath(event, path);
      dateHelp[path] =
        typeof stamp === 'string' && stamp.includes('T')
          ? `Imported value: ${stamp}. This stays unchanged until you edit it.`
          : '';
    }
  }

  state.history.forEach((item, index) => {
    const path = `previous_starts_at.${index}`;
    if (item.dirty) {
      const resolved = resolveTemporal(
        { date: item.date, time: item.time, offset: item.offset },
        zone,
        false,
        true,
      );
      offsetChoices[path] = resolved.choices;
      if (resolved.message) {
        dateErrors[path] = { message: resolved.message, control: resolved.control };
        dateHelp[path] = resolved.message;
      } else if (item.date && item.time) {
        dateHelp[path] = `Local time: ${item.date} ${item.time} (${resolved.value.slice(-6)}).`;
      } else {
        dateHelp[path] = '';
      }
    } else {
      offsetChoices[path] = [];
      dateHelp[path] = item.value.includes('T')
        ? `Imported value: ${item.value}. This stays unchanged until you edit it.`
        : '';
    }
  });

  let rawResult: { valid: boolean; errors: Diagnostic[] };
  try {
    rawResult = validateSafe(event);
  } catch {
    rawResult = {
      valid: false,
      errors: [{ path: '', message: 'Validation could not complete.', code: 'validation' }],
    };
  }

  const combinedErrors: Diagnostic[] = [...rawResult.errors];
  for (const [path, info] of Object.entries(dateErrors)) {
    combinedErrors.unshift({
      path: `/${path.replaceAll('.', '/')}`,
      message: info.message,
      code: 'date',
    });
  }

  const hasDateErrors = Object.keys(dateErrors).length > 0;
  const errors = normalizeDiagnostics(combinedErrors, event)
    .filter((error) => {
      const key = error.path.slice(1).replaceAll('/', '.');
      return !(Object.hasOwn(dateErrors, key) && error.code !== 'date');
    })
    .map((error) => ({
      ...error,
      message: friendlyErrorMessage(error),
    }));

  return {
    valid: rawResult.valid && !hasDateErrors,
    errors,
    missingRequired: computeMissingRequired(event),
    dateErrors,
    dateHelp,
    offsetChoices,
  };
}

function hydrateDraft(raw: RecordObject): BuilderState {
  const values = Object.fromEntries(
    BUILDER_FIELD_NAMES.map((name) => [name, raw.values[name] ?? '']),
  );
  const publishing = raw.publishing;
  const inferredMode: PublishingMode =
    raw.publishingMode === 'zip-kit' || raw.publishingMode === 'existing-page'
      ? raw.publishingMode
      : publishing?.auto === true
        ? 'zip-kit'
        : 'existing-page';

  const original = structuredClone(raw.original);
  const historyList: HistoryItemState[] = Array.isArray(raw.history)
    ? structuredClone(raw.history)
    : (values.previous_starts_at || '')
        .split('\n')
        .filter(Boolean)
        .map((entry: string) => parseHistoryItem(entry));

  let state: BuilderState = {
    original,
    identity: raw.identity,
    edited: [...raw.edited],
    removedLocations: [...raw.removedLocations] as LocationKind[],
    tickets: structuredClone(raw.tickets),
    ticketsEdited: raw.ticketsEdited,
    coOrganizers: structuredClone(raw.coOrganizers ?? []),
    coOrganizersEdited: raw.coOrganizersEdited ?? false,
    includeSchema:
      raw.includeSchema ?? (typeof original.$schema === 'string' && original.$schema.length > 0),
    publishingMode: inferredMode,
    publisherBase: publishing?.base ?? '',
    customFilename: publishing?.customFilename ?? null,
    committedFilename:
      typeof publishing?.committedFilename === 'string' ? publishing.committedFilename : null,
    preserveFilename: publishing?.preserveFilename ?? false,
    pendingFilename: publishing?.pendingFilename ?? null,
    autoPublisherUrl: publishing?.auto ?? false,
    lastPublisherUrl: publishing?.lastUrl ?? '',
    values,
    dates: {
      start: raw.dates.start ? { ...raw.dates.start } : parseTemporalField(getPath(original, 'starts_at')),
      end: raw.dates.end ? { ...raw.dates.end } : parseTemporalField(getPath(original, 'ends_at')),
      'registration-opens': raw.dates['registration-opens']
        ? { ...raw.dates['registration-opens'] }
        : parseTemporalField(getPath(original, 'registration.opens_at')),
      'registration-closes': raw.dates['registration-closes']
        ? { ...raw.dates['registration-closes'] }
        : parseTemporalField(getPath(original, 'registration.closes_at')),
    },
    history: historyList,
    savedSnapshot: '',
  };

  if (publishing && typeof publishing.filename === 'string' && state.customFilename === null && publishing.filename) {
    // Keep legacy draft filename only when explicitly customized or preserved.
    if (publishing.preserveFilename) {
      state = { ...state, customFilename: publishing.filename };
    }
  }

  // Re-resolve any dirty temporal entries so derived values match the stored wall time and zone.
  const zone = state.values.time_zone ?? '';
  let nextValues = { ...state.values };
  let nextEdited = [...state.edited];
  const nextDates = { ...state.dates };
  for (const prefix of DATE_PREFIXES) {
    const field = nextDates[prefix];
    if (!field.dirty) continue;
    const resolved = resolveTemporal(
      { date: field.date, time: field.time, offset: field.offset },
      zone,
      isRegistrationPrefix(prefix),
      false,
    );
    const path = datePath(prefix);
    nextValues[path] = resolved.value;
    nextEdited = addUnique(nextEdited, path);
  }
  const nextHistory = state.history.map((item) => {
    if (!item.dirty) return item;
    const resolved = resolveTemporal(
      { date: item.date, time: item.time, offset: item.offset },
      zone,
      false,
      true,
    );
    return { ...item, value: resolved.value };
  });
  if (nextHistory.some((item) => item.dirty)) {
    nextValues.previous_starts_at = nextHistory.map((item) => item.value).join('\n');
    nextEdited = addUnique(nextEdited, 'previous_starts_at');
  }

  state = {
    ...state,
    values: nextValues,
    edited: nextEdited,
    dates: nextDates,
    history: nextHistory,
  };

  if (state.autoPublisherUrl && state.publishingMode === 'zip-kit') {
    state = syncDerivedPublisherUrl(state);
  }

  return withSavedBaseline(state);
}

function buildZipPageHtml(event: RecordObject, jsonLd: string, filename: string): string {
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(event.title)}</title>\n${renderOpenGraphMeta(event)}\n<link rel="alternate" type="application/vnd.openajang+json" href="./${escape(filename)}"><script type="application/ld+json">${jsonLd}</script><style>body{font:1rem/1.6 system-ui,sans-serif;color:#29283d;background:#faf9f6;margin:0}main{max-width:45rem;margin:3rem auto;padding:0 1.25rem}h1{font-size:2rem}h2{font-size:1.6rem}.event-image{display:block;max-width:100%;max-height:24rem;object-fit:contain}a{color:#873816}p{overflow-wrap:anywhere}</style></head><body><main>${render(event)}</main></body></html>\n`;
}

function cloneState(state: BuilderState): BuilderState {
  return {
    original: structuredClone(state.original),
    identity: state.identity,
    edited: [...state.edited],
    removedLocations: [...state.removedLocations],
    tickets: structuredClone(state.tickets),
    ticketsEdited: state.ticketsEdited,
    coOrganizers: structuredClone(state.coOrganizers),
    coOrganizersEdited: state.coOrganizersEdited,
    includeSchema: state.includeSchema,
    publishingMode: state.publishingMode,
    publisherBase: state.publisherBase,
    customFilename: state.customFilename,
    committedFilename: state.committedFilename,
    preserveFilename: state.preserveFilename,
    pendingFilename: state.pendingFilename,
    autoPublisherUrl: state.autoPublisherUrl,
    lastPublisherUrl: state.lastPublisherUrl,
    values: { ...state.values },
    dates: {
      start: { ...state.dates.start },
      end: { ...state.dates.end },
      'registration-opens': { ...state.dates['registration-opens'] },
      'registration-closes': { ...state.dates['registration-closes'] },
    },
    history: structuredClone(state.history),
    savedSnapshot: state.savedSnapshot,
  };
}

export function createInitialState(options: InitialStateOptions = {}): BuilderState {
  const initial: RecordObject = {
    openajang: OPENAJANG_VERSION,
    $schema: SCHEMA_ID,
    type: 'event',
    id: options.id ?? `urn:uuid:${makeUuid()}`,
    url: '',
    title: '',
    status: 'scheduled',
    starts_at: '',
    location: { type: 'physical', physical: {} },
    organizer: { name: options.organizer ? options.organizer.slice(0, 200) : '' },
    updated_at: options.now ?? new Date().toISOString(),
  };

  const hasSite = typeof options.site === 'string' && options.site.trim().length > 0;
  let state = loadEventIntoState(initial, {
    publishingMode: hasSite ? 'zip-kit' : 'existing-page',
    publisherBase: hasSite ? options.site! : '',
    autoPublisherUrl: hasSite,
  });

  if (options.detectedZone) {
    state = {
      ...state,
      values: { ...state.values, time_zone: options.detectedZone },
      edited: addUnique(state.edited, 'time_zone'),
    };
  }

  if (hasSite) {
    state = syncDerivedPublisherUrl(state);
  }

  return withSavedBaseline(state);
}

export function updateField(state: BuilderState, name: string, value: string): BuilderState {
  if (name === 'time_zone') {
    return updateTimeZone(state, value);
  }
  const next: BuilderState = {
    ...state,
    autoPublisherUrl: name === 'url' ? false : state.autoPublisherUrl,
    edited: addUnique(state.edited, name),
    values: { ...state.values, [name]: value },
  };
  return name === 'title' || name === 'starts_at' ? syncDerivedPublisherUrl(next) : next;
}

export function updateDate(
  state: BuilderState,
  prefix: DatePrefix,
  patch: Partial<{ date: string; time: string; offset: string }>,
): BuilderState {
  const current = state.dates[prefix];
  const hasExplicitOffset = Object.hasOwn(patch, 'offset');
  const nextField: TemporalFieldState = {
    date: patch.date !== undefined ? patch.date : current.date,
    time: patch.time !== undefined ? patch.time : current.time,
    offset: hasExplicitOffset ? patch.offset ?? '' : '',
    dirty: true,
  };
  const resolved = resolveTemporal(
    { date: nextField.date, time: nextField.time, offset: nextField.offset },
    state.values.time_zone ?? '',
    isRegistrationPrefix(prefix),
    false,
  );
  const path = datePath(prefix);
  const next: BuilderState = {
    ...state,
    dates: { ...state.dates, [prefix]: nextField },
    values: { ...state.values, [path]: resolved.value },
    edited: addUnique(state.edited, path),
  };
  return prefix === 'start' ? syncDerivedPublisherUrl(next) : next;
}

export function updateTimeZone(state: BuilderState, timeZone: string): BuilderState {
  const nextValues: Record<string, string> = { ...state.values, time_zone: timeZone };
  let nextEdited = addUnique(state.edited, 'time_zone');
  const nextDates = { ...state.dates };

  for (const prefix of DATE_PREFIXES) {
    const field = nextDates[prefix];
    if (!field.dirty) continue;
    const updatedField: TemporalFieldState = { ...field, offset: '' };
    nextDates[prefix] = updatedField;
    const resolved = resolveTemporal(
      { date: updatedField.date, time: updatedField.time, offset: '' },
      timeZone,
      isRegistrationPrefix(prefix),
      false,
    );
    const path = datePath(prefix);
    nextValues[path] = resolved.value;
    nextEdited = addUnique(nextEdited, path);
  }

  let historyTouched = false;
  const nextHistory = state.history.map((item) => {
    if (!item.dirty) return item;
    historyTouched = true;
    const resolved = resolveTemporal(
      { date: item.date, time: item.time, offset: '' },
      timeZone,
      false,
      true,
    );
    return { ...item, offset: '', value: resolved.value };
  });
  if (historyTouched) {
    nextValues.previous_starts_at = nextHistory.map((item) => item.value).join('\n');
    nextEdited = addUnique(nextEdited, 'previous_starts_at');
  }

  return syncDerivedPublisherUrl({
    ...state,
    values: nextValues,
    edited: nextEdited,
    dates: nextDates,
    history: nextHistory,
  });
}

export function setPublishingMode(state: BuilderState, mode: PublishingMode): BuilderState {
  if (mode === 'existing-page') {
    return {
      ...state,
      publishingMode: 'existing-page',
      autoPublisherUrl: false,
    };
  }
  const canAutoFollow =
    !state.values.url || (state.lastPublisherUrl !== '' && state.values.url === state.lastPublisherUrl);
  const next: BuilderState = {
    ...state,
    publishingMode: 'zip-kit',
    autoPublisherUrl: canAutoFollow ? true : state.autoPublisherUrl,
  };
  return syncDerivedPublisherUrl(next);
}

export function setPublisherBase(state: BuilderState, base: string): BuilderState {
  const next: BuilderState = {
    ...state,
    publisherBase: base,
  };
  if (next.publishingMode === 'zip-kit') {
    const canAutoFollow =
      next.autoPublisherUrl ||
      !next.values.url ||
      (next.lastPublisherUrl !== '' && next.values.url === next.lastPublisherUrl);
    if (canAutoFollow) {
      return syncDerivedPublisherUrl({ ...next, autoPublisherUrl: true });
    }
  }
  return next;
}

export function useSuggestedPublisherUrl(state: BuilderState): BuilderState {
  const derived = computeDerivedPageUrl(state);
  if (!derived) return state;
  return {
    ...state,
    publishingMode: 'zip-kit',
    autoPublisherUrl: true,
    lastPublisherUrl: derived,
    edited: addUnique(state.edited, 'url'),
    values: { ...state.values, url: derived },
  };
}

export function setCustomFilename(state: BuilderState, input: string): BuilderState {
  const next: BuilderState = {
    ...state,
    preserveFilename: false,
    pendingFilename: null,
    customFilename: input.trim() ? input : null,
  };
  return syncDerivedPublisherUrl(next);
}

export function commitCustomFilename(state: BuilderState): BuilderState {
  if (state.customFilename === null) return state;
  const normalized = computeChosenFilename(state);
  return syncDerivedPublisherUrl({
    ...state,
    customFilename: normalized,
  });
}

export function resolvePendingFilename(
  state: BuilderState,
  choice: 'keep' | 'normalize',
): BuilderState {
  if (!state.pendingFilename) return state;
  if (choice === 'keep') {
    if (!safeOriginalFilename(state.pendingFilename)) return state;
    return syncDerivedPublisherUrl({
      ...state,
      customFilename: state.pendingFilename,
      preserveFilename: true,
      pendingFilename: null,
    });
  }
  const normalized = normalizeFilename(state.pendingFilename, computeSuggestedFilename(state));
  return syncDerivedPublisherUrl({
    ...state,
    customFilename: normalized,
    preserveFilename: false,
    pendingFilename: null,
  });
}

export function setIncludeSchema(state: BuilderState, include: boolean): BuilderState {
  return {
    ...state,
    includeSchema: include,
  };
}

export function clearLocationDetails(state: BuilderState, kind: LocationKind): BuilderState {
  const prefix = `location.${kind}.`;
  const nextValues = { ...state.values };
  const nextEdited = state.edited.filter((name) => !name.startsWith(prefix));
  for (const name of BUILDER_FIELD_NAMES) {
    if (name.startsWith(prefix)) {
      nextValues[name] = '';
    }
  }
  const removedLocations = state.removedLocations.includes(kind)
    ? state.removedLocations
    : [...state.removedLocations, kind];
  return {
    ...state,
    removedLocations,
    values: nextValues,
    edited: nextEdited,
  };
}

export function addCoOrganizer(state: BuilderState): BuilderState {
  return {
    ...state,
    coOrganizers: [...structuredClone(state.coOrganizers), { name: '' }],
    coOrganizersEdited: true,
  };
}

export function updateCoOrganizer(
  state: BuilderState,
  index: number,
  path: string,
  value: string,
): BuilderState {
  if (index < 0 || index >= state.coOrganizers.length) return state;
  const coOrganizers = structuredClone(state.coOrganizers);
  setPath(coOrganizers[index], path, value);
  return {
    ...state,
    coOrganizers,
    coOrganizersEdited: true,
  };
}

export function removeCoOrganizer(state: BuilderState, index: number): BuilderState {
  if (index < 0 || index >= state.coOrganizers.length) return state;
  const coOrganizers = structuredClone(state.coOrganizers);
  coOrganizers.splice(index, 1);
  return {
    ...state,
    coOrganizers,
    coOrganizersEdited: true,
  };
}

export function addTicket(state: BuilderState): BuilderState {
  return {
    ...state,
    tickets: [...structuredClone(state.tickets), { id: makeUuid(), name: '' }],
    ticketsEdited: true,
  };
}

export function updateTicket(
  state: BuilderState,
  index: number,
  path: string,
  value: string,
): BuilderState {
  if (index < 0 || index >= state.tickets.length) return state;
  const tickets = structuredClone(state.tickets);
  setPath(tickets[index], path, value);
  return {
    ...state,
    tickets,
    ticketsEdited: true,
  };
}

export function removeTicket(state: BuilderState, index: number): BuilderState {
  if (index < 0 || index >= state.tickets.length) return state;
  const tickets = structuredClone(state.tickets);
  tickets.splice(index, 1);
  return {
    ...state,
    tickets,
    ticketsEdited: true,
  };
}

export function addHistory(state: BuilderState, initialValue = ''): BuilderState {
  const item = parseHistoryItem(initialValue);
  let nextItem = item;
  if (initialValue === '') {
    const resolved = resolveTemporal(
      { date: '', time: '', offset: '' },
      state.values.time_zone ?? '',
      false,
      true,
    );
    nextItem = { ...item, value: resolved.value, dirty: true };
  }
  const history = [...structuredClone(state.history), nextItem];
  return {
    ...state,
    history,
    values: {
      ...state.values,
      previous_starts_at: history.map((entry) => entry.value).join('\n'),
    },
    edited: addUnique(state.edited, 'previous_starts_at'),
  };
}

export function updateHistory(
  state: BuilderState,
  index: number,
  patch: Partial<{ date: string; time: string; offset: string }>,
): BuilderState {
  if (index < 0 || index >= state.history.length) return state;
  const history = structuredClone(state.history);
  const current = history[index];
  const hasExplicitOffset = Object.hasOwn(patch, 'offset');
  const nextItem: HistoryItemState = {
    value: current.value,
    date: patch.date !== undefined ? patch.date : current.date,
    time: patch.time !== undefined ? patch.time : current.time,
    offset: hasExplicitOffset ? patch.offset ?? '' : '',
    dirty: true,
  };
  const resolved = resolveTemporal(
    { date: nextItem.date, time: nextItem.time, offset: nextItem.offset },
    state.values.time_zone ?? '',
    false,
    true,
  );
  nextItem.value = resolved.value;
  history[index] = nextItem;
  return {
    ...state,
    history,
    values: {
      ...state.values,
      previous_starts_at: history.map((entry) => entry.value).join('\n'),
    },
    edited: addUnique(state.edited, 'previous_starts_at'),
  };
}

export function removeHistory(state: BuilderState, index: number): BuilderState {
  if (index < 0 || index >= state.history.length) return state;
  const history = structuredClone(state.history);
  history.splice(index, 1);
  return {
    ...state,
    history,
    values: {
      ...state.values,
      previous_starts_at: history.map((entry) => entry.value).join('\n'),
    },
    edited: addUnique(state.edited, 'previous_starts_at'),
  };
}

/** Restore a previous state snapshot for instant Undo while keeping the current saved baseline. */
export function restoreStateSnapshot(state: BuilderState, previousState: BuilderState): BuilderState {
  return {
    ...cloneState(previousState),
    savedSnapshot: state.savedSnapshot,
  };
}

export function isDirty(state: BuilderState): boolean {
  return computeSnapshot(state) !== state.savedSnapshot;
}

export function deriveBuilderView(state: BuilderState): BuilderView {
  const event = reconstructEvent(state);
  const suggestedFilename = computeSuggestedFilename(state, event);
  const filename = computeChosenFilename(state, suggestedFilename);
  const derivedPageUrl = computeDerivedPageUrl(state, suggestedFilename, filename);
  const publisherBaseValid =
    state.publisherBase.trim() !== '' && publisherBase(state.publisherBase.trim()) !== null;
  const filenameMigrationNotice = state.pendingFilename
    ? ''
    : publisherPathMigrationNotice(state.committedFilename, filename);
  const pendingFilenameProposal: PendingFilenameProposal | null = state.pendingFilename
    ? {
        original: state.pendingFilename,
        proposed: normalizeFilename(state.pendingFilename, suggestedFilename),
        canKeepOriginal: safeOriginalFilename(state.pendingFilename),
      }
    : null;
  const validation = computeValidation(state, event);
  const canAddImportedStartToHistory =
    event.status === 'rescheduled' &&
    typeof state.original.starts_at === 'string' &&
    state.original.starts_at.length > 0 &&
    state.original.starts_at !== event.starts_at &&
    !(
      Array.isArray(event.previous_starts_at) &&
      event.previous_starts_at.includes(state.original.starts_at)
    );

  return {
    event,
    json: JSON.stringify(event, null, 2),
    filename,
    suggestedFilename,
    derivedPageUrl,
    publisherBaseValid,
    filenameMigrationNotice,
    pendingFilenameProposal,
    validation,
    previewHtml: render(event),
    discoveryLinkSnippet: `<link rel="alternate" type="application/vnd.openajang+json" href="./${filename}" />`,
    canExport: validation.valid && !state.pendingFilename,
    isDirty: isDirty(state),
    canAddImportedStartToHistory,
  };
}

export function importJsonText(
  text: string,
  fileName: string,
  currentState?: BuilderState,
): ImportResult {
  try {
    const byteLength = new TextEncoder().encode(text).length;
    if (byteLength > DRAFT_LIMIT) {
      return { ok: false, error: 'File exceeds the 4 MiB draft limit.' };
    }
    const value = parseJsonStrict(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'Expected an event object.' };
    }
    const record = value as RecordObject;
    if (record.format === 'openajang-builder-draft') {
      const decoded = decodeDraft(record, FIELD_NAME_LIST);
      const next = hydrateDraft(decoded);
      return { ok: true, state: next, kind: 'draft', notice: `Opened draft ${fileName}.` };
    }
    if (byteLength > EVENT_FILE_LIMIT) {
      return { ok: false, error: 'Event file exceeds the 1 MiB limit.' };
    }
    const checked = validateSafe(record);
    if (!checked.valid) {
      return {
        ok: false,
        error:
          'The file is not a valid OpenAjang event: ' +
          checked.errors.map((error) => `${error.path || 'Document'}: ${error.message}`).join('; '),
      };
    }

    let next = loadEventIntoState(record, {
      publishingMode: currentState?.publishingMode ?? 'existing-page',
      publisherBase: currentState?.publisherBase ?? '',
      autoPublisherUrl: false,
      preserveFilename: false,
      pendingFilename: null,
    });
    if (/\.json$/i.test(fileName)) {
      const normalized = normalizeFilename(fileName, computeSuggestedFilename(next));
      next = {
        ...next,
        customFilename: normalized,
        committedFilename: safeOriginalFilename(fileName) ? fileName : normalized,
        pendingFilename: normalized !== fileName ? fileName : null,
      };
    }
    next = withSavedBaseline(next);
    return {
      ok: true,
      state: next,
      kind: 'event',
      notice: `Opened ${fileName}. Details outside this form have been kept.`,
    };
  } catch (error) {
    return {
      ok: false,
      error: `Could not import file: ${error instanceof Error ? error.message : 'invalid JSON'}`,
    };
  }
}

export function exportJson(state: BuilderState, now: Date = new Date()): ExportJsonResult {
  if (state.pendingFilename) {
    return { ok: false, error: 'Choose a filename before downloading.' };
  }
  const event = reconstructEvent(state);
  const validation = computeValidation(state, event);
  if (!validation.valid) {
    return {
      ok: false,
      error: 'The event has validation problems. Fix them before downloading.',
    };
  }
  if (!sameRecord(event, state.original)) {
    const previousUpdatedAt = Date.parse(state.original.updated_at);
    const nextTimestamp = Math.max(
      now.getTime(),
      Number.isFinite(previousUpdatedAt) ? previousUpdatedAt + 1 : 0,
    );
    event.updated_at = new Date(nextTimestamp).toISOString();
  }
  let finalCheck: { valid: boolean; errors: Diagnostic[] };
  try {
    finalCheck = validateSafe(event);
  } catch {
    return { ok: false, error: 'The updated event did not pass validation.' };
  }
  if (!finalCheck.valid) {
    return { ok: false, error: 'The updated event did not pass validation.' };
  }

  const filename = computeChosenFilename(state, computeSuggestedFilename(state, event));
  const nextState = withSavedBaseline({
    ...state,
    original: structuredClone(event),
    edited: [],
    removedLocations: [],
    coOrganizersEdited: false,
    ticketsEdited: false,
    customFilename: filename,
    committedFilename: filename,
    pendingFilename: null,
  });

  return {
    ok: true,
    event,
    json: JSON.stringify(event, null, 2) + '\n',
    filename,
    nextState,
  };
}

export function exportZip(state: BuilderState, now: Date = new Date()): ExportZipResult {
  const exported = exportJson(state, now);
  if (!exported.ok) return exported;

  const structured = schemaOrgForPage(exported.event as OpenAjangEvent);
  const readme =
    'Publish these files together in the same directory on your website.\n' +
    `Open index.html to view the event. Its discovery link points to ./${exported.filename}.\n` +
    'The page includes Open Graph metadata and a Schema.org Event in JSON-LD as a demonstration. OpenAjang JSON is the authoritative record; some information cannot be represented in the Schema.org mapping.\n' +
    'Set the event URL to the public page URL and upload all files over HTTPS.\n\n' +
    'Conversion notes:\n' +
    structured.diagnostics.map((note) => `- ${note}`).join('\n') +
    '\n';

  const zipBytes = zipSync({
    'index.html': strToU8(buildZipPageHtml(exported.event, structured.json, exported.filename)),
    [exported.filename]: strToU8(exported.json),
    'README.txt': strToU8(readme),
  });

  return {
    ok: true,
    event: exported.event,
    zipBytes,
    zipFilename: ZIP_FILENAME,
    eventFilename: exported.filename,
    nextState: exported.nextState,
  };
}

export function serializeDraft(state: BuilderState): string {
  return encodeDraft(draftPayload(state), FIELD_NAME_LIST);
}

export function saveAutosave(store: DraftStore, state: BuilderState): boolean {
  try {
    const payload = serializeDraft(state);
    store.save(payload);
    return true;
  } catch {
    return false;
  }
}

export function loadAutosave(store: DraftStore): BuilderState | null {
  try {
    const raw = store.load();
    if (!raw) return null;
    const parsed = parseJsonStrict(raw);
    const decoded = decodeDraft(parsed, FIELD_NAME_LIST);
    return hydrateDraft(decoded);
  } catch {
    return null;
  }
}
