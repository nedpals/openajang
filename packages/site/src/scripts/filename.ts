export const FILE_SUFFIX = '.openajang.json';
const MAX_SLUG = 60;
const MAX_FILENAME_BASE = 180;
const CANONICAL_UUID_URN = /^urn:uuid:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

function safeSlug(text: string, maxLength: number): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength);
  const boundary = cut.lastIndexOf('-');
  return (boundary > 0 ? cut.slice(0, boundary) : cut).replace(/-+$/, '');
}

export function slugify(text: string): string {
  return safeSlug(text, MAX_SLUG);
}

/**
 * A deterministic token for suggested paths derived from the exact event identity string.
 * Canonical lowercase `urn:uuid:` IDs use the full UUID directly, so those occurrences get
 * distinct tokens. Every other exact string, including case variants, uses a 64-bit hash suffix,
 * where a collision remains possible in principle.
 */
export function stableIdSuffix(identity: unknown): string {
  if (typeof identity !== 'string' || identity.length === 0) return '';
  const uuid = CANONICAL_UUID_URN.exec(identity);
  if (uuid) return uuid[1];
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(identity)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * `YYYY-MM-DD-slug-<id>.openajang.json`, so files sort by start date and matching or non-Latin
 * titles get distinct suggested names via the identity token. Canonical lowercase UUID URNs use
 * the full UUID; other exact identity strings use a 64-bit hash suffix, which can still collide.
 * The date is the start as written (a date, or the date part of a date-time). A missing date or
 * title is left out; with neither, the name starts with `event`. Without an identity, the
 * historical `YYYY-MM-DD-slug` name is returned unchanged.
 */
export function eventFilename(title: unknown, startsAt: unknown, identity?: unknown): string {
  const date = typeof startsAt === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(startsAt)?.[0] : undefined;
  const slug = typeof title === 'string' ? slugify(title) : '';
  const suffix = stableIdSuffix(identity);
  const base = [date, slug || (date ? '' : 'event')].filter(Boolean).join('-');
  return `${base}${suffix ? `-${suffix}` : ''}${FILE_SUFFIX}`;
}

/** Makes typed input safe as a file name: lowercase letters, digits and hyphens, ending in `.openajang.json`. */
export function normalizeFilename(input: string, fallback: string): string {
  const base = safeSlug(
    input.trim().replace(/(\.openajang)?\.json$/i, '').replace(/\./g, '-'),
    MAX_FILENAME_BASE,
  );
  return base ? `${base}${FILE_SUFFIX}` : fallback;
}
