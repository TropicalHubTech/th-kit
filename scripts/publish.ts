// `bun run release`: publishes every workspace package whose version is not on the registry yet, then tags the release.
// Why not `changeset publish`: it publishes through npm, which would ship `workspace:*` ranges as they are. `bun publish` resolves
// them to the real versions (the same resolution `bun pm pack` and `bun run verify:package` check). Needs `NODE_AUTH_TOKEN`
// (a token with `write:packages`; in CI, the workflow's GITHUB_TOKEN). `--dry-run` lists what would be published and publishes nothing.
import { $ } from "bun";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REGISTRY = "https://npm.pkg.github.com";
const dryRun = process.argv.includes("--dry-run");
const token = Bun.env.NODE_AUTH_TOKEN;
const root = new URL("..", import.meta.url).pathname;

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
}

async function isPublished(name: string, version: string): Promise<boolean> {
  const response = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`registry answered ${response.status} for ${name}`);
  const packument = (await response.json()) as { versions?: Record<string, unknown> };
  return version in (packument.versions ?? {});
}

const packages = readdirSync(join(root, "packages")).map((dir) => ({
  dir: join(root, "packages", dir),
  manifest: JSON.parse(
    readFileSync(join(root, "packages", dir, "package.json"), "utf8"),
  ) as Manifest,
}));

let published = 0;
for (const { dir, manifest } of packages) {
  if (manifest.private) continue;
  const label = `${manifest.name}@${manifest.version}`;
  if (await isPublished(manifest.name, manifest.version)) {
    console.log(`skip ${label} (already on the registry)`);
    continue;
  }
  if (dryRun) {
    console.log(`would publish ${label}`);
    continue;
  }
  if (!token) throw new Error("NODE_AUTH_TOKEN is not set: nothing can be published.");
  await $`bun publish --access restricted --registry ${REGISTRY}`.cwd(dir);
  console.log(`New tag: ${label}`);
  published += 1;
}
// Tag what was published so changesets and humans can see the release in git (and the changesets action reads the "New tag:" lines).
if (published > 0 && !dryRun) await $`bunx changeset tag`.cwd(root);
console.log(
  dryRun ? "release dry run: nothing published" : `release: ${published} package(s) published`,
);
