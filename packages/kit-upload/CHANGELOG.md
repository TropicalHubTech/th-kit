# @tropicalhub/kit-upload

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
