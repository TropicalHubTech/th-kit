# @tropicalhub/kit-upload

## 1.1.1

### Patch Changes

- 989343d: The React entry points start with the `"use client"` directive so Next.js App Router components can import the hooks directly from the package subpath.

## 1.1.0

### Minor Changes

- Photos and logos made ready to show. `/pictures` has `treatLogo` (whole, centered, on its own color, without what was left around it) and `treatPortrait` (upright, framed by the face), `treatPicture`, which also answers the original to keep, and `treatStored`, which treats again what an earlier revision made. `/pictures/client` has `readPicture`, which turns any picture the browser opens into a file the server can treat. The treatment needs `sharp`, an optional peer: who does not import `/pictures` installs and loads nothing more.

## 1.0.2

### Patch Changes

- f889360: The documentation now teaches `bunx @tropicalhub/skills install`, which also works in a project that has not installed `@tropicalhub/skills` yet.

## 1.0.1

### Patch Changes

- 3f8e70c: Fixed: the bytes of a direct upload go straight to the storage, so nothing renewed its `expiresInMs` (24 hours by default): one that took longer, or was paused and continued the next day, was removed by `sweep` with parts already sent and started again from zero. Asking for the addresses of the next parts now renews it, with at most one write per half of that time.
- 55e84e6: Fixed: an `input` with a NUL character, or an emoji cut in half, was refused by Postgres and answered `unavailable`, so the browser kept trying again. It is now answered `invalid_input`.

## 1.0.0

### Major Changes

- b679072: First release. One declaration per kind of file, resumable transfers over tus 1.0.0, a folder or S3 behind one interface (through the server or straight from the browser), Postgres and memory sessions, a browser client with a queue, progress, pause and retry, React hooks, files answered in ranges and never able to run a script, and conformance suites for stores of your own.
