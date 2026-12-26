import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { rewriteRepoLinks } from './scripts/rewrite-repo-links.mjs';

export default defineConfig({
  site: 'https://openajang.nedpals.xyz',
  trailingSlash: 'always',
  compressHTML: true,
  integrations: [sitemap(), react()],
  markdown: {
    processor: satteri({ mdastPlugins: [rewriteRepoLinks] })
  }
});
