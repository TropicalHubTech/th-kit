# Changesets

Every change that affects consumers of the kit needs a version entry: run `bunx changeset`, pick the packages and the level (patch, minor, major) and describe what changed. On merge, `bun run version-packages` bumps the versions and updates the `CHANGELOG.md` files, and that is all: when the new versions reach `main` and CI is green, the `publish` job of `.github/workflows/ci.yml` publishes them to npm and pushes the tags, with no token and with provenance.

A new package needs one manual publish first (`npm login`, then `bun run release`), because npm only lets an existing package trust a workflow. Then run `npm trust github <package> --file ci.yml --repo TropicalHubTech/th-kit --allow-publish`; the trust expires if CI does not publish the package within two days.
