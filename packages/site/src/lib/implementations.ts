import type { ImageMetadata } from 'astro';

export const implementationRoles = ['reader', 'converter', 'publisher', 'directory', 'library'] as const;

export type ImplementationRole = (typeof implementationRoles)[number];

const roleBadgeLabels: Record<ImplementationRole, string> = {
  reader: 'Event reader',
  converter: 'Converter & bridge',
  publisher: 'Publisher',
  directory: 'Directory',
  library: 'Library or tool',
};

const roleSectionLabels: Record<ImplementationRole, string> = {
  reader: 'Event readers',
  converter: 'Converters and bridges',
  publisher: 'Publishers and platforms',
  directory: 'Directories and feeds',
  library: 'Libraries and tools',
};

export function roleBadgeLabel(role: ImplementationRole): string {
  return roleBadgeLabels[role];
}

export function roleSectionLabel(role: ImplementationRole): string {
  return roleSectionLabels[role];
}

export function formatImplementationHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const implementationRoleDefinitions = implementationRoles.map((id) => ({
  id,
  label: roleSectionLabels[id],
  badgeLabel: roleBadgeLabels[id],
}));

export interface ImplementationData {
  name: string;
  role: ImplementationRole;
  tagline: string;
  repo?: string;
  live?: string;
  license?: string;
  trustNote?: string;
  featured?: boolean;
  order?: number;
  screenshotAlt?: string;
  screenshotUrl?: string;
  screenshotWaitForSelector?: string;
  screenshotWaitForMs?: number;
}

export interface ImplementationEntry {
  id: string;
  data: ImplementationData;
}

export interface ImplementationGroup<T extends ImplementationEntry> {
  id: ImplementationRole;
  label: string;
  entries: T[];
}

export interface ParsedImplementationMarkdown {
  data: Record<string, string | number | boolean>;
  body: string;
}

function parseScalar(rawValue: string, key: string, lineNumber: number): string | number | boolean {
  const value = rawValue.trim();
  if (value.length === 0) {
    throw new Error(`Frontmatter field "${key}" on line ${lineNumber} must not be empty.`);
  }
  if (value.startsWith('"')) {
    if (!value.endsWith('"') || value.length < 2) {
      throw new Error(`Unclosed double-quoted string for "${key}" on line ${lineNumber}.`);
    }
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed !== 'string') {
        throw new Error(`Invalid double-quoted string for "${key}" on line ${lineNumber}.`);
      }
      return parsed;
    } catch {
      throw new Error(`Invalid escape sequence in "${key}" on line ${lineNumber}.`);
    }
  }
  if (value.startsWith("'")) {
    if (!value.endsWith("'") || value.length < 2) {
      throw new Error(`Unclosed single-quoted string for "${key}" on line ${lineNumber}.`);
    }
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  if (value.startsWith('[') || value.startsWith('{') || value === '|' || value === '>') {
    throw new Error(`Unsupported YAML syntax for "${key}" on line ${lineNumber}; use a flat scalar value.`);
  }
  return value;
}

/**
 * Parse flat YAML frontmatter and Markdown body for implementation entries.
 * Shared across Astro, check-docs.mjs, capture-implementation-screenshots.mjs, and tests.
 */
export function parseImplementationMarkdown(source: string): ParsedImplementationMarkdown {
  const normalized = source.replaceAll('\r\n', '\n');
  if (!normalized.startsWith('---\n')) {
    throw new Error('Missing opening frontmatter delimiter ("---") on line 1.');
  }
  const closingIndex = normalized.indexOf('\n---', 4);
  if (closingIndex === -1) {
    throw new Error('Missing closing frontmatter delimiter ("---").');
  }
  const afterClosing = normalized.slice(closingIndex + 4);
  if (afterClosing.length > 0 && !afterClosing.startsWith('\n')) {
    throw new Error('Closing frontmatter delimiter ("---") must appear on its own line.');
  }

  const rawFrontmatter = normalized.slice(4, closingIndex);
  const body = afterClosing.startsWith('\n') ? afterClosing.slice(1).trim() : '';
  const data: Record<string, string | number | boolean> = {};

  rawFrontmatter.split('\n').forEach((line, index) => {
    const lineNumber = index + 2;
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) return;
    if (/^\s/.test(line)) {
      throw new Error(`Unexpected indentation on frontmatter line ${lineNumber}: "${line}".`);
    }
    const colon = line.indexOf(':');
    if (colon <= 0) {
      throw new Error(`Invalid frontmatter line ${lineNumber}: expected "key: value".`);
    }
    const key = line.slice(0, colon).trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Invalid frontmatter key "${key}" on line ${lineNumber}.`);
    }
    if (Object.hasOwn(data, key)) {
      throw new Error(`Duplicate frontmatter key "${key}" on line ${lineNumber}.`);
    }
    data[key] = parseScalar(line.slice(colon + 1), key, lineNumber);
  });

  return { data, body };
}

const compareEntries = <T extends ImplementationEntry>(a: T, b: T): number => {
  const orderA = a.data.order ?? Number.POSITIVE_INFINITY;
  const orderB = b.data.order ?? Number.POSITIVE_INFINITY;
  if (orderA !== orderB) return orderA - orderB;
  const nameDiff = a.data.name.localeCompare(b.data.name);
  if (nameDiff !== 0) return nameDiff;
  return a.id.localeCompare(b.id);
};

/** Sort implementations deterministically by `order`, then `name`, then `id`. */
export function sortImplementations<T extends ImplementationEntry>(entries: T[]): T[] {
  return [...entries].sort(compareEntries);
}

/** Group implementations by canonical role order, omitting roles with no entries. */
export function groupImplementationsByRole<T extends ImplementationEntry>(entries: T[]): ImplementationGroup<T>[] {
  return implementationRoleDefinitions
    .map((role) => ({
      id: role.id,
      label: role.label,
      entries: sortImplementations(entries.filter((entry) => entry.data.role === role.id)),
    }))
    .filter((group) => group.entries.length > 0);
}

/** Return featured implementations in deterministic display order. */
export function getFeaturedImplementations<T extends ImplementationEntry>(entries: T[]): T[] {
  return sortImplementations(entries.filter((entry) => entry.data.featured === true));
}

const loadBundledScreenshots = (): Map<string, ImageMetadata> => {
  const map = new Map<string, ImageMetadata>();
  let modules: Record<string, { default: ImageMetadata }>;
  try {
    // Vite/Astro statically replaces import.meta.glob at build time.
    // Direct Node execution catches the missing helper and returns an empty map.
    modules = import.meta.glob<{ default: ImageMetadata }>('../assets/implementations/*.png', { eager: true });
  } catch {
    return map;
  }
  for (const [path, mod] of Object.entries(modules)) {
    const file = path.split('/').pop();
    if (!file || !file.endsWith('.png')) continue;
    const slug = file.slice(0, -'.png'.length);
    if (mod?.default) map.set(slug, mod.default);
  }
  return map;
};

let cachedScreenshots: Map<string, ImageMetadata> | undefined;

/** Resolve packages/site/src/assets/implementations/<slug>.png when present. */
export function resolveImplementationScreenshot(slug: string): ImageMetadata | undefined {
  cachedScreenshots ??= loadBundledScreenshots();
  return cachedScreenshots.get(slug);
}
