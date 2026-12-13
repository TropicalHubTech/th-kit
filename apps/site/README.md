# th-kit site

The static website for th-kit: one page for the kit and one page per package, in Brazilian Portuguese (the default, at `/`) and English (at `/en/`).

Every number, version, size, changelog and README on the site is read at build time from the packages in this repository, so the site never states anything the repository does not.

## Run it

From the repository root:

```sh
bun install
bun run site:dev     # local server with reload
bun run site:build   # static output in apps/site/dist
bun run site:check   # astro check, failing on any hint
```

Stop a running dev server with `bunx --bun astro dev stop` inside `apps/site`.

## Where things live

- `src/data`: reads the packages, their READMEs, changelogs, sizes and benchmark numbers.
- `src/content/pt-br` and `src/content/en`: every visible sentence, one file per language.
- `src/components/ui`: the only place with raw HTML tags; small generic building blocks.
- `src/components/layout`: header, footer, page shell.
- `src/features/<name>`: the pieces of one feature (the instruments that act out each package, the home sections, the package page, the measures).
- `src/pages`: pages only compose features.
- `src/styles/brand`: the Tropical Hub design tokens, copied from the design system; `src/styles/site-tokens.css` maps them to the site's roles.

Styles are scoped SCSS. Icons come from Hugeicons (free, stroke rounded). Fonts are self-hosted through the Astro fonts API. Motion is plain CSS and native view transitions, and all of it stops under `prefers-reduced-motion`.

## License and brand

The code of this site is covered by the repository's MIT license.

The Tropical Hub name, logo and brand assets (the files in `src/assets/brand`, `public/favicon.png` and the design tokens in `src/styles/brand`) are not covered by that license. They belong to Tropical Hub and may not be reused without permission.
