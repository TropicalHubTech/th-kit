// `bun run release`: publishes every workspace package whose version is not on npm yet, then tags the release.
// Why not `changeset publish`: it publishes the package directory as it is, which would ship `workspace:*` ranges. Here `bun pm pack`
// resolves them to the real versions and `npm publish <tarball> --access public` uploads that exact tarball.
// It runs in the `publish` job of `.github/workflows/ci.yml` on every push to main. There is no npm token: each package on npm trusts that
// workflow (trusted publishing), so npm exchanges the identity of the job for a short credential and adds provenance by itself.
// From a maintainer machine it still works after `npm login`, without provenance.
// A package npm refuses does not hold back the ones that do not need it: the run goes on, and fails at the end naming who stayed behind.
// The usual reason is a package first published by hand, which does not trust the workflow yet. A maintainer fixes it once, with
// `npm trust github <package> --file ci.yml --repo TropicalHubTech/th-kit --allow-publish`, and runs the job again.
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
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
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
const behind = new Set<string>();

/** Each one after the packages of ours it needs: on npm, nobody finds a version whose dependency is not there. */
function inOrder(): typeof packages {
  const ordered = new Set<(typeof packages)[number]>();
  const add = (entry: (typeof packages)[number]) => {
    if (ordered.has(entry)) return;
    for (const needed of packages) if (needs(entry.manifest, needed.manifest.name)) add(needed);
    ordered.add(entry);
  };
  packages.forEach(add);
  return [...ordered];
}
function needs({ dependencies, peerDependencies }: Manifest, name: string): boolean {
  return name in { ...dependencies, ...peerDependencies };
}
for (const { dir, manifest } of inOrder()) {
  if (manifest.private) continue;
  const label = `${manifest.name}@${manifest.version}`;
  if (await isPublished(manifest.name, manifest.version)) {
    console.log(`skip ${label} (already on the registry)`);
    continue;
  }
  const missing = [...behind].find((name) => needs(manifest, name));
  if (missing) {
    console.error(`${label} waits: it needs ${missing}, which was not published`);
    behind.add(manifest.name);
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
  if ((await publish.exited) !== 0) {
    console.error(`npm publish failed for ${label}`);
    behind.add(manifest.name);
    continue;
  }
  console.log(`New tag: ${label}`);
  published += 1;
}
rmSync(workDir, { recursive: true, force: true });
// Before the tags: changesets would also tag what stayed behind. The next run that publishes everything makes them.
if (behind.size > 0)
  throw new Error(`${published} package(s) published; not published: ${[...behind].join(", ")}`);
// Tag what was published so changesets and humans can see the release in git. It skips the tags that exist, and in CI it runs even when
// nothing was published, so a run that stopped between the publish and the tag is repaired by the next one.
if ((published > 0 || trusted) && !dryRun) await $`bunx changeset tag`.cwd(root);
console.log(
  dryRun ? "release dry run: nothing published" : `release: ${published} package(s) published`,
);
