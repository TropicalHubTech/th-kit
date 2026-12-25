// `bun run release`: publishes every workspace package whose version is not on npm yet, then tags the release.
// Why not `changeset publish`: it publishes the package directory as it is, which would ship `workspace:*` ranges. Here `bun pm pack`
// resolves them to the real versions and `npm publish <tarball> --access public` uploads that exact tarball.
// It runs in the `publish` job of `.github/workflows/ci.yml` on every push to main. There is no npm token: each package on npm trusts that
// workflow (trusted publishing), so npm exchanges the identity of the job for a short credential and adds provenance by itself.
// From a maintainer machine it still works after `npm login`, without provenance.
// `--dry-run` lists what would be published and publishes nothing.
import { $ } from "bun";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REGISTRY = "https://registry.npmjs.org";
const dryRun = process.argv.includes("--dry-run");
const workDir = mkdtempSync(join(tmpdir(), "th-kit-release-"));
const root = new URL("..", import.meta.url).pathname;

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
}

async function isPublished(name: string, version: string): Promise<boolean> {
  const response = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}`);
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

// With trusted publishing `npm whoami` has no user to answer with: the credential exists only inside `npm publish`.
const trusted = Boolean(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
const loggedInAs =
  dryRun || trusted
    ? ""
    : (await $`npm whoami --registry ${REGISTRY}`.nothrow().quiet().text()).trim();
// `tsc -b` leaves behind what no source makes any more, and the tarball would carry it: the build starts from nothing.
if (!dryRun) {
  for (const { dir } of packages) rmSync(join(dir, "dist"), { recursive: true, force: true });
  await $`bunx tsc -b --force`.cwd(root);
}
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
  if (!loggedInAs && !trusted) throw new Error("not logged in to npm: run `npm login` first.");
  const tarball = (await $`bun pm pack --destination ${workDir} --quiet`.cwd(dir).text()).trim();
  // Inherit the terminal: an account with two-factor auth answers EOTP with a link and waits for the maintainer to approve it,
  // which only works when npm sees a terminal. A captured publish fails at once instead.
  const publish = Bun.spawn(
    ["npm", "publish", tarball, "--access", "public", "--registry", REGISTRY],
    {
      cwd: dir,
      stdio: ["inherit", "inherit", "inherit"],
    },
  );
  if ((await publish.exited) !== 0) throw new Error(`npm publish failed for ${label}`);
  console.log(`New tag: ${label}`);
  published += 1;
}
// Tag what was published so changesets and humans can see the release in git. It skips the tags that exist, and in CI it runs even when
// nothing was published, so a run that stopped between the publish and the tag is repaired by the next one.
if ((published > 0 || trusted) && !dryRun) await $`bunx changeset tag`.cwd(root);
rmSync(workDir, { recursive: true, force: true });
console.log(
  dryRun ? "release dry run: nothing published" : `release: ${published} package(s) published`,
);
