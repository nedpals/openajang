# Open Graph images

The [Freshcoat](https://github.com/dotside-studios/freshcoat) templates render
1200 × 630 PNGs with the site's palette, logo, and Merriweather Sans font.
`open-graph.coat.json` is the general site card. `open-graph-section.coat.json`
is used for documentation, format reference, builder, and validator cards.
Edit `open-graph-cards.json` to update the copy and its matching image alt text.

`pnpm run site:build` and `pnpm run site:dev` render it automatically after
syncing public assets. To regenerate just the image after an initial sync, run
`pnpm --filter @openajang/site run og:generate`. Astro copies the generated
PNGs from `public/` to `dist/` at build time. Freshcoat renders at 2400 × 1260
and downsamples to 1200 × 630 for smoother text and vector edges. The renderer
also generates a 32px PNG favicon from `static/favicon.svg`.

The CanvasKit renderer loads the committed brand assets locally and fails on
rendering warnings.
