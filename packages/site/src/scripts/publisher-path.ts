import { FILE_SUFFIX, normalizeFilename } from './filename.ts';

/** A site root for static event pages; reject credentials, query strings and fragments. */
export function publisherBase(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/')) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function publisherEventUrl(base: string, filename: string): string | null {
  const root = publisherBase(base);
  if (!root) return null;
  const name = normalizeFilename(filename, `event${FILE_SUFFIX}`);
  return new URL(`events/${name.slice(0, -FILE_SUFFIX.length)}/`, root).href;
}

/**
 * Resolve the filename the builder will download. A manually chosen or imported custom name is
 * honored, and `preserveFilename` keeps an opened raw name intact; otherwise the typed name is
 * normalized against the current suggestion.
 */
export function chosenPublisherFilename(options: {
  inputFilename: string;
  suggestedFilename: string;
  customFilename: string | null;
  preserveFilename?: boolean;
}): string {
  if (options.preserveFilename && options.customFilename !== null) return options.customFilename;
  return normalizeFilename(options.inputFilename, options.suggestedFilename);
}

/** Guidance shown when a committed publication path is deliberately changed. */
export function publisherPathMigrationNotice(
  committedFilename: string | null,
  chosenFilename: string,
): string {
  if (!committedFilename || committedFilename === chosenFilename) return '';
  return `This renames the published file from “${committedFilename}” to “${chosenFilename}”. The event id stays the same, but the old document and page URLs will not follow automatically. Keep the old URLs available with redirects and update discovery links before relying on the new path.`;
}
