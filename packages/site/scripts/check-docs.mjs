// Mechanical checks for the built site, guide sources, and implementation entries. Run after `pnpm build`.
//   1. Every internal link and #anchor in dist/ resolves.
//   2. Guide Markdown contains no em or en dashes outside code.
//   3. Guide Markdown contains no bare internal GitHub issue references outside code.
//   4. Every ```json fence in a guide is a complete document that passes the
//      Python reference validator (fragments belong in ```jsonc fences).
//   5. Implementation entries in src/content/implementations/*.md have valid
//      frontmatter, no em or en dashes, no bare issue references, no banned phrases,
//      and no orphaned screenshots in src/assets/implementations/.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { implementationRoles, parseImplementationMarkdown } from '../src/lib/implementations.ts';

const site = fileURLToPath(new URL('..', import.meta.url));
const repo = join(site, '..', '..');
const dist = join(site, 'dist');
const guides = join(site, 'src', 'content', 'guides');
const implementationsDir = join(site, 'src', 'content', 'implementations');
const implementationAssetsDir = join(site, 'src', 'assets', 'implementations');
const errors = [];
const warnings = [];

const bareIssuePattern =
  /\((?:[^()]*\b(?:issues?|prs?|see|per|from|ref)\s+)?#\d+(?:\s*,\s*#\d+)*\)|\b(?:issues?|pr)\s+#\d+\b/i;

function checkMarkdownProse(label, text) {
  const prose = text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
  prose.split('\n').forEach((line) => {
    if (/[–—]/.test(line)) errors.push(`${label}: em or en dash in prose: ${line.trim().slice(0, 60)}`);
    // Strip markdown link targets and inline HTML tags so fragment anchors
    // (e.g. (/spec/#51-identity)) and attribute URLs are ignored.
    const withoutLinks = line.replace(/\]\([^)]*\)/g, ']').replace(/<[^>]+>/g, '');
    if (bareIssuePattern.test(withoutLinks)) {
      errors.push(`${label}: bare GitHub issue reference in prose: ${line.trim().slice(0, 80)}`);
    }
  });
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

// 1. Links and anchors in built HTML.
if (!existsSync(dist)) {
  console.error('dist/ is missing. Run `pnpm build` first.');
  process.exit(1);
}
const pages = [...walk(dist)].filter((file) => file.endsWith('.html'));
// Example publisher pages model a separate site, so their root-relative links are not ours.
const isExampleSite = (file) => relative(dist, file).startsWith('examples' + sep);
const idsByPage = new Map();
for (const file of pages) {
  const html = readFileSync(file, 'utf8');
  idsByPage.set(file, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])));
}
const targetFile = (pathname) => {
  const clean = decodeURIComponent(pathname);
  const direct = join(dist, clean);
  if (existsSync(direct) && statSync(direct).isFile()) return direct;
  const index = join(dist, clean, 'index.html');
  return existsSync(index) ? index : undefined;
};
for (const file of pages) {
  if (isExampleSite(file)) continue;
  // Markup quoted inside code is documentation, not a link.
  const html = readFileSync(file, 'utf8').replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, '');
  const from = '/' + relative(dist, file).replace(/index\.html$/, '');
  for (const match of html.matchAll(/\shref="([^"]*)"/g)) {
    const href = match[1].replaceAll('&amp;', '&');
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) continue;
    const url = new URL(href, `https://site.invalid${from}`);
    const target = targetFile(url.pathname);
    if (!target) {
      errors.push(`${from}: broken link ${href}`);
      continue;
    }
    if (url.hash.length > 1 && target.endsWith('.html')) {
      const id = decodeURIComponent(url.hash.slice(1));
      if (!idsByPage.get(target)?.has(id)) errors.push(`${from}: missing anchor ${href}`);
    }
  }
}

