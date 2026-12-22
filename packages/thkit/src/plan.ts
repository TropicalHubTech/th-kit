import { KITS, SCOPE, findKit } from "./catalog.ts";
import type { Kit } from "./catalog.ts";
import type { Project } from "./project.ts";

export interface Plan {
  /** What goes in the package.json, in the order of the catalog. */
  kits: readonly Kit[];
  /** The ones nobody chose: another kit is used together with them. */
  addedAlong: readonly Kit[];
  /** Chosen, but the project already has them. */
  alreadyInstalled: readonly Kit[];
  /** The command, ready to run. */
  command: readonly string[];
}

function addCommand(project: Project | null): string[] {
  const manager = project?.packageManager ?? "bun";
  if (manager === "npm") return ["npm", "install"];
  const command = [manager, "add"];
  // Both refuse to add to the root of a workspace unless told that it is on purpose.
  if (project?.isWorkspaceRoot && manager === "pnpm") command.push("--workspace-root");
  if (project?.isWorkspaceRoot && manager === "yarn") command.push("-W");
  return command;
}

/** Turns a choice into what will be installed: adds the kits used together and drops what is already there. */
export function makePlan(project: Project | null, chosen: Iterable<string>): Plan {
  const chosenSlugs = new Set(chosen);
  const wanted = new Set<string>();
  const visit = (slug: string): void => {
    if (wanted.has(slug)) return;
    wanted.add(slug);
    for (const companion of findKit(slug).usedWith) visit(companion);
  };
  for (const slug of chosenSlugs) visit(slug);
  const isInstalled = (kit: Kit): boolean => project?.installed.has(kit.slug) ?? false;
  const kits = KITS.filter((kit) => wanted.has(kit.slug) && !isInstalled(kit));
  return {
    kits,
    addedAlong: kits.filter((kit) => !chosenSlugs.has(kit.slug)),
    alreadyInstalled: KITS.filter((kit) => chosenSlugs.has(kit.slug) && isInstalled(kit)),
    command: [...addCommand(project), ...kits.map((kit) => `${SCOPE}/${kit.slug}`)],
  };
}
