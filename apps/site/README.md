# THKit website

Next.js (App Router), built ahead, run with Bun. Private: it is never published to npm.

## Run and build

From the repository root, after `bun install`:

```sh
bun run site:dev      # http://localhost:3000
bun run site:build    # production build
bun run --filter th-kit-site start
bun run test:site     # every package has its entry on the site
```

`NEXT_PUBLIC_SITE_URL` is the public address of the site, used by canonical links, language alternates, the sitemap, robots
and the Open Graph image. It is read at build time and defaults to `http://localhost:3000`.

## Addresses

English is at `/` and `/kits/<slug>`, Portuguese at `/pt` and `/pt/kits/<slug>`. Nothing redirects by browser language. An
unknown address is rewritten by `src/proxy.ts` to the 404 page of its language, with status 404.

## How it moves

`features/stage` stays mounted from one address to the next: it is rendered by the two root layouts, and the pages only give
each address its metadata. Moving between addresses changes what the stage shows and writes the address with the history API,
which is what lets a kit name travel into its title and the words change language in place. Links are plain anchors, so they
also work without scripts and in a new tab.

## Add a kit

1. Add its entry to `src/content/kits.ts`, in English and Portuguese. Set `install` when the command is more than
   `bun add @tropicalhub/<slug>`.
2. Add a short sample to `src/content/samples.ts`. Every import, function and option in it must exist in the package source.

`bun run test:site` fails when a folder of `packages/` has no entry or no sample.

## Folders

- `src/app`: addresses, metadata, sitemap, robots, icon and the Open Graph image.
- `src/components/ui`: the only place with raw HTML tags.
- `src/components/layout`: page structure, header and fonts.
- `src/features`: `home` (one component per section), `kits`, `language` (the wave and the reading place), `navigation`
  (the travelling name) and `stage`.
- `src/app/globals.scss`: colour, type and space tokens.
- `assets`: the font and logo drawn into the Open Graph image.