// 2, 3, and 4. Guide sources.
const pythonCandidates = [
  join(repo, 'packages', 'python', '.venv', 'bin', 'python'),
  join(repo, '.venv', 'bin', 'python'),
];
const python = pythonCandidates.find((candidate) => existsSync(candidate)) ?? 'python3';
const samples = [];
const sources = existsSync(guides) ? readdirSync(guides).filter((name) => name.endsWith('.md')) : [];
for (const name of sources) {
  const text = readFileSync(join(guides, name), 'utf8');
  checkMarkdownProse(name, text);
  let count = 0;
  for (const match of text.matchAll(/^```json[ \t]*\n([\s\S]*?)^```/gm)) {
    count += 1;
    try {
      JSON.parse(match[1]);
      samples.push({ name: `${name.replace(/\.md$/, '')}-${count}`, body: match[1] });
    } catch (error) {
      errors.push(`${name}: json block ${count} is not valid JSON (use a jsonc fence for fragments): ${error.message}`);
    }
  }
}
if (samples.length > 0) {
  const dir = mkdtempSync(join(tmpdir(), 'openajang-samples-'));
  const files = samples.map((sample) => {
    const file = join(dir, `${sample.name}.openajang.json`);
    writeFileSync(file, sample.body);
    return file;
  });
  const result = spawnSync(python, [join(repo, 'tools', 'openajang.py'), 'validate', ...files], { encoding: 'utf8', cwd: repo });
  if (result.status !== 0) errors.push(`json samples failed validation:\n${result.stdout}${result.stderr}`.replaceAll(dir, '<tmp>'));
  rmSync(dir, { recursive: true, force: true });
}

// 5. Implementation Markdown listings.
const allowedImplementationRoles = new Set(implementationRoles);
const allowedFrontmatterKeys = new Set([
  'name',
  'role',
  'tagline',
  'repo',
  'live',
  'license',
  'trustNote',
  'featured',
  'order',
  'screenshotAlt',
  'screenshotUrl',
  'screenshotWaitForSelector',
  'screenshotWaitForMs',
]);
const bannedImplementationPhrases = /\b(ecosystem|seamless|robust|leverage|crucial|platform replacement)\b/i;
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isHttpsUrl = (value) => {
  if (typeof value !== 'string' || !value.startsWith('https://')) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
};

const implementationFiles = existsSync(implementationsDir)
  ? readdirSync(implementationsDir).filter((name) => name.endsWith('.md')).sort()
  : [];
const implementationSlugs = new Set(implementationFiles.map((file) => file.slice(0, -'.md'.length)));

