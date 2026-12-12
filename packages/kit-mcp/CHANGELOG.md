# @tropicalhub/kit-mcp

## 0.1.3

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- 7483de2: A request with a `Content-Length` is now read in one call instead of chunk by chunk, which removes most of the server CPU the kit spent per request. The size cap is unchanged: a declared length over the limit is refused before reading, a body longer than it declared is refused after, and a body without a length is still capped while it streams.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.
- Updated dependencies [4a84d75]
- Updated dependencies [c7ecb73]
  - @tropicalhub/kit-tools@0.1.3

## 0.1.2

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).
- Updated dependencies
  - @tropicalhub/kit-tools@0.1.2

## 0.1.1

### Patch Changes

- New README and metadata
- Updated dependencies
  - @tropicalhub/kit-tools@0.1.1
