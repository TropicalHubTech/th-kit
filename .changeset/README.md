# Changesets

Every change that affects consumers of the kit needs a version entry: run `bunx changeset`, pick the packages and the level (patch, minor, major) and describe what changed. On merge, `bun run version-packages` bumps the versions and updates the `CHANGELOG.md` files, and publishing to npm happens with `bun run release`, run from a machine already logged in to npm (`npm login`, member of the `@tropicalhub` organization), with no CI and no provenance.