for (const file of implementationFiles) {
  const slug = file.slice(0, -'.md'.length);
  const label = `implementations/${file}`;
  const raw = readFileSync(join(implementationsDir, file), 'utf8');
  let parsed;
  try {
    parsed = parseImplementationMarkdown(raw);
  } catch (error) {
    errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    continue;
  }
  const { data, body } = parsed;

  for (const key of Object.keys(data)) {
    if (!allowedFrontmatterKeys.has(key)) {
      errors.push(`${label}: unknown frontmatter key "${key}"`);
    }
  }
  for (const field of ['name', 'role', 'tagline']) {
    if (!isNonEmptyString(data[field])) {
      errors.push(`${label}: missing or empty required frontmatter field "${field}"`);
    }
  }
  if (data.live === undefined && data.repo === undefined) {
    errors.push(`${label}: provide at least one public https:// URL ("live" or "repo")`);
  }
  if (data.role !== undefined && !allowedImplementationRoles.has(data.role)) {
    errors.push(`${label}: invalid role "${data.role}" (expected one of: ${implementationRoles.join(', ')})`);
  }
  if (typeof data.tagline === 'string' && data.tagline.length > 180) {
    errors.push(`${label}: tagline exceeds 180 characters (${data.tagline.length})`);
  }
  if (data.repo !== undefined && !isHttpsUrl(data.repo)) {
    errors.push(`${label}: repo must be a valid https:// URL`);
  }
  if (data.live !== undefined && !isHttpsUrl(data.live)) {
    errors.push(`${label}: live must be a valid https:// URL`);
  }
  if (data.license !== undefined && !isNonEmptyString(data.license)) {
    errors.push(`${label}: license must be a non-empty string`);
  }
  if (data.trustNote !== undefined && !isNonEmptyString(data.trustNote)) {
    errors.push(`${label}: trustNote must be a non-empty string`);
  }
  if (data.featured !== undefined && typeof data.featured !== 'boolean') {
    errors.push(`${label}: featured must be a boolean`);
  }
  if (data.order !== undefined && (typeof data.order !== 'number' || !Number.isInteger(data.order))) {
    errors.push(`${label}: order must be an integer`);
  }
  if (data.screenshotAlt !== undefined && !isNonEmptyString(data.screenshotAlt)) {
    errors.push(`${label}: screenshotAlt must be a non-empty string`);
  }
  if (data.screenshotUrl !== undefined && !isHttpsUrl(data.screenshotUrl)) {
    errors.push(`${label}: screenshotUrl must be a valid https:// URL`);
  }
  if (data.screenshotWaitForSelector !== undefined && !isNonEmptyString(data.screenshotWaitForSelector)) {
    errors.push(`${label}: screenshotWaitForSelector must be a non-empty string`);
  }
  if (
    data.screenshotWaitForMs !== undefined &&
    (typeof data.screenshotWaitForMs !== 'number' ||
      !Number.isInteger(data.screenshotWaitForMs) ||
      data.screenshotWaitForMs < 0 ||
      data.screenshotWaitForMs > 30000)
  ) {
    errors.push(`${label}: screenshotWaitForMs must be an integer between 0 and 30000`);
  }

  // Frontmatter prose + Markdown body checks.
  const proseFields = [
    ['name', data.name],
    ['tagline', data.tagline],
    ['trustNote', data.trustNote],
    ['screenshotAlt', data.screenshotAlt],
  ];
  for (const [field, value] of proseFields) {
    if (typeof value !== 'string') continue;
    if (/[–—]/.test(value)) errors.push(`${label}: em or en dash in ${field}: ${value.slice(0, 60)}`);
    if (bareIssuePattern.test(value)) errors.push(`${label}: bare GitHub issue reference in ${field}: ${value.slice(0, 80)}`);
    const match = bannedImplementationPhrases.exec(value);
    if (match) errors.push(`${label}: banned phrase "${match[0]}" in ${field}`);
  }
  checkMarkdownProse(label, body);
  const bodyProse = body.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
  const bodyMatch = bannedImplementationPhrases.exec(bodyProse);
  if (bodyMatch) errors.push(`${label}: banned phrase "${bodyMatch[0]}" in body`);

  const pngPath = join(implementationAssetsDir, `${slug}.png`);
  if ((data.screenshotUrl !== undefined || data.screenshotAlt !== undefined) && !existsSync(pngPath)) {
    warnings.push(
      `${label}: screenshot metadata set without packages/site/src/assets/implementations/${slug}.png (capture with: pnpm run site:screenshots --only ${slug})`,
    );
  }
}

if (existsSync(implementationAssetsDir)) {
  for (const file of readdirSync(implementationAssetsDir).filter((name) => name.endsWith('.png')).sort()) {
    const slug = file.slice(0, -'.png'.length);
    if (!implementationSlugs.has(slug)) {
      errors.push(`assets/implementations/${file}: orphaned screenshot with no matching src/content/implementations/${slug}.md`);
    }
  }
}

for (const warning of warnings) {
  console.warn(`note: ${warning}`);
}
if (errors.length > 0) {
  console.error(errors.join('\n'));
  console.error(`\n${errors.length} problem(s).`);
  process.exit(1);
}
console.log(`ok: ${pages.length} pages, ${sources.length} guides, ${implementationFiles.length} implementations, ${samples.length} json samples.`);
