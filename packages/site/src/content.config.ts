import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
import { sectionIds } from './lib/docs-nav';
import { implementationRoles } from './lib/implementations';

const nonEmptyString = z.string().trim().min(1);

const httpsUrl = z
  .url()
  .refine((value) => value.startsWith('https://'), 'Must use https://');

// The documents live at the repo root; the site renders them in place.
const docs = defineCollection({
  loader: glob({ base: '../..', pattern: ['SPEC.md', 'FEEDS.md', 'CONVERSIONS.md', 'EXTENSIONS.md'] })
});

// Role-based guides; each file is one page at /docs/<file name>/.
const guides = defineCollection({
  loader: glob({ base: './src/content/guides', pattern: '**/*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    section: z.enum(sectionIds),
    order: z.number()
  })
});

// Standalone implementations outside this repository; one Markdown file per project.
const implementations = defineCollection({
  loader: glob({ base: './src/content/implementations', pattern: '**/*.md' }),
  schema: z
    .object({
      name: nonEmptyString,
      role: z.enum(implementationRoles),
      tagline: z.string().trim().min(1).max(180),
      live: httpsUrl.optional(),
      repo: httpsUrl.optional(),
      license: nonEmptyString.optional(),
      trustNote: nonEmptyString.optional(),
      featured: z.boolean().default(false),
      order: z.number().int().optional(),
      screenshotAlt: nonEmptyString.optional(),
      screenshotUrl: httpsUrl.optional(),
      screenshotWaitForSelector: nonEmptyString.optional(),
      screenshotWaitForMs: z.number().int().min(0).max(30000).optional()
    })
    .strict()
    .refine((data) => Boolean(data.live || data.repo), {
      message: 'Provide at least one public https:// URL (live or repo).'
    })
});

export const collections = { docs, guides, implementations };
